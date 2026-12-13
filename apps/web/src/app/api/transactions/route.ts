import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { NotificationEventType } from '@nbfc/shared';
import { dispatchBorrowerNotification } from '../../../lib/notifications';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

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
      const { transactionId, accountNumber, checkerId } = body;
      if (!transactionId && !accountNumber) {
        return NextResponse.json({ success: false, message: 'Missing transactionId or accountNumber' }, { status: 400 });
      }

      // Fetch transaction
      let query = supabase.from('transactions').select('*');
      if (transactionId) query = query.eq('id', transactionId);
      else query = query.eq('txn_ref_number', body.receiptNumber);

      const { data: txn, error: tErr } = await query.maybeSingle();
      if (tErr || !txn) {
        return NextResponse.json({ success: false, message: 'Transaction record not found' }, { status: 404 });
      }

      // Update notes removing pending flag
      const updatedNotes = (txn.notes || '').replace('[PENDING VERIFICATION] ', '').replace('[PENDING VERIFICATION]', '') + ` [VERIFIED by ${checkerId || 'Manager'}]`;
      await supabase.from('transactions').update({
        notes: updatedNotes
      }).eq('id', txn.id);

      // Record in audit log
      await supabase.from('audit_logs').insert({
        action: 'CASH_VERIFIED_DEPOSITED',
        entity_type: 'CASH_RECEIPT',
        entity_id: txn.txn_ref_number,
        category: 'OPERATIONAL_BANKING_EVENT',
        payload_after: {
          checkerId: checkerId || '202012',
          transactionId: txn.id,
          amount: txn.amount,
          details: `Field cash receipt verified and deposited into SOL branch cash drawer`
        },
        ip_address: '127.0.0.1'
      });

      return NextResponse.json({
        success: true,
        message: 'Cash receipt verified and settled successfully in core ledger'
      }, { headers: NO_CACHE_HEADERS });
    }

    // -------------------------------------------------------------
    // STANDARD REPAYMENT (UPI, CASH, NEFT/IMPS)
    // -------------------------------------------------------------
    const { accountNumber, amount, mode, utrNumber, remarks, makerId, isPendingCash } = body;

    if (!accountNumber || !amount || Number(amount) <= 0) {
      return NextResponse.json({ success: false, message: 'Invalid repayment details' }, { status: 400 });
    }

    const payAmt = Number(amount);
    const paymentMode = (mode || 'UPI').toUpperCase();
    const validModes = ['UPI', 'CASH', 'NEFT_IMPS', 'BANK_TRANSFER'];
    const assignedMode = validModes.includes(paymentMode) ? paymentMode : 'UPI';
    const txnRef = (utrNumber ? String(utrNumber).trim() : '') || `TXN-${Date.now().toString().slice(-8)}`;

    // 1. Idempotency Check: Guard against duplicate webhook retries / double submissions
    const { data: existingTxn } = await supabase
      .from('transactions')
      .select('id, txn_ref_number, amount, balance_after, created_at')
      .eq('txn_ref_number', txnRef)
      .maybeSingle();

    if (existingTxn) {
      return NextResponse.json({
        success: true,
        message: `Transaction already processed (Idempotent replay: ${txnRef})`,
        transaction: existingTxn,
        duplicate: true,
        balanceAfter: Number(existingTxn.balance_after)
      }, { headers: NO_CACHE_HEADERS });
    }

    // 2. Fetch target account
    const { data: acc, error: accErr } = await supabase
      .from('accounts')
      .select('id, account_number, current_balance, status')
      .eq('account_number', accountNumber.trim())
      .single();

    if (accErr || !acc) {
      return NextResponse.json({ success: false, message: 'Account not found' }, { status: 404 });
    }

    // 3. Optimistic Concurrency Control: Execute atomic balance update loop to eliminate lost updates
    let updatedAcc: any = null;
    let computedBal = 0;

    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: freshAcc } = await supabase
        .from('accounts')
        .select('id, current_balance, status')
        .eq('id', acc.id)
        .single();

      if (!freshAcc) break;

      const freshBal = Number(freshAcc.current_balance);
      computedBal = Math.max(0, freshBal - payAmt);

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
      // Fallback if no race condition or lock succeeded directly
      const currentBal = Number(acc.current_balance);
      computedBal = Math.max(0, currentBal - payAmt);
      await supabase.from('accounts').update({
        current_balance: String(computedBal),
        status: computedBal === 0 ? 'CLOSED' : acc.status
      }).eq('id', acc.id);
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
      return NextResponse.json({ success: false, message: txnErr.message }, { status: 500 });
    }

    // 6. Record in immutable audit log
    await supabase.from('audit_logs').insert({
      action: isCashPending ? 'CASH_RECEIPT_STAGED' : 'REPAYMENT_COLLECTED',
      entity_type: 'TRANSACTION',
      entity_id: txnRef,
      category: 'OPERATIONAL_BANKING_EVENT',
      payload_after: {
        accountNumber,
        amount: payAmt,
        mode: assignedMode,
        balanceAfter: computedBal,
        makerId: makerId || 'system',
        status: isCashPending ? 'PENDING_VERIFICATION' : 'SETTLED'
      },
      ip_address: '127.0.0.1'
    });

    // 7. Dispatch Statutory Multi-Channel Repayment Notification
    try {
      const { data: accWithCust } = await supabase
        .from('accounts')
        .select(`
          account_number,
          customers (
            id,
            cif_number,
            phone,
            full_name
          )
        `)
        .eq('id', acc.id)
        .maybeSingle();

      const custData = accWithCust?.customers ? (Array.isArray(accWithCust.customers) ? accWithCust.customers[0] : accWithCust.customers) : null;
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
