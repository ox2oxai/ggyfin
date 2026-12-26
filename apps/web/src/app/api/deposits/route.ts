import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS } from '../../../lib/api-utils';
import { getProductPermissions, checkProductPermission } from '../../../lib/product-permissions';
import { postBalancedGlBatch } from '../../../lib/gl-poster';
import {
  CreateFixedDepositSchema,
  CreateRecurringDepositSchema,
  addMonthsClamped,
  calculateFdMaturity,
  calculateRdMaturity,
  getIndianIsoDate,
  roundInr
} from '@nbfc/shared';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { page, pageSize, from, to } = parsePaginationParams(request);
    const [{ data: fds, count: fdCount, error: fdErr }, { data: rds, count: rdCount, error: rdErr }] = await Promise.all([
      supabase
        .from('fixed_deposits')
        .select('*', { count: 'exact' })
        .not('fd_receipt_number', 'like', 'TEST_%')
        .order('deposit_date', { ascending: false })
        .range(from, to),
      supabase
        .from('recurring_deposits')
        .select('*', { count: 'exact' })
        .not('rd_certificate_number', 'like', 'TEST_%')
        .order('opening_date', { ascending: false })
        .range(from, to)
    ]);

    if (fdErr || rdErr) {
      return NextResponse.json(
        { success: false, message: fdErr?.message || rdErr?.message || 'Failed to load deposits' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const accountIds = Array.from(
      new Set([...(fds || []), ...(rds || [])].map((d: any) => d.account_id).filter(Boolean))
    );
    const accountMap = new Map<string, any>();
    if (accountIds.length > 0) {
      const { data: accRows } = await supabase
        .from('accounts')
        .select('id, account_number, legacy_account_number, branch_code, customer_id')
        .in('id', accountIds);
      const custIds = Array.from(new Set((accRows || []).map((a: any) => a.customer_id).filter(Boolean)));
      const custMap = new Map<string, any>();
      if (custIds.length > 0) {
        const { data: custRows } = await supabase
          .from('customers')
          .select('id, full_name, cif_number, phone')
          .in('id', custIds);
        for (const c of custRows || []) custMap.set(c.id, c);
      }
      for (const a of accRows || []) {
        accountMap.set(a.id, {
          account_number: a.account_number,
          legacy_account_number: a.legacy_account_number,
          branch_code: a.branch_code,
          customers: custMap.get(a.customer_id) || null
        });
      }
    }

    const isScopedBranch = auth.session.role !== 'SYSTEM_ADMIN' && Boolean(auth.session.branchCode);
    const hydratedFds = (fds || [])
      .map((d: any) => ({ ...d, accounts: accountMap.get(d.account_id) || null }))
      .filter((d: any) => !isScopedBranch || !d.accounts?.branch_code || d.accounts.branch_code === auth.session.branchCode);
    const hydratedRds = (rds || [])
      .map((d: any) => ({ ...d, accounts: accountMap.get(d.account_id) || null }))
      .filter((d: any) => !isScopedBranch || !d.accounts?.branch_code || d.accounts.branch_code === auth.session.branchCode);

    return NextResponse.json(
      {
        success: true,
        fixedDeposits: hydratedFds,
        recurringDeposits: hydratedRds,
        fdPagination: buildPaginationMeta(page, pageSize, fdCount ?? hydratedFds.length),
        rdPagination: buildPaginationMeta(page, pageSize, rdCount ?? hydratedRds.length)
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/deposits GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to fetch deposits' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action || 'CREATE_FD';
    const supabase = getSupabaseAdminClient();

    if (action === 'CREATE_FD') {
      const perms = await getProductPermissions(supabase);
      const permCheck = checkProductPermission('FD', perms);
      if (!permCheck.allowed) {
        return NextResponse.json({ success: false, message: permCheck.message }, { status: 403 });
      }
      const parsed = CreateFixedDepositSchema.safeParse(body.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json({ success: false, message: `${issue?.path?.join('.')}: ${issue?.message}` }, { status: 400 });
      }
      const p = parsed.data;
      if (p.tenureMonths < 12 || p.tenureMonths > 60) {
        return NextResponse.json({ success: false, message: 'RBI NBFC-D Cap: Fixed Deposit tenure must be between 12 and 60 months.' }, { status: 422 });
      }
      const effectiveRoiCheck = p.isSeniorCitizen ? p.roiPercent + 0.5 : p.roiPercent;
      if (effectiveRoiCheck > 12.5) {
        return NextResponse.json({ success: false, message: 'RBI NBFC-D Cap: Deposit interest rate (including senior citizen bonus) cannot exceed 12.5% p.a.' }, { status: 422 });
      }
      const { data: targetAcc, error: accErr } = await supabase.from('accounts').select('id, status, account_number').eq('id', p.accountId).maybeSingle();
      if (accErr || !targetAcc) return NextResponse.json({ success: false, message: 'Target member account not found.' }, { status: 404 });
      if (targetAcc.status !== 'ACTIVE') return NextResponse.json({ success: false, message: `Account is ${targetAcc.status}; FD requires an ACTIVE account.` }, { status: 409 });
      const effectiveRoi = p.isSeniorCitizen ? p.roiPercent + 0.5 : p.roiPercent;
      const { expectedInterest, totalPayable } = calculateFdMaturity(
        p.principalAmount,
        effectiveRoi,
        p.tenureMonths,
        p.compoundingFrequency
      );
      const maturityDate = addMonthsClamped(p.depositDate, p.tenureMonths);
      const fdReceiptNumber = `FD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

      const fdPayload = {
        account_id: p.accountId,
        fd_receipt_number: fdReceiptNumber,
        principal_amount: p.principalAmount,
        deposit_date: p.depositDate,
        tenure_months: p.tenureMonths,
        maturity_date: maturityDate,
        roi_percent: effectiveRoi,
        is_senior_citizen: p.isSeniorCitizen,
        compounding_frequency: p.compoundingFrequency,
        payout_mode: p.payoutMode,
        expected_interest: expectedInterest,
        total_payable: totalPayable,
        amount_paid: 0.0,
        balance_payable: totalPayable,
        maturity_instruction: p.maturityInstruction,
        form_15g_15h_submitted: p.form15g15hSubmitted
      };

      const { data, error } = await supabase
        .from('fixed_deposits')
        .insert(fdPayload)
        .select()
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json(
            { success: false, message: `Duplicate constraint on Fixed Deposit (${error.message || error.details || '23505'}).` },
            { status: 409 }
          );
        }
        return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Deposit operation failed') }, { status: 500 });
      }

      if (!String(fdReceiptNumber).startsWith('TEST_')) {
        const glRes = await postBalancedGlBatch(supabase, {
          sourceModule: 'FD_CREATION',
          sourceEntityId: targetAcc.account_number,
          narration: `Fixed Deposit ${fdReceiptNumber} opened`,
          postedByUserId: auth.session.userId,
          legs: [
            { glCode: '1002', entryType: 'DEBIT', amount: Number(p.principalAmount), narration: `FD principal received ${fdReceiptNumber}` },
            { glCode: '2001', entryType: 'CREDIT', amount: Number(p.principalAmount), narration: `FD liability ${fdReceiptNumber}` }
          ]
        });
        if (!glRes.ok) {
          await supabase.from('fixed_deposits').delete().eq('id', data.id);
          return NextResponse.json({ success: false, message: `GL batch posting failed (${glRes.error}); FD creation rolled back.` }, { status: 500 });
        }
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'FD_CREATED',
        entityType: 'FIXED_DEPOSIT',
        entityId: fdReceiptNumber,
        payloadAfter: { fdReceiptNumber, accountNumber: targetAcc.account_number, principal: p.principalAmount, maturityDate, totalPayable },
        details: `FD ${fdReceiptNumber} created for ₹${p.principalAmount.toLocaleString('en-IN')}`
      });

      return NextResponse.json({ success: true, fixedDeposit: data, message: `FD ${fdReceiptNumber} created (Maturity: ₹${totalPayable.toLocaleString('en-IN')}).` });
    }

    if (action === 'RECORD_FD_PAYOUT' || action === 'CLOSE_FD') {
      const fdId = String(body.fdId || '');
      const payoutAmount = Number(body.amount ?? 0);
      if (!fdId || !Number.isFinite(payoutAmount) || payoutAmount < 0 || (action === 'RECORD_FD_PAYOUT' && payoutAmount <= 0)) {
        return NextResponse.json({ success: false, message: 'Valid FD ID and payout amount required' }, { status: 400 });
      }

      const { data: fd, error: fErr } = await supabase.from('fixed_deposits').select('*').eq('id', fdId).single();
      if (fErr || !fd) return NextResponse.json({ success: false, message: 'FD not found' }, { status: 404 });

      if (fd.closed_date) {
        return NextResponse.json(
          { success: false, message: `Fixed Deposit ${fd.fd_receipt_number} is already closed (${fd.closed_date}).` },
          { status: 409 }
        );
      }

      if (action === 'CLOSE_FD' && fd.is_lien_marked) {
        return NextResponse.json(
          { success: false, message: 'Lien Lock Violation: Cannot close FD while pledged against an active loan.' },
          { status: 403 }
        );
      }

      const currentBalance = Number(fd.balance_payable || 0);
      if (payoutAmount > currentBalance + 0.01) {
        return NextResponse.json(
          { success: false, message: `Payout ₹${payoutAmount} exceeds remaining FD balance ₹${currentBalance}.` },
          { status: 400 }
        );
      }
      if (action === 'CLOSE_FD' && currentBalance > 0.01 && payoutAmount < currentBalance - 0.01) {
        return NextResponse.json(
          { success: false, message: `Full balance ₹${currentBalance} must be settled to close FD (or use RECORD_FD_PAYOUT for partial payout).` },
          { status: 400 }
        );
      }

      const newPaid = roundInr(Number(fd.amount_paid || 0) + payoutAmount);
      const newBalance = Math.max(0, roundInr(Number(fd.total_payable) - newPaid));
      const updates: Record<string, any> = {
        amount_paid: newPaid,
        balance_payable: newBalance,
        updated_at: new Date().toISOString()
      };
      if (action === 'CLOSE_FD') {
        const rawClosedDate = body.closedDate ? String(body.closedDate).trim() : getIndianIsoDate();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawClosedDate)) {
          return NextResponse.json({ success: false, message: 'Invalid closedDate format (expected YYYY-MM-DD).' }, { status: 400, headers: NO_CACHE_HEADERS });
        }
        updates.closed_date = rawClosedDate;
        updates.is_premature_closure = Boolean(body.isPremature);
      }

      let fdUpdQuery = supabase
        .from('fixed_deposits')
        .update(updates)
        .eq('id', fdId)
        .eq('amount_paid', fd.amount_paid)
        .is('closed_date', null);
      if (action === 'CLOSE_FD') {
        fdUpdQuery = fdUpdQuery.eq('is_lien_marked', false);
      }
      const { data: updated, error: uErr } = await fdUpdQuery
        .select()
        .maybeSingle();

      if (uErr) return NextResponse.json({ success: false, message: uErr.message }, { status: 500, headers: NO_CACHE_HEADERS });
      if (!updated) {
        return NextResponse.json(
          { success: false, message: 'Concurrent payout detected on this FD. Refresh and retry.' },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }

      if (payoutAmount > 0 && !String(fd.fd_receipt_number || '').startsWith('TEST_')) {
        const prevPaid = Number(fd.amount_paid || 0);
        const principalAlreadyPaid = Math.min(Number(fd.principal_amount || 0), prevPaid);
        const principalPortion = Math.min(roundInr(Number(fd.principal_amount || 0) - principalAlreadyPaid), roundInr(payoutAmount));
        const interestPortion = Math.max(0, roundInr(payoutAmount - principalPortion));
        const legs: Array<{ glCode: string; entryType: 'DEBIT' | 'CREDIT'; amount: number; narration: string }> = [];
        if (principalPortion > 0) {
          legs.push({ glCode: '2001', entryType: 'DEBIT', amount: principalPortion, narration: `FD principal payout ${fd.fd_receipt_number}` });
        }
        if (interestPortion > 0) {
          legs.push({ glCode: '5001', entryType: 'DEBIT', amount: interestPortion, narration: `FD interest payout ${fd.fd_receipt_number}` });
        }
        legs.push({ glCode: '1002', entryType: 'CREDIT', amount: roundInr(payoutAmount), narration: `Bank FD payout ${fd.fd_receipt_number}` });

        const glRes = await postBalancedGlBatch(supabase, {
          sourceModule: action === 'CLOSE_FD' ? 'FD_CLOSURE' : 'FD_PAYOUT',
          sourceEntityId: fd.fd_receipt_number,
          narration: `FD ${action === 'CLOSE_FD' ? 'closure' : 'payout'} ${fd.fd_receipt_number}`,
          postedByUserId: auth.session.userId,
          legs
        });
        if (!glRes.ok) {
          await supabase
            .from('fixed_deposits')
            .update({ amount_paid: fd.amount_paid, balance_payable: fd.balance_payable, closed_date: null, is_premature_closure: fd.is_premature_closure })
            .eq('id', fdId)
            .eq('amount_paid', newPaid);
          return NextResponse.json(
            { success: false, message: `GL posting failed (${glRes.error}); FD payout rolled back.` },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: action === 'CLOSE_FD' ? 'FD_CLOSED' : 'FD_PAYOUT_RECORDED',
        entityType: 'FIXED_DEPOSIT',
        entityId: fd.fd_receipt_number,
        payloadBefore: { amountPaid: fd.amount_paid, balancePayable: fd.balance_payable },
        payloadAfter: { amountPaid: newPaid, balancePayable: newBalance, closedDate: updates.closed_date || null },
        details: `FD ${fd.fd_receipt_number} ${action === 'CLOSE_FD' ? 'closed' : 'payout recorded'} (₹${payoutAmount.toLocaleString('en-IN')})`
      });
      return NextResponse.json({ success: true, fixedDeposit: updated, message: `FD ${fd.fd_receipt_number} updated. Remaining balance: ₹${newBalance.toLocaleString('en-IN')}.` }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'CREATE_RD') {
      const perms = await getProductPermissions(supabase);
      const permCheck = checkProductPermission('RD', perms);
      if (!permCheck.allowed) {
        return NextResponse.json({ success: false, message: permCheck.message }, { status: 403 });
      }
      const parsed = CreateRecurringDepositSchema.safeParse(body.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json({ success: false, message: `${issue?.path?.join('.')}: ${issue?.message}` }, { status: 400 });
      }
      const p = parsed.data;
      if (p.tenureMonths < 12 || p.tenureMonths > 60) {
        return NextResponse.json({ success: false, message: 'RBI NBFC-D Cap: Recurring Deposit tenure must be between 12 and 60 months.' }, { status: 422 });
      }
      if (p.roiPercent > 12.5) {
        return NextResponse.json({ success: false, message: 'RBI NBFC-D Cap: Deposit interest rate cannot exceed 12.5% p.a.' }, { status: 422 });
      }
      const { data: rdAcc, error: rdAccErr } = await supabase.from('accounts').select('id, status, account_number').eq('id', p.accountId).maybeSingle();
      if (rdAccErr || !rdAcc) return NextResponse.json({ success: false, message: 'Target member account not found.' }, { status: 404 });
      if (rdAcc.status !== 'ACTIVE') return NextResponse.json({ success: false, message: `Account is ${rdAcc.status}; RD requires an ACTIVE account.` }, { status: 409 });
      const { maturityValue } = calculateRdMaturity(p.monthlyInstallment, p.roiPercent, p.tenureMonths);
      const maturityDate = addMonthsClamped(p.openingDate, p.tenureMonths);
      const rdCertificateNumber = `RD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

      const rdPayload = {
        account_id: p.accountId,
        rd_certificate_number: rdCertificateNumber,
        monthly_installment: p.monthlyInstallment,
        tenure_months: p.tenureMonths,
        roi_percent: p.roiPercent,
        opening_date: p.openingDate,
        maturity_date: maturityDate,
        due_day_of_month: p.dueDayOfMonth,
        maturity_value: maturityValue
      };

      const { data, error } = await supabase
        .from('recurring_deposits')
        .insert(rdPayload)
        .select()
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json(
            { success: false, message: `Duplicate constraint on Recurring Deposit (${error.message || error.details || '23505'}).` },
            { status: 409 }
          );
        }
        return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Deposit operation failed') }, { status: 500 });
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'RD_CREATED',
        entityType: 'RECURRING_DEPOSIT',
        entityId: rdCertificateNumber,
        payloadAfter: { rdCertificateNumber, accountNumber: rdAcc.account_number, monthlyInstallment: p.monthlyInstallment, maturityValue },
        details: `RD ${rdCertificateNumber} opened (₹${p.monthlyInstallment.toLocaleString('en-IN')}/mo)`
      });
      return NextResponse.json({ success: true, recurringDeposit: data, message: `RD ${rdCertificateNumber} opened (Maturity: ₹${maturityValue.toLocaleString('en-IN')}).` });
    }

    return NextResponse.json({ success: false, message: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/deposits POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Deposit operation failed' }, { status: 500 });
  }
}
