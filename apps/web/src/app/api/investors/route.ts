import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { NO_CACHE_HEADERS, writeServerAuditLog, sanitizeDbError } from '../../../lib/api-utils';
import { postBalancedGlBatch } from '../../../lib/gl-poster';
import { InvestorActionSchema, OnboardInvestorSchema } from '@nbfc/shared';

export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = ['BRANCH_MANAGER', 'SYSTEM_ADMIN'];

/**
 * GET /api/investors
 * Strictly accessible to BRANCH_MANAGER and SYSTEM_ADMIN only.
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ALLOWED_ROLES);
    if (auth.errorResponse) return auth.errorResponse;

    const supabase = getSupabaseAdminClient();
    let query = supabase
      .from('investor_accounts')
      .select('*, investor_transactions(*)')
      .order('onboarded_at', { ascending: false })
      .limit(200);

    if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode) {
      query = query.eq('branch_code', auth.session.branchCode);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to fetch investor accounts') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const investors = (data || []).map((inv: any) => ({
      ...inv,
      investor_transactions: Array.isArray(inv.investor_transactions)
        ? [...inv.investor_transactions].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        : []
    }));

    return NextResponse.json({ success: true, investors }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/investors GET] Error:', err);
    return NextResponse.json({ success: false, message: sanitizeDbError(err, 'Failed to load investors') }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

/**
 * POST /api/investors
 * Actions:
 *  - ONBOARD (default): Onboard passive partner & post initial capital contribution to GL
 *  - TOP_UP / PAY_RETURN / REDEEM: Execute capital top-up, interest/dividend payout/reinvestment, or capital redemption
 */
export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ALLOWED_ROLES);
    if (auth.errorResponse) return auth.errorResponse;

    const body = await request.json();
    const action = String(body.action || 'ONBOARD').toUpperCase();
    const supabase = getSupabaseAdminClient();

    if (action === 'ONBOARD') {
      const parsed = OnboardInvestorSchema.safeParse({
        ...body,
        annualRatePercent: Number(body.annualRatePercent || 0),
        profitSharePercent: Number(body.profitSharePercent || 0),
        initialCapitalInr: Number(body.initialCapitalInr || 0)
      });
      if (!parsed.success) {
        return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid partner onboarding details.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const p = parsed.data;
      const branchCode = auth.session.branchCode || '2020';
      const investorCode = `INV-${branchCode}-${crypto.randomInt(100000, 999999)}`;
      const txnRef = p.utrNumber;
      const certHash = crypto
        .createHash('sha256')
        .update(`${investorCode}:${p.partnerName}:${p.initialCapitalInr}:${txnRef}`)
        .digest('hex');

      const capitalGl = p.returnOption === 'EQUITY_NOF' ? '3001' : '2101';

      const { data: dupTxn } = await supabase
        .from('investor_transactions')
        .select('id')
        .eq('txn_ref', txnRef)
        .maybeSingle();
      if (dupTxn) {
        return NextResponse.json({ success: false, message: `UTR / Reference '${txnRef}' is already recorded.` }, { status: 409, headers: NO_CACHE_HEADERS });
      }

      const { data: inv, error: invErr } = await supabase
        .from('investor_accounts')
        .insert({
          investor_code: investorCode,
          branch_code: branchCode,
          partner_name: p.partnerName,
          phone: p.phone,
          email: p.email || null,
          pan_masked: p.panMasked || null,
          bank_account_no: p.bankAccountNo,
          bank_ifsc: p.bankIfsc,
          return_option: p.returnOption,
          payout_frequency: p.payoutFrequency,
          annual_rate_percent: p.annualRatePercent,
          profit_share_percent: p.profitSharePercent,
          invested_capital_inr: p.initialCapitalInr,
          certificate_hash: certHash,
          status: 'ACTIVE',
          created_by_user_id: auth.session.userId
        })
        .select()
        .single();

      if (invErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(invErr, 'Failed to onboard passive partner') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      const glRes = await postBalancedGlBatch(supabase, {
        sourceModule: 'INVESTOR_CAPITAL_ONBOARD',
        sourceEntityId: investorCode,
        narration: `Passive partner capital ${investorCode} (${p.returnOption}) UTR ${txnRef}`,
        postedByUserId: auth.session.userId,
        legs: [
          { glCode: '1002', entryType: 'DEBIT', amount: p.initialCapitalInr, narration: `Partner bank inflow ${txnRef}` },
          { glCode: capitalGl, entryType: 'CREDIT', amount: p.initialCapitalInr, narration: `${p.returnOption} capital ${investorCode}` }
        ]
      });

      if (!glRes.ok) {
        await supabase.from('investor_accounts').delete().eq('id', inv.id);
        return NextResponse.json({ success: false, message: glRes.error || 'GL posting failed; partner onboarding rolled back.' }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      const { error: txnErr } = await supabase.from('investor_transactions').insert({
        investor_account_id: inv.id,
        txn_ref: txnRef,
        txn_type: 'CONTRIBUTION',
        payment_mode: p.paymentMode,
        utr_number: txnRef,
        amount_inr: p.initialCapitalInr,
        capital_balance_after_inr: p.initialCapitalInr,
        period_label: 'INITIAL_CAPITAL',
        notes: `Onboarded under ${p.returnOption} (${p.payoutFrequency})`,
        recorded_by_user_id: auth.session.userId
      });

      if (txnErr) {
        await supabase.from('investor_accounts').delete().eq('id', inv.id);
        return NextResponse.json({ success: false, message: sanitizeDbError(txnErr, 'Failed to record initial capital transaction') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'INVESTOR_ONBOARDED',
        entityType: 'INVESTOR_ACCOUNT',
        entityId: investorCode,
        payloadAfter: { returnOption: p.returnOption, initialCapitalInr: p.initialCapitalInr, utrNumber: txnRef },
        details: `Onboarded passive partner ${p.partnerName} (${investorCode}) with ₹${p.initialCapitalInr.toLocaleString('en-IN')}`
      });

      return NextResponse.json({ success: true, investor: inv }, { headers: NO_CACHE_HEADERS });
    }

    // -----------------------------------------------------------------
    // TOP_UP / PAY_RETURN / REDEEM
    // -----------------------------------------------------------------
    const parsedAct = InvestorActionSchema.safeParse({
      ...body,
      action,
      amountInr: Number(body.amountInr || 0)
    });
    if (!parsedAct.success) {
      return NextResponse.json({ success: false, message: parsedAct.error.issues[0]?.message || 'Invalid investor action payload.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const act = parsedAct.data;

    const { data: inv, error: fErr } = await supabase
      .from('investor_accounts')
      .select('*')
      .eq('id', act.investorAccountId)
      .maybeSingle();

    if (fErr || !inv) {
      return NextResponse.json({ success: false, message: 'Investor account not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
    }
    if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && inv.branch_code !== auth.session.branchCode) {
      return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch investor access is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
    }
    if (inv.status === 'REDEEMED') {
      return NextResponse.json({ success: false, message: 'Investor account is already REDEEMED.' }, { status: 409, headers: NO_CACHE_HEADERS });
    }
    if (inv.status === 'PAUSED' && act.action !== 'REDEEM') {
      return NextResponse.json({ success: false, message: 'Investor account is PAUSED. Only capital redemption is permitted.' }, { status: 409, headers: NO_CACHE_HEADERS });
    }

    const curCap = Number(inv.invested_capital_inr || 0);
    const curPaid = Number(inv.total_returns_paid_inr || 0);
    const curReinv = Number(inv.total_reinvested_inr || 0);
    const capitalGl = inv.return_option === 'EQUITY_NOF' ? '3001' : '2101';
    const txnRef = act.utrNumber || `INVTX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const { data: dupActTxn } = await supabase
      .from('investor_transactions')
      .select('id')
      .eq('txn_ref', txnRef)
      .maybeSingle();
    if (dupActTxn) {
      return NextResponse.json({ success: false, message: `UTR / Reference '${txnRef}' is already recorded.` }, { status: 409, headers: NO_CACHE_HEADERS });
    }

    let nextCap = curCap;
    let nextPaid = curPaid;
    let nextReinv = curReinv;
    let nextStatus = inv.status;
    let txnType: string = 'TOP_UP';
    let glLegs: Array<{ glCode: string; entryType: 'DEBIT' | 'CREDIT'; amount: number; narration: string }> = [];

    if (act.action === 'TOP_UP') {
      nextCap = Number((curCap + act.amountInr).toFixed(2));
      txnType = 'TOP_UP';
      glLegs = [
        { glCode: '1002', entryType: 'DEBIT', amount: act.amountInr, narration: `Partner top-up ${txnRef}` },
        { glCode: capitalGl, entryType: 'CREDIT', amount: act.amountInr, narration: `Capital top-up ${inv.investor_code}` }
      ];
    } else if (act.action === 'REDEEM') {
      if (act.amountInr > curCap) {
        return NextResponse.json({ success: false, message: `Redemption (₹${act.amountInr}) exceeds invested capital (₹${curCap}).` }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      nextCap = Number((curCap - act.amountInr).toFixed(2));
      nextStatus = nextCap === 0 ? 'REDEEMED' : 'ACTIVE';
      txnType = 'REDEMPTION';
      glLegs = [
        { glCode: capitalGl, entryType: 'DEBIT', amount: act.amountInr, narration: `Capital redemption ${inv.investor_code}` },
        { glCode: '1002', entryType: 'CREDIT', amount: act.amountInr, narration: `Bank payout ${txnRef}` }
      ];
    } else {
      // PAY_RETURN (Interest, Dividend, or Reinvestment)
      const isReinvest = inv.payout_frequency === 'REINVEST' || act.paymentMode === 'INTERNAL_REINVEST';
      if (isReinvest) {
        nextCap = Number((curCap + act.amountInr).toFixed(2));
        nextReinv = Number((curReinv + act.amountInr).toFixed(2));
        txnType = 'REINVESTMENT';
        glLegs = [
          { glCode: '5002', entryType: 'DEBIT', amount: act.amountInr, narration: `Partner return reinvested ${inv.investor_code}` },
          { glCode: capitalGl, entryType: 'CREDIT', amount: act.amountInr, narration: `Capitalized return ${inv.investor_code}` }
        ];
      } else {
        nextPaid = Number((curPaid + act.amountInr).toFixed(2));
        txnType = inv.return_option === 'FIXED_INTEREST' ? 'INTEREST_PAYOUT' : 'DIVIDEND_PAYOUT';
        glLegs = [
          { glCode: '5002', entryType: 'DEBIT', amount: act.amountInr, narration: `${txnType} ${inv.investor_code}` },
          { glCode: '1002', entryType: 'CREDIT', amount: act.amountInr, narration: `Bank payout ${txnRef}` }
        ];
      }
    }

    const { data: updInv, error: updErr } = await supabase
      .from('investor_accounts')
      .update({
        invested_capital_inr: nextCap,
        total_returns_paid_inr: nextPaid,
        total_reinvested_inr: nextReinv,
        status: nextStatus,
        last_payout_at: act.action === 'PAY_RETURN' ? new Date().toISOString() : inv.last_payout_at,
        updated_at: new Date().toISOString()
      })
      .eq('id', inv.id)
      .eq('invested_capital_inr', inv.invested_capital_inr)
      .eq('total_returns_paid_inr', inv.total_returns_paid_inr)
      .eq('total_reinvested_inr', inv.total_reinvested_inr)
      .select()
      .maybeSingle();

    if (updErr || !updInv) {
      return NextResponse.json({ success: false, message: 'Concurrent investor account update detected; please retry.' }, { status: 409, headers: NO_CACHE_HEADERS });
    }

    const glRes = await postBalancedGlBatch(supabase, {
      sourceModule: `INVESTOR_${txnType}`,
      sourceEntityId: inv.investor_code,
      narration: `${txnType} ${inv.investor_code} (${txnRef})`,
      postedByUserId: auth.session.userId,
      legs: glLegs
    });

    if (!glRes.ok) {
      await supabase
        .from('investor_accounts')
        .update({
          invested_capital_inr: curCap,
          total_returns_paid_inr: curPaid,
          total_reinvested_inr: curReinv,
          status: inv.status
        })
        .eq('id', inv.id);
      return NextResponse.json({ success: false, message: glRes.error || 'GL posting failed; transaction rolled back.' }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const { error: actTxnErr } = await supabase.from('investor_transactions').insert({
      investor_account_id: inv.id,
      txn_ref: txnRef,
      txn_type: txnType,
      payment_mode: act.paymentMode,
      utr_number: txnRef,
      amount_inr: act.amountInr,
      capital_balance_after_inr: nextCap,
      period_label: act.periodLabel || null,
      notes: act.notes || null,
      recorded_by_user_id: auth.session.userId
    });
    if (actTxnErr) {
      await supabase
        .from('investor_accounts')
        .update({
          invested_capital_inr: curCap,
          total_returns_paid_inr: curPaid,
          total_reinvested_inr: curReinv,
          status: inv.status
        })
        .eq('id', inv.id);
      return NextResponse.json({ success: false, message: sanitizeDbError(actTxnErr, 'Failed to record investor transaction; rolled back.') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'OPERATIONAL_BANKING_EVENT',
      action: `INVESTOR_${txnType}`,
      entityType: 'INVESTOR_ACCOUNT',
      entityId: inv.investor_code,
      payloadAfter: { amountInr: act.amountInr, capitalBalanceAfterInr: nextCap, txnRef },
      details: `${txnType} of ₹${act.amountInr.toLocaleString('en-IN')} for ${inv.partner_name} (${inv.investor_code})`
    });

    return NextResponse.json({ success: true, investor: updInv, txnRef }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/investors POST] Error:', err);
    return NextResponse.json({ success: false, message: sanitizeDbError(err, 'Investor operation failed') }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
