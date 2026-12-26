import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { NO_CACHE_HEADERS, writeServerAuditLog, sanitizeDbError } from '../../../../lib/api-utils';
import { postBalancedGlBatch } from '../../../../lib/gl-poster';
import { allocateRepaymentWaterfall } from '@nbfc/shared';

export const dynamic = 'force-dynamic';

const ResolveSuspenseSchema = z.object({
  webhookId: z.string().uuid(),
  resolution: z.enum(['MATCH_TO_LOAN', 'REFUND_TO_REMITTER']),
  accountNumber: z.string().trim().min(5).max(32).optional()
});

const InboundBankCreditSchema = z.object({
  utrNumber: z.string().trim().min(4).max(64),
  virtualAccountNo: z.string().trim().min(4).max(34).optional().nullable(),
  paymentRail: z.enum(['IMPS', 'NEFT', 'UPI', 'E_NACH', 'UPI_AUTOPAY']).default('UPI'),
  amountInr: z.number().finite().positive().max(10000000),
  remitterAccountNo: z.string().trim().max(34).optional().nullable(),
  remitterIfsc: z.string().trim().max(16).optional().nullable(),
  remitterName: z.string().trim().max(120).optional().nullable(),
  overdueInterestInr: z.number().finite().min(0).max(10000000).optional(),
  principalDueInr: z.number().finite().min(0).max(10000000).optional(),
  flatPenalChargesInr: z.number().finite().min(0).max(10000000).optional()
});

/**
 * GET /api/webhooks/bank
 * Lists inbound bank webhooks and 24-hour SLA suspense items.
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;

    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');

    let query = supabase
      .from('inbound_bank_webhooks')
      .select('*')
      .order('received_at', { ascending: false })
      .limit(100);

    if (status) {
      query = query.eq('reconciliation_status', status);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to load bank webhooks') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: true, webhooks: data || [] }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/webhooks/bank GET] Error:', err);
    return NextResponse.json({ success: false, message: sanitizeDbError(err, 'Failed to fetch bank webhooks') }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

/**
 * POST /api/webhooks/bank
 * Actions:
 *  - INBOUND_CREDIT (default): Atomic UTR claim -> VA auto-match -> regulatory waterfall GL posting or 1090 suspense
 *  - RESOLVE_SUSPENSE: 24h SLA manual match to loan account or refund to remitter
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const action = String(body.action || 'INBOUND_CREDIT').toUpperCase();
    const supabase = getSupabaseAdminClient();

    if (action === 'RESOLVE_SUSPENSE') {
      const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
      if (auth.errorResponse) return auth.errorResponse;

      const parsedResolve = ResolveSuspenseSchema.safeParse(body);
      if (!parsedResolve.success) {
        return NextResponse.json({ success: false, message: parsedResolve.error.issues[0]?.message || 'Invalid suspense resolution payload.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { webhookId, resolution, accountNumber } = parsedResolve.data;

      const { data: wh, error: whErr } = await supabase
        .from('inbound_bank_webhooks')
        .select('*')
        .eq('id', webhookId)
        .maybeSingle();

      if (whErr || !wh) {
        return NextResponse.json({ success: false, message: 'Webhook suspense record not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (wh.reconciliation_status !== 'SUSPENSE_24H_SLA') {
        return NextResponse.json({ success: false, message: `Webhook is already ${wh.reconciliation_status}.` }, { status: 409, headers: NO_CACHE_HEADERS });
      }

      const amt = Number(wh.amount_inr || 0);
      if (resolution === 'REFUND_TO_REMITTER') {
        const { data: claimedRefund } = await supabase
          .from('inbound_bank_webhooks')
          .update({ reconciliation_status: 'REFUNDED', resolved_at: new Date().toISOString() })
          .eq('id', wh.id)
          .eq('reconciliation_status', 'SUSPENSE_24H_SLA')
          .select('id')
          .maybeSingle();

        if (!claimedRefund) {
          return NextResponse.json({ success: false, message: 'Concurrent suspense resolution detected.' }, { status: 409, headers: NO_CACHE_HEADERS });
        }

        const glRes = await postBalancedGlBatch(supabase, {
          sourceModule: 'WEBHOOK_SUSPENSE_REFUND',
          sourceEntityId: wh.utr_number,
          narration: `24h SLA Suspense Refund for UTR ${wh.utr_number}`,
          postedByUserId: auth.session.userId,
          legs: [
            { glCode: '1090', entryType: 'DEBIT', amount: amt, narration: 'Clear 1090 Unreconciled Suspense' },
            { glCode: '1002', entryType: 'CREDIT', amount: amt, narration: `Refund to remitter UTR ${wh.utr_number}` }
          ]
        });
        if (!glRes.ok) {
          await supabase
            .from('inbound_bank_webhooks')
            .update({ reconciliation_status: 'SUSPENSE_24H_SLA', resolved_at: null })
            .eq('id', wh.id);
          return NextResponse.json({ success: false, message: glRes.error || 'Suspense refund GL posting failed' }, { status: 500, headers: NO_CACHE_HEADERS });
        }

        await writeServerAuditLog(supabase, auth.session, request, {
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'SUSPENSE_REFUNDED',
          entityType: 'BANK_WEBHOOK',
          entityId: wh.utr_number,
          details: `Refunded ₹${amt} from 1090_UNRECONCILED_SUSPENSE within SLA.`
        });
        return NextResponse.json({ success: true, status: 'REFUNDED', utrNumber: wh.utr_number }, { headers: NO_CACHE_HEADERS });
      }

      if (!accountNumber) {
        return NextResponse.json({ success: false, message: 'Target accountNumber is required to match suspense credit.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: acc } = await supabase
        .from('accounts')
        .select('id, account_number, current_balance, status')
        .eq('account_number', String(accountNumber).trim())
        .maybeSingle();

      if (!acc || acc.status !== 'ACTIVE') {
        return NextResponse.json({ success: false, message: 'Target loan account not found or not ACTIVE.' }, { status: 404, headers: NO_CACHE_HEADERS });
      }

      const { data: claimedMatch } = await supabase
        .from('inbound_bank_webhooks')
        .update({
          account_id: acc.id,
          reconciliation_status: 'MANUALLY_MATCHED',
          resolved_at: new Date().toISOString()
        })
        .eq('id', wh.id)
        .eq('reconciliation_status', 'SUSPENSE_24H_SLA')
        .select('id')
        .maybeSingle();

      if (!claimedMatch) {
        return NextResponse.json({ success: false, message: 'Concurrent suspense resolution detected.' }, { status: 409, headers: NO_CACHE_HEADERS });
      }

      const bal = Number(acc.current_balance || 0);
      const wf = allocateRepaymentWaterfall({
        paymentAmountInr: amt,
        overdueInterestInr: 0,
        principalDueInr: bal,
        unbilledPrincipalInr: 0,
        flatPenalChargesInr: 0
      });

      const principalCredit = Number((wf.allocatedPrincipalDueInr + wf.allocatedUnbilledPrincipalInr).toFixed(2));
      const newBal = Math.max(0, Number((bal - principalCredit).toFixed(2)));
      const legs: Array<{ glCode: string; entryType: 'DEBIT' | 'CREDIT'; amount: number; narration: string }> = [
        { glCode: '1090', entryType: 'DEBIT', amount: amt, narration: `Clear 1090 Suspense UTR ${wh.utr_number}` }
      ];
      if (principalCredit > 0) {
        legs.push({ glCode: '1101', entryType: 'CREDIT', amount: principalCredit, narration: `Principal matched to ${acc.account_number}` });
      }
      if (wf.excessSuspenseInr > 0) {
        legs.push({ glCode: '1090', entryType: 'CREDIT', amount: wf.excessSuspenseInr, narration: 'Excess retained in 1090 Suspense' });
      }

      const { data: balUpd } = await supabase
        .from('accounts')
        .update({ current_balance: String(newBal) })
        .eq('id', acc.id)
        .eq('current_balance', acc.current_balance)
        .select('id')
        .maybeSingle();

      if (!balUpd) {
        await supabase
          .from('inbound_bank_webhooks')
          .update({ account_id: null, reconciliation_status: 'SUSPENSE_24H_SLA', resolved_at: null })
          .eq('id', wh.id);
        return NextResponse.json({ success: false, message: 'Concurrent account balance update detected; retry match.' }, { status: 409, headers: NO_CACHE_HEADERS });
      }

      const glRes = await postBalancedGlBatch(supabase, {
        sourceModule: 'WEBHOOK_SUSPENSE_MATCH',
        sourceEntityId: acc.id,
        narration: `Suspense matched UTR ${wh.utr_number} -> ${acc.account_number}`,
        postedByUserId: auth.session.userId,
        legs
      });
      if (!glRes.ok) {
        await supabase.from('accounts').update({ current_balance: acc.current_balance }).eq('id', acc.id);
        await supabase
          .from('inbound_bank_webhooks')
          .update({ account_id: null, reconciliation_status: 'SUSPENSE_24H_SLA', resolved_at: null })
          .eq('id', wh.id);
        return NextResponse.json({ success: false, message: glRes.error || 'GL match posting failed' }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      await supabase.from('transactions').insert({
        account_id: acc.id,
        txn_ref_number: wh.utr_number,
        txn_type: 'CREDIT',
        mode: wh.payment_rail === 'UPI' || wh.payment_rail === 'UPI_AUTOPAY' ? 'UPI' : 'NEFT_IMPS',
        amount: String(amt),
        balance_after: String(newBal),
        notes: `Suspense Matched (${wh.utr_number}) | Principal ₹${principalCredit}`
      });

      await supabase
        .from('inbound_bank_webhooks')
        .update({ waterfall_breakdown: wf })
        .eq('id', wh.id);

      return NextResponse.json({ success: true, status: 'MANUALLY_MATCHED', waterfall: wf, balanceAfter: newBal }, { headers: NO_CACHE_HEADERS });
    }

    // -------------------------------------------------------------
    // INBOUND_CREDIT: Signed webhook secret OR authenticated staff simulation
    // -------------------------------------------------------------
    const webhookSecret = process.env.BANK_WEBHOOK_SECRET;
    const providedSecret = request.headers.get('x-bank-webhook-secret');
    if (!webhookSecret || providedSecret !== webhookSecret) {
      const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
      if (auth.errorResponse) return auth.errorResponse;
    }

    const parsedCredit = InboundBankCreditSchema.safeParse({
      ...body,
      paymentRail: String(body.paymentRail || 'UPI').toUpperCase(),
      amountInr: Number(Number(body.amountInr || 0).toFixed(2))
    });
    if (!parsedCredit.success) {
      return NextResponse.json({ success: false, message: parsedCredit.error.issues[0]?.message || 'Invalid inbound bank credit payload.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const utrNumber = parsedCredit.data.utrNumber;
    const virtualAccountNo = parsedCredit.data.virtualAccountNo ? parsedCredit.data.virtualAccountNo.toUpperCase() : null;
    const paymentRail = parsedCredit.data.paymentRail;
    const amountInr = parsedCredit.data.amountInr;

    // Atomic Idempotent Claim: insert RECEIVED row first to prevent concurrent double-posting
    const { data: claimedWh, error: claimErr } = await supabase
      .from('inbound_bank_webhooks')
      .insert({
        utr_number: utrNumber,
        virtual_account_no: virtualAccountNo,
        remitter_account_no: body.remitterAccountNo || null,
        remitter_ifsc: body.remitterIfsc || null,
        remitter_name: body.remitterName || null,
        payment_rail: paymentRail,
        amount_inr: amountInr,
        reconciliation_status: 'RECEIVED',
        raw_payload: body
      })
      .select()
      .single();

    if (claimErr) {
      if (claimErr.code === '23505') {
        const { data: existingWh } = await supabase
          .from('inbound_bank_webhooks')
          .select('*')
          .eq('utr_number', utrNumber)
          .maybeSingle();
        return NextResponse.json({
          success: true,
          duplicate: true,
          message: `Idempotent replay: UTR ${utrNumber} already processed (${existingWh?.reconciliation_status || 'RECEIVED'}).`,
          webhook: existingWh
        }, { headers: NO_CACHE_HEADERS });
      }
      return NextResponse.json({ success: false, message: sanitizeDbError(claimErr, 'Failed to claim inbound bank webhook') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    // Deterministic Virtual Account Lookup
    let matchedAcc: any = null;
    if (virtualAccountNo) {
      const { data: vaRow } = await supabase
        .from('loan_virtual_accounts')
        .select('account_id, accounts(id, account_number, current_balance, status, account_type)')
        .eq('virtual_account_no', virtualAccountNo)
        .eq('status', 'ACTIVE')
        .maybeSingle();

      if (vaRow?.accounts) {
        matchedAcc = Array.isArray(vaRow.accounts) ? vaRow.accounts[0] : vaRow.accounts;
      }
    }

    // Route Unmatched Credits to 1090_UNRECONCILED_SUSPENSE (24h SLA)
    if (!matchedAcc || matchedAcc.status !== 'ACTIVE' || matchedAcc.account_type !== 'LOAN') {
      const glSusp = await postBalancedGlBatch(supabase, {
        sourceModule: 'INBOUND_WEBHOOK_SUSPENSE',
        sourceEntityId: utrNumber,
        narration: `Unmatched bank credit UTR ${utrNumber} routed to 1090 Suspense (24h SLA)`,
        legs: [
          { glCode: '1002', entryType: 'DEBIT', amount: amountInr, narration: `Inbound ${paymentRail} UTR ${utrNumber}` },
          { glCode: '1090', entryType: 'CREDIT', amount: amountInr, narration: `Unreconciled Suspense (${virtualAccountNo || 'NO_VA'})` }
        ]
      });

      const { data: updatedSusp } = await supabase
        .from('inbound_bank_webhooks')
        .update({
          reconciliation_status: 'SUSPENSE_24H_SLA',
          waterfall_breakdown: { excessSuspenseInr: amountInr }
        })
        .eq('id', claimedWh.id)
        .select()
        .single();

      return NextResponse.json({
        success: true,
        reconciliationStatus: 'SUSPENSE_24H_SLA',
        glPosted: glSusp.ok,
        webhook: updatedSusp || claimedWh
      }, { headers: NO_CACHE_HEADERS });
    }

    // Regulatory Waterfall Allocation:
    // (1) Overdue Interest -> (2) Principal Due -> (3) Unbilled Principal -> (4) Flat Delayed Penal Charges
    const overdueInterestInr = Number(body.overdueInterestInr || 0);
    const flatPenalChargesInr = Number(body.flatPenalChargesInr || 0);
    const currentBal = Number(matchedAcc.current_balance || 0);
    const principalDueInr = body.principalDueInr != null ? Number(body.principalDueInr) : currentBal;
    const unbilledPrincipalInr = Math.max(0, Number((currentBal - principalDueInr).toFixed(2)));

    const wf = allocateRepaymentWaterfall({
      paymentAmountInr: amountInr,
      overdueInterestInr,
      principalDueInr,
      unbilledPrincipalInr,
      flatPenalChargesInr
    });

    const legs: Array<{ glCode: string; entryType: 'DEBIT' | 'CREDIT'; amount: number; feeComponent?: string; narration: string }> = [
      { glCode: '1002', entryType: 'DEBIT', amount: amountInr, narration: `VA ${virtualAccountNo} ${paymentRail} UTR ${utrNumber}` }
    ];
    if (wf.allocatedOverdueInterestInr > 0) {
      legs.push({ glCode: '1102', entryType: 'CREDIT', amount: wf.allocatedOverdueInterestInr, feeComponent: 'INTEREST', narration: 'Waterfall Tier 1: Overdue Interest' });
    }
    const totalPrincipalCredit = Number((wf.allocatedPrincipalDueInr + wf.allocatedUnbilledPrincipalInr).toFixed(2));
    if (totalPrincipalCredit > 0) {
      legs.push({ glCode: '1101', entryType: 'CREDIT', amount: totalPrincipalCredit, narration: 'Waterfall Tier 2/3: Principal Due & Prepayment' });
    }
    if (wf.allocatedFlatPenalInr > 0) {
      legs.push({ glCode: '4002', entryType: 'CREDIT', amount: wf.allocatedFlatPenalInr, feeComponent: 'PENAL_CHARGE', narration: 'Waterfall Tier 4: Flat Delayed Penal Charge' });
    }
    if (wf.excessSuspenseInr > 0) {
      legs.push({ glCode: '1090', entryType: 'CREDIT', amount: wf.excessSuspenseInr, narration: 'Excess overpayment routed to 1090 Suspense' });
    }

    const newBalance = Math.max(0, Number((currentBal - totalPrincipalCredit).toFixed(2)));
    const { data: balUpd } = await supabase
      .from('accounts')
      .update({ current_balance: String(newBalance) })
      .eq('id', matchedAcc.id)
      .eq('current_balance', matchedAcc.current_balance)
      .select('id')
      .maybeSingle();

    if (!balUpd) {
      await supabase.from('inbound_bank_webhooks').delete().eq('id', claimedWh.id);
      return NextResponse.json({ success: false, message: 'Concurrent account balance update detected; retry webhook.' }, { status: 409, headers: NO_CACHE_HEADERS });
    }

    const glRes = await postBalancedGlBatch(supabase, {
      sourceModule: 'VA_AUTO_RECONCILIATION',
      sourceEntityId: matchedAcc.id,
      narration: `VA Auto-Match ${virtualAccountNo} UTR ${utrNumber}`,
      legs
    });
    if (!glRes.ok) {
      await supabase.from('accounts').update({ current_balance: matchedAcc.current_balance }).eq('id', matchedAcc.id);
      await supabase.from('inbound_bank_webhooks').delete().eq('id', claimedWh.id);
      return NextResponse.json({ success: false, message: glRes.error || 'Waterfall GL posting failed' }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    await supabase.from('transactions').insert({
      account_id: matchedAcc.id,
      txn_ref_number: utrNumber,
      txn_type: 'CREDIT',
      mode: paymentRail === 'UPI' || paymentRail === 'UPI_AUTOPAY' ? 'UPI' : 'NEFT_IMPS',
      amount: String(amountInr),
      balance_after: String(newBalance),
      notes: `VA Auto-Reconciled (${virtualAccountNo}) | Waterfall Principal ₹${totalPrincipalCredit}, Interest ₹${wf.allocatedOverdueInterestInr}, Penal ₹${wf.allocatedFlatPenalInr}`
    });

    const { data: finalWh } = await supabase
      .from('inbound_bank_webhooks')
      .update({
        account_id: matchedAcc.id,
        reconciliation_status: 'AUTO_MATCHED',
        waterfall_breakdown: wf,
        resolved_at: new Date().toISOString()
      })
      .eq('id', claimedWh.id)
      .select()
      .single();

    return NextResponse.json({
      success: true,
      reconciliationStatus: 'AUTO_MATCHED',
      accountNumber: matchedAcc.account_number,
      balanceAfter: newBalance,
      waterfall: wf,
      webhook: finalWh || claimedWh
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/webhooks/bank POST] Error:', err);
    return NextResponse.json({ success: false, message: sanitizeDbError(err, 'Webhook processing failed') }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
