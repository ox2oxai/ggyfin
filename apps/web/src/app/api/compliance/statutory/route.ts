import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { NO_CACHE_HEADERS, fetchAllRows, sanitizeDbError, writeServerAuditLog } from '../../../../lib/api-utils';
import { runDailyStatutoryCron } from '../../../../lib/statutory-cron';
import {
  buildKaMlForm6And7Csv,
  buildKaMlForm10To12Csv,
  calculateAprIrr,
  calculatePawnSurplus,
  renderFormFPawnTicketHtml,
  renderKarnatakaKfsHtml,
  validatePawnAuctionEligibility
} from '@nbfc/shared';

const UuidSchema = z.string().uuid();
const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

const RunStatutoryCronSchema = z.object({
  asOfDate: IsoDateSchema.optional()
});

const RecordFormGAuctionSchema = z.object({
  formEId: z.string().uuid('Invalid Form-E pledge ID'),
  auctionDate: IsoDateSchema,
  buyerName: z.string().trim().min(2, 'Buyer name is required').max(120),
  buyerAddress: z.string().trim().min(5, 'Buyer address is required').max(400),
  grossSaleProceedsInr: z.coerce.number().finite().positive('Gross sale proceeds must be positive'),
  principalPlusInterestDueInr: z.coerce.number().finite().min(0, 'Principal + interest due must be >= 0'),
  auctionExpensesInr: z.coerce.number().finite().min(0).default(0)
});

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN', 'BRANCH_MANAGER', 'AUTHORIZER']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action') || 'STATUS';

    if (action === 'EXPORT_FORM_6_7') {
      const { data: rows, error } = await fetchAllRows((rFrom, rTo) =>
        supabase.from('vw_ka_ml_form6_7_annual_summary').select('*').order('account_number', { ascending: true }).range(rFrom, rTo)
      );
      if (error) return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to export Forms 6 & 7') }, { status: 500, headers: NO_CACHE_HEADERS });
      const csv = buildKaMlForm6And7Csv(rows || []);
      return new NextResponse(csv, {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="KA_ML_Forms_6_7.csv"' }
      });
    }

    if (action === 'EXPORT_FORM_10_12') {
      const { data: rows, error } = await fetchAllRows((rFrom, rTo) =>
        supabase.from('vw_ka_ml_form5_debtor_ledger').select('*').order('posted_at', { ascending: true }).range(rFrom, rTo)
      );
      if (error) return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to export Forms 10-12') }, { status: 500, headers: NO_CACHE_HEADERS });
      const csv = buildKaMlForm10To12Csv(rows || []);
      return new NextResponse(csv, {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="KA_ML_Forms_10_12.csv"' }
      });
    }

    if (action === 'RENDER_KFS') {
      const accountId = searchParams.get('accountId') || '';
      if (!UuidSchema.safeParse(accountId).success) {
        return NextResponse.json({ success: false, message: 'Valid accountId UUID is required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: acc, error: accErr } = await supabase
        .from('accounts')
        .select('id, account_number, branch_code, customers(full_name), loan_details(*)')
        .eq('id', accountId)
        .maybeSingle();
      if (accErr) return NextResponse.json({ success: false, message: sanitizeDbError(accErr, 'Failed to load loan account') }, { status: 500, headers: NO_CACHE_HEADERS });
      if (!acc) return NextResponse.json({ success: false, message: 'Loan account not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      const cust = Array.isArray(acc.customers) ? acc.customers[0] : acc.customers;
      const loan = Array.isArray(acc.loan_details) ? acc.loan_details[0] : acc.loan_details;
      const { data: br, error: brErr } = await supabase.from('branch_licenses').select('*').eq('branch_code', acc.branch_code || '2020').maybeSingle();
      if (brErr) return NextResponse.json({ success: false, message: sanitizeDbError(brErr, 'Failed to load branch license') }, { status: 500, headers: NO_CACHE_HEADERS });

      const principal = Number(loan?.principal_amount || 0);
      const roi = Number(loan?.interest_rate_percent || 14);
      const tenure = Number(loan?.tenure_months || 12);
      const emi = Number(loan?.emi_amount || 0);
      const apr = calculateAprIrr({ principal, processingCharge: 0, insurancePremium: 0, emiAmount: emi, tenureMonths: tenure });
      const html = renderKarnatakaKfsHtml({
        organizationName: 'GGY Finance Ltd',
        branch: {
          branchCode: br?.branch_code || '2020',
          branchName: br?.branch_name || 'Primary Branch',
          district: br?.district || 'Bagalkote',
          taluk: br?.taluk || 'Rabakavi-Banahatti',
          mlLicenseNo: br?.ml_license_no || 'KA-ML-BGK-2026-001',
          pbLicenseNo: br?.pb_license_no || 'KA-PB-BGK-2026-001',
          ka2025DcRegNo: br?.ka_2025_dc_reg_no || 'DC-BGK-2025-ML-001',
          grievanceOfficerName: br?.grievance_officer_name || 'Nodal Officer',
          grievanceOfficerPhone: br?.grievance_officer_phone || '+919611513245',
          grievanceOfficerEmail: br?.grievance_officer_email || 'grievance@ggyfinance.in'
        },
        accountNumber: acc.account_number,
        borrowerName: cust?.full_name || 'Borrower',
        purpose: loan?.loan_purpose || 'Micro-Business',
        principalInr: principal,
        roiPercent: roi,
        aprPercent: apr,
        tenureMonths: tenure,
        emiAmountInr: emi,
        processingChargeInr: 0,
        insurancePremiumInr: 0,
        coolingOffEndsAtIso: new Date(Date.now() + 86400000).toISOString()
      });
      const sha256 = crypto.createHash('sha256').update(html).digest('hex');
      return NextResponse.json({ success: true, sha256, html }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'RENDER_FORM_F') {
      const formEId = searchParams.get('formEId') || '';
      if (!UuidSchema.safeParse(formEId).success) {
        return NextResponse.json({ success: false, message: 'Valid formEId UUID is required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: p, error: pErr } = await supabase.from('ka_pawn_form_e_register').select('*').eq('id', formEId).maybeSingle();
      if (pErr) return NextResponse.json({ success: false, message: sanitizeDbError(pErr, 'Failed to load Form-E pledge') }, { status: 500, headers: NO_CACHE_HEADERS });
      if (!p) return NextResponse.json({ success: false, message: 'Form-E pledge not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      const { data: br, error: brErr } = await supabase.from('branch_licenses').select('*').eq('branch_code', p.branch_code || '2020').maybeSingle();
      if (brErr) return NextResponse.json({ success: false, message: sanitizeDbError(brErr, 'Failed to load branch license') }, { status: 500, headers: NO_CACHE_HEADERS });
      const html = renderFormFPawnTicketHtml({
        organizationName: 'GGY Finance Ltd',
        branch: {
          branchCode: br?.branch_code || '2020',
          branchName: br?.branch_name || 'Primary Branch',
          district: br?.district || 'Bagalkote',
          taluk: br?.taluk || 'Rabakavi-Banahatti',
          mlLicenseNo: br?.ml_license_no || 'KA-ML-BGK-2026-001',
          pbLicenseNo: br?.pb_license_no || 'KA-PB-BGK-2026-001',
          ka2025DcRegNo: br?.ka_2025_dc_reg_no || 'DC-BGK-2025-ML-001',
          grievanceOfficerName: br?.grievance_officer_name || 'Nodal Officer',
          grievanceOfficerPhone: br?.grievance_officer_phone || '+919611513245',
          grievanceOfficerEmail: br?.grievance_officer_email || 'grievance@ggyfinance.in'
        },
        pawnTicketNo: p.pawn_ticket_form_f_no,
        pledgeSerialNo: p.pledge_serial_no,
        dateOfPawn: p.date_of_pawn,
        redemptionDueDate: p.statutory_redemption_due_date,
        pawnerName: p.pawner_full_name,
        pawnerGuardianName: p.pawner_guardian_name,
        pawnerAddress: p.pawner_address,
        articleDescEn: p.article_desc_en,
        articleDescKn: p.article_desc_kn,
        caratage: Number(p.caratage ?? 22),
        grossWeightGrams: Number(p.gross_weight_grams),
        stoneWeightGrams: Number(p.stone_weight_grams ?? Math.max(0, Number(p.gross_weight_grams) - Number(p.net_weight_grams))),
        netWeightGrams: Number(p.net_weight_grams),
        appraisedValueInr: Number(p.appraised_value_inr),
        principalAdvancedInr: Number(p.principal_advanced_inr),
        agreedRoiPercent: Number(p.agreed_roi_percent)
      });
      const sha256 = crypto.createHash('sha256').update(html).digest('hex');
      return NextResponse.json({ success: true, sha256, html }, { headers: NO_CACHE_HEADERS });
    }

    const [{ data: licenses, error: licErr }, { data: snapshots, error: snapErr }] = await Promise.all([
      supabase.from('branch_licenses').select('*').order('branch_code', { ascending: true }),
      supabase.from('ka_statutory_filing_snapshots').select('*').order('due_date', { ascending: false }).limit(20)
    ]);
    if (licErr || snapErr) {
      return NextResponse.json({ success: false, message: sanitizeDbError(licErr || snapErr, 'Failed to load statutory metadata') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({
      success: true,
      cron: { alerts: [], snapshotsCreated: 0 },
      branchLicenses: licenses || [],
      filingSnapshots: snapshots || []
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/compliance/statutory GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Statutory register query failed' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN', 'BRANCH_MANAGER']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const action = String(body?.action || '');

    if (action === 'RUN_STATUTORY_CRON') {
      const parsed = RunStatutoryCronSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid asOfDate' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const result = await runDailyStatutoryCron(supabase, parsed.data.asOfDate);
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'STATUTORY_CRON_EXECUTED',
        entityType: 'STATUTORY_CRON',
        entityId: parsed.data.asOfDate || 'TODAY',
        payloadAfter: { snapshotsCompiled: result.snapshotsCompiled, alertCount: result.alerts?.length || 0 },
        details: `Daily Karnataka statutory cron executed (${result.snapshotsCompiled} snapshot(s) compiled)`
      });
      return NextResponse.json({ success: true, ...result }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'RECORD_FORM_G_AUCTION') {
      const parsed = RecordFormGAuctionSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid Form-G auction payload' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { formEId, auctionDate, buyerName, buyerAddress, grossSaleProceedsInr, principalPlusInterestDueInr, auctionExpensesInr } = parsed.data;
      const { data: pledge, error: pErr } = await supabase.from('ka_pawn_form_e_register').select('*').eq('id', formEId).maybeSingle();
      if (pErr) return NextResponse.json({ success: false, message: sanitizeDbError(pErr, 'Failed to read Form-E pledge') }, { status: 500, headers: NO_CACHE_HEADERS });
      if (!pledge) return NextResponse.json({ success: false, message: 'Form-E pledge not found' }, { status: 404, headers: NO_CACHE_HEADERS });

      const guard = validatePawnAuctionEligibility({
        statutoryRedemptionDueDate: String(pledge.statutory_redemption_due_date),
        auctionDate,
        noticeSentDate: pledge.notice_sent_date,
        status: pledge.status
      });
      if (!guard.allowed) {
        return NextResponse.json({ success: false, message: guard.reason }, { status: 409, headers: NO_CACHE_HEADERS });
      }

      const { surplusPayableToPawnerInr } = calculatePawnSurplus({
        grossSaleProceedsInr,
        principalPlusInterestDueInr,
        auctionExpensesInr
      });

      const claimDt = new Date(`${auctionDate}T00:00:00Z`);
      claimDt.setUTCFullYear(claimDt.getUTCFullYear() + 3);

      const { data: saleRow, error: sErr } = await supabase
        .from('ka_pawn_form_g_sale_book')
        .insert({
          branch_code: pledge.branch_code,
          form_e_id: formEId,
          auction_date: auctionDate,
          buyer_name: buyerName,
          buyer_address: buyerAddress,
          gross_sale_proceeds_inr: grossSaleProceedsInr,
          principal_plus_interest_due_inr: principalPlusInterestDueInr,
          auction_expenses_inr: auctionExpensesInr,
          surplus_claim_deadline: claimDt.toISOString().slice(0, 10)
        })
        .select()
        .single();
      if (sErr) return NextResponse.json({ success: false, message: sanitizeDbError(sErr, 'Failed to record Form-G auction') }, { status: 500, headers: NO_CACHE_HEADERS });

      const { data: updFormE, error: uErr } = await supabase
        .from('ka_pawn_form_e_register')
        .update({ status: 'AUCTIONED' })
        .eq('id', formEId)
        .eq('status', pledge.status)
        .select('id')
        .maybeSingle();
      if (uErr || !updFormE) {
        await supabase.from('ka_pawn_form_g_sale_book').delete().eq('id', saleRow.id);
        return NextResponse.json(
          { success: false, message: uErr ? sanitizeDbError(uErr, 'Failed to mark Form-E status AUCTIONED; auction rolled back') : 'Concurrent Form-E update detected; auction rolled back' },
          { status: uErr ? 500 : 409, headers: NO_CACHE_HEADERS }
        );
      }
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'KA_PAWN_FORM_G_AUCTIONED',
        entityType: 'PAWN_PLEDGE',
        entityId: pledge.pawn_ticket_form_f_no,
        payloadAfter: { saleId: saleRow.id, surplusPayableToPawnerInr },
        details: `Form-G auction recorded for ${pledge.pawn_ticket_form_f_no}; surplus ₹${surplusPayableToPawnerInr}`
      });
      return NextResponse.json({ success: true, sale: saleRow, surplusPayableToPawnerInr }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: false, message: 'Unsupported statutory action' }, { status: 400, headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/compliance/statutory POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Statutory operation failed' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
