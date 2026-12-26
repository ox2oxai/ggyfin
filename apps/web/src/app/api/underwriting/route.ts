import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { NO_CACHE_HEADERS, writeServerAuditLog, sanitizeDbError } from '../../../lib/api-utils';
import { ComplianceEvaluator } from '../../../lib/compliance-evaluator';
import { evaluateUnderwritingBre } from '@nbfc/shared';

export const dynamic = 'force-dynamic';

const UnderwritingEvaluateSchema = z.object({
  customerId: z.string().uuid(),
  accountId: z.string().uuid().optional().nullable(),
  productTrack: z.enum(['GOLD_LOAN', 'MICRO_BUSINESS', 'PERSONAL_LOAN']),
  requestedAmountInr: z.number().finite().positive().max(5000000),
  tenureMonths: z.number().int().min(1).max(60),
  proposedRoiPercent: z.number().finite().positive().max(36),
  hasCollateral: z.boolean().default(false),
  dpdpConsentLogged: z.boolean(),
  loanPurpose: z.string().trim().min(2).max(200),
  verifiedMonthlyHouseholdIncomeInr: z.number().finite().min(0).max(10000000),
  existingMonthlyEmiInr: z.number().finite().min(0).max(5000000).default(0),
  netGoldWeightGrams: z.number().finite().min(0).max(5000).optional(),
  goldPrevCloseRateInr: z.number().finite().positive().max(50000).optional(),
  goldTrailing30dAvgRateInr: z.number().finite().positive().max(50000).optional(),
  existingActiveGoldExposureInr: z.number().finite().min(0).max(10000000).optional(),
  goldItemCategory: z.enum(['ORNAMENT', 'BANK_COIN', 'BULLION']).optional(),
  cashflowSourceType: z.string().trim().min(2).max(40),
  monthsAnalyzed: z.number().int().min(1).max(24).default(6),
  avgMonthlyBusinessCreditsInr: z.number().finite().min(0).max(10000000).optional(),
  avgMonthlySalaryOrRemittanceInr: z.number().finite().min(0).max(10000000).optional(),
  avgMonthlyBalanceInr: z.number().finite().min(0).max(10000000).optional(),
  activeBusinessDaysPerMonth: z.number().int().min(0).max(31).optional(),
  outwardBounces90d: z.number().int().min(0).max(100).default(0),
  selfTransfersExcludedInr: z.number().finite().min(0).max(10000000).default(0),
  bureauProvider: z.enum(['CIBIL', 'CRIF', 'EXPERIAN', 'EQUIFAX']).default('CIBIL'),
  pullMode: z.enum(['PARTNER_PULL', 'DIRECT_CIC']).default('PARTNER_PULL'),
  bureauScore: z.number().int().refine((v) => v === -1 || (v >= 300 && v <= 900), 'Invalid bureau score'),
  activeUnsecuredLenders: z.number().int().min(0).max(50).default(0),
  writtenOff24mInr: z.number().finite().min(0).max(10000000).default(0),
  isWillfulDefaulter: z.boolean().default(false)
});

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;

    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const customerId = searchParams.get('customerId');

    let query = supabase
      .from('underwriting_applications')
      .select('*, bre_decision_logs(*)')
      .order('created_at', { ascending: false })
      .limit(100);

    if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode) {
      query = query.eq('branch_code', auth.session.branchCode);
    }
    if (customerId) {
      query = query.eq('customer_id', customerId);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to fetch underwriting applications') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: true, applications: data || [] }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/underwriting GET] Error:', err);
    return NextResponse.json({ success: false, message: sanitizeDbError(err, 'Failed to load underwriting applications') }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;

    const body = await request.json();
    const parsed = UnderwritingEvaluateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: parsed.error.issues[0]?.message || 'Invalid underwriting payload.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const input = parsed.data;
    const supabase = getSupabaseAdminClient();

    const { data: customer, error: custErr } = await supabase
      .from('customers')
      .select('id, cif_number, branch_code')
      .eq('id', input.customerId)
      .maybeSingle();

    if (custErr || !customer) {
      return NextResponse.json({ success: false, message: 'Customer not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
    }
    if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && customer.branch_code && customer.branch_code !== auth.session.branchCode) {
      return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch underwriting is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
    }

    // Run Dual-Regime Compliance checks (KA rate cap + unsecured guard + Gold 250k mode)
    const rateEval = await ComplianceEvaluator.evaluate(supabase, 'KA_INTEREST_CAP', {
      entityType: 'UNDERWRITING',
      entityId: customer.cif_number || customer.id,
      roiPercent: input.proposedRoiPercent,
      isSecured: input.productTrack === 'GOLD_LOAN'
    });
    if (rateEval.blocked) {
      return NextResponse.json({ success: false, message: rateEval.message }, { status: 422, headers: NO_CACHE_HEADERS });
    }

    const microEval = await ComplianceEvaluator.evaluate(supabase, 'KA_2025_MICROLOAN_GUARD', {
      entityType: 'UNDERWRITING',
      entityId: customer.cif_number || customer.id,
      isSecured: input.productTrack === 'GOLD_LOAN',
      hasCollateral: input.hasCollateral,
      productCategory: input.loanPurpose
    });
    if (microEval.blocked) {
      return NextResponse.json({ success: false, message: microEval.message }, { status: 422, headers: NO_CACHE_HEADERS });
    }

    const { data: goldRuleRow } = await supabase
      .from('compliance_rule_registry')
      .select('execution_mode')
      .eq('rule_code', 'RBI_GOLD_250K_INCOME_TRIGGER')
      .maybeSingle();
    const goldTriggerMode = goldRuleRow?.execution_mode || 'SHADOW';
    const breResult = evaluateUnderwritingBre({
      ...input,
      enforceGold250kIncomeTrigger: goldTriggerMode === 'ENFORCE'
    });
    const appRef = `UW-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const { data: uwApp, error: uwErr } = await supabase
      .from('underwriting_applications')
      .insert({
        application_ref: appRef,
        customer_id: customer.id,
        account_id: input.accountId || null,
        branch_code: customer.branch_code || auth.session.branchCode || '2020',
        product_track: input.productTrack,
        requested_amount_inr: input.requestedAmountInr,
        recommended_amount_inr: breResult.recommendedAmountInr,
        tenure_months: input.tenureMonths,
        proposed_roi_percent: input.proposedRoiPercent,
        has_collateral: input.hasCollateral,
        verified_monthly_household_income_inr: input.verifiedMonthlyHouseholdIncomeInr,
        existing_monthly_emi_inr: input.existingMonthlyEmiInr,
        proposed_emi_inr: breResult.proposedEmiInr,
        foir_percent: breResult.foirPercent,
        qualifying_microfinance_eligible: breResult.qualifyingMicrofinanceEligible,
        gold_aggregate_exposure_inr: Number(input.existingActiveGoldExposureInr || 0) + (input.productTrack === 'GOLD_LOAN' ? input.requestedAmountInr : 0),
        dpdp_consent_logged: input.dpdpConsentLogged,
        bre_score: breResult.breScore,
        decision: breResult.decision,
        reason_codes: breResult.reasonCodes,
        created_by_user_id: auth.session.userId
      })
      .select()
      .single();

    if (uwErr) {
      return NextResponse.json({ success: false, message: sanitizeDbError(uwErr, 'Failed to persist underwriting application') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    if (['ACCOUNT_AGGREGATOR', 'PDF_BANK_STATEMENT', 'UPI_MERCHANT_SUMMARY'].includes(input.cashflowSourceType.toUpperCase())) {
      const { error: cfErr } = await supabase.from('cashflow_bank_summaries').insert({
        application_id: uwApp.id,
        customer_id: customer.id,
        source_type: input.cashflowSourceType.toUpperCase(),
        months_analyzed: input.monthsAnalyzed,
        avg_monthly_business_credits_inr: input.avgMonthlyBusinessCreditsInr || 0,
        avg_monthly_salary_or_remittance_inr: input.avgMonthlySalaryOrRemittanceInr || 0,
        avg_monthly_balance_inr: input.avgMonthlyBalanceInr || 0,
        active_business_days_per_month: input.activeBusinessDaysPerMonth || 0,
        outward_bounces_90d: input.outwardBounces90d,
        self_transfers_excluded_inr: input.selfTransfersExcludedInr
      });
      if (cfErr) {
        await supabase.from('underwriting_applications').delete().eq('id', uwApp.id);
        return NextResponse.json({ success: false, message: sanitizeDbError(cfErr, 'Failed to persist cashflow summary') }, { status: 500, headers: NO_CACHE_HEADERS });
      }
    }

    const { error: brErr } = await supabase.from('credit_bureau_reports').insert({
      application_id: uwApp.id,
      customer_id: customer.id,
      bureau_provider: input.bureauProvider,
      pull_mode: input.pullMode,
      bureau_score: input.bureauScore,
      active_unsecured_lenders: input.activeUnsecuredLenders,
      written_off_24m_inr: input.writtenOff24mInr,
      is_willful_defaulter: input.isWillfulDefaulter,
      report_ref: `CIC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
    });
    if (brErr) {
      await supabase.from('underwriting_applications').delete().eq('id', uwApp.id);
      return NextResponse.json({ success: false, message: sanitizeDbError(brErr, 'Failed to persist bureau report') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const { error: decErr } = await supabase.from('bre_decision_logs').insert({
      application_id: uwApp.id,
      product_track: input.productTrack,
      bre_score: breResult.breScore,
      decision: breResult.decision,
      requested_amount_inr: breResult.requestedAmountInr,
      max_eligible_amount_inr: breResult.maxEligibleAmountInr,
      foir_percent: breResult.foirPercent,
      reason_codes: breResult.reasonCodes,
      rule_snapshot: breResult.scoreBreakdown
    });
    if (decErr) {
      await supabase.from('underwriting_applications').delete().eq('id', uwApp.id);
      return NextResponse.json({ success: false, message: sanitizeDbError(decErr, 'Failed to persist BRE decision log') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    await supabase.from('ka_borrower_affidavits').insert({
      customer_id: customer.id,
      account_id: input.accountId || null,
      monthly_household_income: input.verifiedMonthlyHouseholdIncomeInr,
      existing_monthly_debt_emi: input.existingMonthlyEmiInr,
      existing_total_debt: 0,
      loan_purpose: input.loanPurpose
    });

    const shadowRows: Array<Record<string, unknown>> = [];
    if (breResult.qualifyingMicrofinanceEligible) {
      shadowRows.push({
        rule_code: 'RBI_MICROFINANCE_3L_TAG',
        entity_type: 'UNDERWRITING',
        entity_id: appRef,
        passed: true,
        variance_payload: { qualifyingMicrofinanceEligible: true, foirPercent: breResult.foirPercent }
      });
    }
    if (breResult.goldIncomeVerificationRequired) {
      shadowRows.push({
        rule_code: 'RBI_GOLD_250K_INCOME_TRIGGER',
        entity_type: 'UNDERWRITING',
        entity_id: appRef,
        passed: input.verifiedMonthlyHouseholdIncomeInr > 0 && breResult.foirPercent <= 50,
        variance_payload: { goldIncomeVerificationRequired: true, foirPercent: breResult.foirPercent }
      });
    }
    if (shadowRows.length > 0) {
      await supabase.from('shadow_compliance_logs').insert(shadowRows);
    }

    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'OPERATIONAL_BANKING_EVENT',
      action: `BRE_UNDERWRITING_${breResult.decision}`,
      entityType: 'UNDERWRITING_APPLICATION',
      entityId: appRef,
      payloadAfter: { decision: breResult.decision, breScore: breResult.breScore, recommendedAmountInr: breResult.recommendedAmountInr },
      details: `BRE ${breResult.decision} (${breResult.breScore}/100) for ${input.productTrack}, FOIR ${breResult.foirPercent}%`
    });

    return NextResponse.json({ success: true, application: uwApp, breResult }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/underwriting POST] Error:', err);
    return NextResponse.json({ success: false, message: sanitizeDbError(err, 'Underwriting evaluation failed') }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
