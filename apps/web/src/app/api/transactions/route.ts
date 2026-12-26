import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { NotificationEventType } from '@nbfc/shared';
import { dispatchBorrowerNotification } from '../../../lib/notifications';
import { NO_CACHE_HEADERS, writeServerAuditLog, sanitizeDbError } from '../../../lib/api-utils';
import { ComplianceEvaluator } from '../../../lib/compliance-evaluator';
import { postBalancedGlBatch } from '../../../lib/gl-poster';

export const dynamic = 'force-dynamic';


export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { page, pageSize, from, to, searchLike } = parsePaginationParams(request);
    let query = supabase
      .from('transactions')
      .select(`
        id,
        txn_ref_number,
        txn_type,
        mode,
        amount,
        balance_after,
        notes,
        created_at,
        accounts (
          id,
          account_number,
          customers (
            cif_number,
            full_name
          )
        )
      `, { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (searchLike) {
      query = query.or(`txn_ref_number.ilike.%${searchLike}%,notes.ilike.%${searchLike}%`);
    }

    const { data, count, error } = await query;

    if (error) {
      console.error('[API /api/transactions GET] Supabase error:', error);
      return NextResponse.json({ success: false, message: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const transactions = (data || []).map((txn: any) => {
      const acc = Array.isArray(txn.accounts) ? txn.accounts[0] : txn.accounts;
      const cust = acc?.customers ? (Array.isArray(acc.customers) ? acc.customers[0] : acc.customers) : null;
      const isCredit = txn.txn_type === 'CREDIT';
      const isPending = typeof txn.notes === 'string' && txn.notes.includes('[PENDING VERIFICATION]');

      let displayType = 'DISBURSEMENT';
      if (isCredit) {
        displayType = txn.mode === 'UPI' ? 'UPI_REPAYMENT' : 'CASH_COLLECTION';
      }

      return {
        id: txn.id,
        timestamp: txn.created_at,
        referenceId: txn.txn_ref_number,
        accountNumber: acc?.account_number || 'CBS-LEDGER',
        customerId: cust?.cif_number || 'CIF-LEDGER',
        borrowerName: cust?.full_name || 'Borrower',
        type: displayType,
        debit: isCredit ? 0 : Number(txn.amount),
        credit: isCredit ? Number(txn.amount) : 0,
        balanceAfter: Number(txn.balance_after),
        status: isPending ? 'PENDING_VERIFICATION' : 'SETTLED',
        makerId: 'STAFF',
        checkerId: isPending ? null : 'VERIFIED',
        remarks: txn.notes || ''
      };
    });

    return NextResponse.json(
      {
        success: true,
        transactions,
        pagination: buildPaginationMeta(page, pageSize, count ?? transactions.length)
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/transactions GET] Internal error:', err);
    return NextResponse.json({ success: false, message: 'Failed to fetch ledger' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action;
    const supabase = getSupabaseAdminClient();

    // -------------------------------------------------------------
    // ACTION: VERIFY_CASH (Branch Manager Dual-Control Verification)
    // -------------------------------------------------------------
    if (action === 'VERIFY_CASH') {
      if (!['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN'].includes(auth.session.role)) {
        return NextResponse.json({ success: false, message: 'Forbidden: Only Branch Manager or Authorizer can verify field cash receipts.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }
      const { transactionId, accountNumber } = body;
      if (!transactionId && !accountNumber && !body.receiptNumber) {
        return NextResponse.json({ success: false, message: 'Missing transactionId, receiptNumber, or accountNumber' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      let query = supabase.from('transactions').select('*');
      if (transactionId) {
        query = query.eq('id', transactionId);
      } else if (body.receiptNumber) {
        query = query.eq('txn_ref_number', body.receiptNumber);
      } else {
        const { data: accMatch } = await supabase.from('accounts').select('id').eq('account_number', String(accountNumber).trim()).maybeSingle();
        if (!accMatch) {
          return NextResponse.json({ success: false, message: 'Account not found for cash verification' }, { status: 404, headers: NO_CACHE_HEADERS });
        }
        query = query.eq('account_id', accMatch.id).like('notes', '%[PENDING VERIFICATION]%').order('created_at', { ascending: false }).limit(1);
      }
      const { data: txn, error: tErr } = await query.maybeSingle();
      if (tErr || !txn) {
        return NextResponse.json({ success: false, message: 'Transaction record not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (!String(txn.notes || '').includes('[PENDING VERIFICATION]')) {
        return NextResponse.json({ success: false, message: 'Cash receipt is already verified and settled.' }, { status: 409, headers: NO_CACHE_HEADERS });
      }

      // Branch & Four-Eyes Check: prevent collector from self-verifying their own cash receipt
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode) {
        const { data: txnAcc } = await supabase.from('accounts').select('branch_code').eq('id', txn.account_id).maybeSingle();
        if (txnAcc?.branch_code && txnAcc.branch_code !== auth.session.branchCode) {
          return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch cash verification is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
        }
      }
      const checkerStaff = auth.session.staffNumber || '';
      const checkerUsername = auth.session.username || '';
      const { data: stagedAudit } = await supabase
        .from('audit_logs')
        .select('user_id, payload_after')
        .eq('action', 'CASH_RECEIPT_STAGED')
        .eq('entity_id', txn.txn_ref_number)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const makerUserId = stagedAudit?.user_id || null;
      const makerStaff = (stagedAudit?.payload_after as any)?.actorStaffNumber || '';
      const noteText = String(txn.notes || '');
      const sameActorByStaff = Boolean(checkerStaff && (makerStaff === checkerStaff || noteText.includes(`by ${checkerStaff}`) || noteText.includes(`#${checkerStaff}`)));
      const sameActorByUsername = Boolean(checkerUsername && (noteText.includes(`by ${checkerUsername}`) || noteText.includes(`@${checkerUsername}`)));
      const sameActorByUser = Boolean(auth.session.userId && makerUserId && auth.session.userId === makerUserId);
      if (sameActorByStaff || sameActorByUsername || sameActorByUser) {
        return NextResponse.json(
          { success: false, message: 'Four-Eyes Violation: The staff member who collected cash cannot self-verify the receipt.' },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      const checkerLabel = checkerStaff || checkerUsername || 'Manager';
      const updatedNotes = String(txn.notes || '').replace('[PENDING VERIFICATION] ', '').replace('[PENDING VERIFICATION]', '') + ` [VERIFIED by ${checkerLabel}]`;
      const { data: updTxn, error: updTxnErr } = await supabase.from('transactions').update({ notes: updatedNotes }).eq('id', txn.id).like('notes', '%[PENDING VERIFICATION]%').select().maybeSingle();
      if (updTxnErr || !updTxn) {
        return NextResponse.json({ success: false, message: 'Concurrent verification detected or update failed.' }, { status: 409, headers: NO_CACHE_HEADERS });
      }
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'CASH_VERIFIED_DEPOSITED',
        entityType: 'CASH_RECEIPT',
        entityId: txn.txn_ref_number,
        payloadBefore: { notes: txn.notes },
        payloadAfter: { checkerId: checkerLabel, transactionId: txn.id, amount: txn.amount },
        details: `Field cash receipt ${txn.txn_ref_number} verified by ${checkerLabel}`
      });
      return NextResponse.json({ success: true, message: 'Cash receipt verified and settled successfully in core ledger' }, { headers: NO_CACHE_HEADERS });
    }

    // -------------------------------------------------------------
    // STANDARD REPAYMENT (UPI, CASH, NEFT/IMPS)
    // -------------------------------------------------------------
    const { accountNumber, amount, mode, utrNumber, remarks, makerId, isPendingCash } = body;

    const rawPayAmt = Number(amount);
    const payAmt = Number.isFinite(rawPayAmt) ? Number(rawPayAmt.toFixed(2)) : NaN;
    if (typeof accountNumber !== 'string' || !accountNumber.trim() || !Number.isFinite(payAmt) || payAmt <= 0) {
      return NextResponse.json({ success: false, message: 'Invalid repayment details' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const paymentMode = String(mode || 'UPI').toUpperCase();
    const validModes = ['UPI', 'CASH', 'NEFT_IMPS', 'BANK_TRANSFER'];
    if (!validModes.includes(paymentMode)) {
      return NextResponse.json(
        { success: false, message: `Unsupported payment mode '${paymentMode}'. Allowed: ${validModes.join(', ')}.` },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const assignedMode = paymentMode;
    if (assignedMode === 'UPI' && utrNumber && !/^\d{12}$/.test(String(utrNumber).trim())) {
      return NextResponse.json(
        { success: false, message: 'UPI repayment requires a valid 12-digit UTR number.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const cashEval = await ComplianceEvaluator.evaluate(supabase, 'SEC_269SS_269T_CASH_LIMIT', {
      entityType: 'TRANSACTION',
      entityId: accountNumber.trim(),
      paymentMode: assignedMode,
      amount: payAmt
    });
    if (cashEval.blocked) {
      return NextResponse.json({ success: false, message: cashEval.message }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    if (assignedMode === 'CASH' && payAmt > 200000) {
      return NextResponse.json({ success: false, message: 'Statutory Violation: Cash receipts cannot exceed ₹2,00,000 under Section 269ST.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    if (assignedMode === 'UPI' && payAmt > 100000) {
      return NextResponse.json({ success: false, message: 'UPI repayment cannot exceed ₹1,00,000 per transaction.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const txnRef = (utrNumber ? String(utrNumber).trim() : '') || `TXN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    // 1. Fetch target account first so idempotency replay can validate account & amount
    const { data: acc, error: accErr } = await supabase
      .from('accounts')
      .select('id, account_number, account_type, branch_code, current_balance, status, customers(id, cif_number, phone, full_name)')
      .eq('account_number', accountNumber.trim())
      .single();

    if (accErr || !acc) {
      return NextResponse.json({ success: false, message: 'Account not found' }, { status: 404, headers: NO_CACHE_HEADERS });
    }
    if (acc.account_type !== 'LOAN') {
      return NextResponse.json(
        { success: false, message: `Repayments are only permitted on LOAN accounts (target is ${acc.account_type}).` },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && acc.branch_code && acc.branch_code !== auth.session.branchCode) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: Cross-branch repayment is not permitted.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // 2. Idempotency Check: Guard against duplicate webhook retries / double submissions
    const { data: existingTxn } = await supabase
      .from('transactions')
      .select('id, account_id, txn_ref_number, amount, balance_after, created_at')
      .eq('txn_ref_number', txnRef)
      .maybeSingle();

    if (existingTxn) {
      if (existingTxn.account_id !== acc.id || Math.abs(Number(existingTxn.amount) - payAmt) >= 0.01) {
        return NextResponse.json(
          { success: false, message: `Reference ${txnRef} is already used on another account or amount.` },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
      return NextResponse.json({
        success: true,
        message: `Transaction already processed (Idempotent replay: ${txnRef})`,
        transaction: existingTxn,
        duplicate: true,
        balanceAfter: Number(existingTxn.balance_after)
      }, { headers: NO_CACHE_HEADERS });
    }

    if (acc.status !== 'ACTIVE') {
      return NextResponse.json({ success: false, message: `Account is ${acc.status} and cannot accept repayments.` }, { status: 409, headers: NO_CACHE_HEADERS });
    }

    // 3. Optimistic Concurrency Control: Execute atomic balance update loop to eliminate lost updates
    let updatedAcc: any = null;
    let lastFreshAcc: any = acc;
    let computedBal = 0;

    for (let attempt = 0; attempt < 3; attempt++) {
      const freshAcc = attempt === 0
        ? acc
        : (await supabase.from('accounts').select('id, current_balance, status').eq('id', acc.id).single()).data;

      if (!freshAcc) break;
      if (freshAcc.status !== 'ACTIVE') {
        return NextResponse.json({ success: false, message: `Account became ${freshAcc.status} and cannot accept repayments.` }, { status: 409, headers: NO_CACHE_HEADERS });
      }
      lastFreshAcc = freshAcc;

      const freshBal = Number(freshAcc.current_balance);
      if (payAmt > freshBal + 0.01) {
        return NextResponse.json({ success: false, message: `Repayment ₹${payAmt.toLocaleString('en-IN')} exceeds outstanding balance ₹${freshBal.toLocaleString('en-IN')}.` }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      computedBal = Math.max(0, Number((freshBal - payAmt).toFixed(2)));

      const { data: upResult, error: upErr } = await supabase
        .from('accounts')
        .update({
          current_balance: String(computedBal),
          status: computedBal === 0 ? 'CLOSED' : freshAcc.status
        })
        .eq('id', acc.id)
        .eq('current_balance', freshAcc.current_balance) // Optimistic row lock guard
        .select()
        .maybeSingle();

      if (!upErr && upResult) {
        updatedAcc = upResult;
        break;
      }
    }

    if (!updatedAcc) {
      return NextResponse.json(
        { success: false, message: 'Concurrent balance update detected. Please retry the transaction.' },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    // 4. Build note prefix for cash collections awaiting physical counter deposit
    const isCashPending = assignedMode === 'CASH' && isPendingCash === true;
    const notePrefix = isCashPending ? '[PENDING VERIFICATION] ' : '';
    const finalRemarks = `${notePrefix}${remarks || `Repayment received via ${assignedMode}`}`;

    // 5. Insert double-entry ledger transaction
    const { data: txn, error: txnErr } = await supabase.from('transactions').insert({
      account_id: acc.id,
      txn_ref_number: txnRef,
      txn_type: 'CREDIT',
      mode: assignedMode,
      amount: String(payAmt),
      balance_after: String(computedBal),
      notes: finalRemarks
    }).select().single();

    if (txnErr) {
      // Compensating rollback using lastFreshAcc (never stale initial acc)
      const { error: rbErr } = await supabase
        .from('accounts')
        .update({ current_balance: lastFreshAcc.current_balance, status: lastFreshAcc.status })
        .eq('id', acc.id)
        .eq('current_balance', String(computedBal));
      if (rbErr) {
        console.error('[API /api/transactions] Balance rollback error:', rbErr);
      }
      if (txnErr.code === '23505') {
        const { data: replayTxn } = await supabase.from('transactions').select('id, account_id, txn_ref_number, amount, balance_after, created_at').eq('txn_ref_number', txnRef).maybeSingle();
        if (replayTxn && replayTxn.account_id === acc.id && Math.abs(Number(replayTxn.amount) - payAmt) < 0.01) {
          return NextResponse.json({ success: true, message: `Transaction already processed (Idempotent replay: ${txnRef})`, transaction: replayTxn, duplicate: true, balanceAfter: Number(replayTxn.balance_after) }, { headers: NO_CACHE_HEADERS });
        }
      }
      return NextResponse.json({ success: false, message: sanitizeDbError(txnErr, 'Ledger insert failed; balance rolled back.') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    // 5b. Post balanced double-entry GL batch (drives vw_ka_ml_form5_debtor_ledger)
    const glRes = await postBalancedGlBatch(supabase, {
      sourceModule: 'REPAYMENT',
      sourceEntityId: acc.account_number,
      narration: `Repayment ${txnRef} (${assignedMode})`,
      postedByUserId: auth.session.userId,
      legs: [
        { glCode: assignedMode === 'CASH' ? '1001' : '1002', entryType: 'DEBIT', amount: payAmt, narration: `${assignedMode} receipt ${txnRef}` },
        { glCode: '1101', entryType: 'CREDIT', amount: payAmt, narration: `Principal repayment ${acc.account_number}` }
      ]
    });
    if (!glRes.ok) {
      if (txn?.id) await supabase.from('transactions').delete().eq('id', txn.id);
      const { error: glRbErr } = await supabase
        .from('accounts')
        .update({ current_balance: lastFreshAcc.current_balance, status: lastFreshAcc.status })
        .eq('id', acc.id)
        .eq('current_balance', String(computedBal));
      if (glRbErr) {
        console.error('[API /api/transactions] GL failure balance rollback error:', glRbErr);
      }
      return NextResponse.json({ success: false, message: `GL batch posting failed (${glRes.error}); repayment rolled back.` }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    // 6. Record in immutable audit log (non-blocking)
    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'OPERATIONAL_BANKING_EVENT',
      action: isCashPending ? 'CASH_RECEIPT_STAGED' : 'REPAYMENT_COLLECTED',
      entityType: 'TRANSACTION',
      entityId: txnRef,
      payloadBefore: { balance: Number(acc.current_balance) },
      payloadAfter: { accountNumber, amount: payAmt, mode: assignedMode, balanceAfter: computedBal, status: isCashPending ? 'PENDING_VERIFICATION' : 'SETTLED' },
      details: `Repayment ₹${payAmt.toLocaleString('en-IN')} (${assignedMode}) recorded for ${accountNumber}`
    });

    // 7. Dispatch Statutory Multi-Channel Repayment Notification
    try {
      const custData = acc.customers ? (Array.isArray(acc.customers) ? acc.customers[0] : acc.customers) : null;
      const targetAccNum = acc.account_number || accountNumber;
      if (custData?.phone) {
        if (isCashPending) {
          dispatchBorrowerNotification({
            recipientPhone: custData.phone,
            eventType: NotificationEventType.CASH_RECEIPT_ISSUED,
            customerId: custData.cif_number,
            accountNumber: targetAccNum,
            variables: {
              var1: txnRef,
              var2: payAmt,
              var3: makerId || 'Field Officer'
            }
          }).catch(() => {});
        } else {
          dispatchBorrowerNotification({
            recipientPhone: custData.phone,
            eventType: NotificationEventType.REPAYMENT_RECEIVED,
            customerId: custData.cif_number,
            accountNumber: targetAccNum,
            variables: {
              var1: payAmt,
              var2: targetAccNum,
              var3: computedBal,
              var4: txnRef
            }
          }).catch(() => {});
        }
      }
    } catch (notifErr) {
      console.warn('[Transactions API] Failed to dispatch repayment notification:', notifErr);
    }

    return NextResponse.json({
      success: true,
      message: `Repayment of ₹${payAmt.toLocaleString('en-IN')} recorded successfully`,
      transaction: txn,
      balanceAfter: computedBal
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/transactions POST] Error:', err);
    return NextResponse.json({ success: false, message: err.message || 'Server error' }, { status: 500 });
  }
}
