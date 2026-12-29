import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { getIstToday, writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS } from '../../../lib/api-utils';
import { postBalancedGlBatch } from '../../../lib/gl-poster';
import {
  IssueChequeSchema,
  computeChequeExpiryDate,
  isValidIfsc,
  normalizeTitleCase,
  sanitizeChequeNumber
} from '@nbfc/shared';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const { page, pageSize, from, to } = parsePaginationParams(request);
    const statusFilter = searchParams.get('status');

    const isScopedBranch = auth.session.role !== 'SYSTEM_ADMIN' && Boolean(auth.session.branchCode);
    let chequeQuery = supabase
      .from('issued_cheques')
      .select(`
        *,
        cheque_books ( id, bank_name, bank_account_number, ifsc_code ),
        accounts ( id, account_number, legacy_account_number, account_type )
      `, { count: 'exact' })
      .order('issued_date', { ascending: false })
      .range(from, to);

    if (isScopedBranch) {
      chequeQuery = chequeQuery.eq('branch_code', auth.session.branchCode);
    }
    if (statusFilter && statusFilter !== 'ALL') {
      chequeQuery = chequeQuery.eq('status', statusFilter);
    }

    let booksQuery = supabase.from('cheque_books').select('*').order('created_at', { ascending: false }).limit(50);
    if (isScopedBranch) {
      booksQuery = booksQuery.eq('branch_code', auth.session.branchCode);
    }

    const [{ data: cheques, count, error: cErr }, { data: books, error: bErr }] = await Promise.all([
      chequeQuery,
      booksQuery
    ]);

    if (cErr || bErr) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(cErr || bErr, 'Failed to load cheque register') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const todayIso = getIstToday();
    const enrichedCheques = (cheques || []).map((c: any) => ({
      ...c,
      isStale: c.status === 'ISSUED' && c.expiry_date < todayIso
    }));

    return NextResponse.json(
      {
        success: true,
        cheques: enrichedCheques,
        chequeBooks: books || [],
        pagination: buildPaginationMeta(page, pageSize, count ?? enrichedCheques.length)
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/cheques GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to fetch cheque register' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action || 'ISSUE_CHEQUE';
    const supabase = getSupabaseAdminClient();

    // 1. Register New Cheque Book
    if (action === 'CREATE_CHEQUE_BOOK') {
      const bankName = String(body.bankName || '').trim();
      const bankAccountNumber = String(body.bankAccountNumber || '').trim();
      const ifscCode = String(body.ifscCode || '').trim().toUpperCase();
      const startLeafNo = sanitizeChequeNumber(String(body.startLeafNo || ''));
      const endLeafNo = sanitizeChequeNumber(String(body.endLeafNo || ''));
      const branchCode = /^\d{4}$/.test(String(body.branchCode || '')) ? String(body.branchCode) : '2020';

      if (!bankName || !bankAccountNumber || !isValidIfsc(ifscCode) || startLeafNo.length < 5 || endLeafNo.length < 5) {
        return NextResponse.json(
          { success: false, message: 'Provide valid Bank Name, Account Number, 11-char IFSC, and 5-6 digit start/end leaf numbers.' },
          { status: 400 }
        );
      }

      if (Number(startLeafNo) > Number(endLeafNo)) {
        return NextResponse.json(
          { success: false, message: 'Start leaf number must be less than or equal to End leaf number.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('cheque_books')
        .insert({
          bank_name: bankName,
          bank_account_number: bankAccountNumber,
          ifsc_code: ifscCode,
          branch_code: branchCode,
          start_leaf_no: startLeafNo,
          end_leaf_no: endLeafNo,
          status: 'ACTIVE'
        })
        .select()
        .single();

      if (error) {
        return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to register cheque book') }, { status: error.code === '23505' ? 409 : 500 });
      }
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'CHEQUE_REGISTER',
        action: 'CHEQUE_BOOK_CREATED',
        entityType: 'CHEQUE_BOOK',
        entityId: data.id,
        payloadAfter: { bankName, startLeafNo, endLeafNo, branchCode },
        details: `Cheque book registered (${bankName}, leaves ${startLeafNo}-${endLeafNo})`
      });
      return NextResponse.json({ success: true, chequeBook: data, message: 'Cheque book registered.' });
    }

    // 2. Issue Cheque (Dual-Layer Validation)
    if (action === 'ISSUE_CHEQUE') {
      const parsed = IssueChequeSchema.safeParse(body.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json(
          { success: false, message: `${issue?.path?.join('.') || 'Cheque'}: ${issue?.message}` },
          { status: 400 }
        );
      }

      const makerUuid = auth.session.userId;

      const p = parsed.data;
      const expiryDate = computeChequeExpiryDate(p.issuedDate);

      if (p.chequeBookId) {
        const { data: book, error: bookErr } = await supabase
          .from('cheque_books')
          .select('id, status, start_leaf_no, end_leaf_no')
          .eq('id', p.chequeBookId)
          .single();
        if (bookErr || !book) {
          return NextResponse.json({ success: false, message: 'Selected cheque book not found.' }, { status: 404 });
        }
        if (book.status !== 'ACTIVE') {
          return NextResponse.json({ success: false, message: `Cheque book is ${book.status}, not ACTIVE.` }, { status: 400 });
        }
        const leaf = Number(p.chequeNumber);
        if (leaf < Number(book.start_leaf_no) || leaf > Number(book.end_leaf_no)) {
          return NextResponse.json(
            { success: false, message: `Cheque #${p.chequeNumber} is outside book range (${book.start_leaf_no} - ${book.end_leaf_no}).` },
            { status: 400 }
          );
        }
      }

      // Optional link by account number / legacy account number, and verify direct accountId
      let resolvedAccountId: string | null = p.accountId || null;
      let resolvedCustomerId: string | null = p.customerId || null;
      if (resolvedAccountId) {
        const { data: directAcc } = await supabase
          .from('accounts')
          .select('id, customer_id, status, branch_code')
          .eq('id', resolvedAccountId)
          .maybeSingle();
        if (!directAcc) {
          return NextResponse.json({ success: false, message: 'Target account not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
        }
        if (directAcc.status !== 'ACTIVE') {
          return NextResponse.json({ success: false, message: `Target account is ${directAcc.status}; cheque issuance requires ACTIVE account.` }, { status: 409, headers: NO_CACHE_HEADERS });
        }
        if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && directAcc.branch_code && directAcc.branch_code !== auth.session.branchCode) {
          return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch cheque issuance is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
        }
        resolvedCustomerId = resolvedCustomerId || directAcc.customer_id;
      } else if (body.accountRef) {
        const ref = String(body.accountRef).trim().replace(/[^a-zA-Z0-9_-]/g, '');
        if (ref) {
          const { data: acc } = await supabase
            .from('accounts')
            .select('id, customer_id, status, branch_code')
            .or(`account_number.eq.${ref},legacy_account_number.eq.${ref}`)
            .limit(1)
            .maybeSingle();
          if (acc) {
            if (acc.status !== 'ACTIVE') {
              return NextResponse.json({ success: false, message: `Target account is ${acc.status}; cheque issuance requires ACTIVE account.` }, { status: 409, headers: NO_CACHE_HEADERS });
            }
            if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && acc.branch_code && acc.branch_code !== auth.session.branchCode) {
              return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch cheque issuance is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
            }
            resolvedAccountId = acc.id;
            resolvedCustomerId = acc.customer_id;
          } else {
            return NextResponse.json({ success: false, message: `Account reference '${ref}' not found.` }, { status: 404, headers: NO_CACHE_HEADERS });
          }
        }
      }

      const { data: created, error } = await supabase
        .from('issued_cheques')
        .insert({
          cheque_book_id: p.chequeBookId || null,
          cheque_number: p.chequeNumber,
          customer_id: resolvedCustomerId,
          account_id: resolvedAccountId,
          payee_name: normalizeTitleCase(p.payeeName),
          issued_date: p.issuedDate,
          expiry_date: expiryDate,
          amount: p.amount,
          purpose: p.purpose,
          cheque_type: p.chequeType,
          status: 'ISSUED',
          maker_user_id: makerUuid,
          notes: p.notes || null
        })
        .select()
        .single();

      if (error) {
        return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to issue cheque') }, { status: error.code === '23505' ? 409 : 500 });
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'CHEQUE_REGISTER',
        action: 'CHEQUE_ISSUED',
        entityType: 'ISSUED_CHEQUE',
        entityId: p.chequeNumber,
        payloadAfter: { chequeNumber: p.chequeNumber, payeeName: p.payeeName, amount: p.amount, purpose: p.purpose },
        details: `Cheque #${p.chequeNumber} issued to ${p.payeeName} for ₹${p.amount.toLocaleString('en-IN')}`
      });

      return NextResponse.json({
        success: true,
        cheque: created,
        message: `Cheque #${p.chequeNumber} issued for ₹${p.amount.toLocaleString('en-IN')} (valid until ${expiryDate}).`
      });
    }

    // 3. Authorize / Clear / Stop Payment / Cancel (Four-Eyes Checker Enforced)
    if (['AUTHORIZE_CHEQUE', 'MARK_CLEARED', 'STOP_PAYMENT', 'CANCEL_CHEQUE'].includes(action)) {
      const chequeId = String(body.chequeId || '');
      const checkerUuid = auth.session.userId;
      if (!chequeId) {
        return NextResponse.json({ success: false, message: 'Cheque ID is required.' }, { status: 400 });
      }

      const { data: existing, error: fetchErr } = await supabase
        .from('issued_cheques')
        .select('*')
        .eq('id', chequeId)
        .single();

      if (fetchErr || !existing) {
        return NextResponse.json({ success: false, message: 'Cheque not found' }, { status: 404 });
      }

      const todayIso = getIstToday();
      if (['AUTHORIZE_CHEQUE', 'MARK_CLEARED'].includes(action) && existing.expiry_date && existing.expiry_date < todayIso) {
        return NextResponse.json({ success: false, message: `Cheque #${existing.cheque_number} expired on ${existing.expiry_date} (RBI 3-month validity rule).` }, { status: 400 });
      }
      if (!['ISSUED', 'PRESENTED'].includes(existing.status)) {
        return NextResponse.json(
          { success: false, message: `Cannot perform ${action}: cheque is already ${existing.status}.` },
          { status: 409 }
        );
      }

      if (existing.maker_user_id === checkerUuid) {
        return NextResponse.json(
          { success: false, message: 'RBI Four-Eyes Violation: Maker cannot authorize, clear, stop, or cancel their own issued cheque.' },
          { status: 403 }
        );
      }

      const updates: Record<string, any> = { updated_at: new Date().toISOString() };
      if (action === 'AUTHORIZE_CHEQUE') {
        if (existing.authorized_by_user_id) return NextResponse.json({ success: false, message: 'Cheque is already authorized.' }, { status: 409 });
        updates.authorized_by_user_id = checkerUuid;
      } else if (action === 'MARK_CLEARED') {
        if (!existing.authorized_by_user_id) {
          return NextResponse.json(
            { success: false, message: 'RBI Four-Eyes Violation: Cheque must be authorized by a Checker before marking CLEARED.' },
            { status: 409, headers: NO_CACHE_HEADERS }
          );
        }
        const rawClearedDate = body.clearedDate ? String(body.clearedDate).trim() : getIstToday();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawClearedDate)) {
          return NextResponse.json({ success: false, message: 'Invalid clearedDate format (expected YYYY-MM-DD).' }, { status: 400, headers: NO_CACHE_HEADERS });
        }
        const rawClearingRef = body.bankClearingRef ? String(body.bankClearingRef).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : `CTS-${Date.now()}`;
        updates.status = 'CLEARED';
        updates.cleared_date = rawClearedDate;
        updates.bank_clearing_ref = rawClearingRef || `CTS-${Date.now()}`;
      } else if (action === 'STOP_PAYMENT') {
        updates.status = 'STOP_PAYMENT';
        updates.notes = body.reason || 'Stop payment requested';
      } else if (action === 'CANCEL_CHEQUE') {
        updates.status = 'CANCELLED';
        updates.notes = body.reason || 'Leaf cancelled';
      }

      let updQuery = supabase
        .from('issued_cheques')
        .update(updates)
        .eq('id', chequeId)
        .eq('status', existing.status);
      if (action === 'AUTHORIZE_CHEQUE' || !existing.authorized_by_user_id) {
        updQuery = updQuery.is('authorized_by_user_id', null);
      } else {
        updQuery = updQuery.eq('authorized_by_user_id', existing.authorized_by_user_id);
      }
      const { data: updated, error: updErr } = await updQuery
        .select()
        .maybeSingle();

      if (updErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(updErr, 'Failed to update cheque status') }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      if (!updated) {
        return NextResponse.json(
          { success: false, message: 'Concurrent modification detected on this cheque. Please refresh and retry.' },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }

      if (action === 'MARK_CLEARED' && !String(existing.cheque_number || '').startsWith('TEST_')) {
        const purposeStr = String(existing.purpose || '').toUpperCase();
        const debitGlCode = purposeStr.includes('FD') || purposeStr.includes('DEPOSIT')
          ? '2001'
          : (purposeStr.includes('VENDOR') || purposeStr.includes('OPEX') || purposeStr.includes('EXPENSE'))
            ? '5002'
            : '1101';
        const glRes = await postBalancedGlBatch(supabase, {
          sourceModule: 'CHEQUE_CLEARING',
          sourceEntityId: existing.account_id || existing.cheque_number,
          narration: `Cheque #${existing.cheque_number} cleared (${updates.bank_clearing_ref})`,
          postedByUserId: checkerUuid,
          legs: [
            { glCode: debitGlCode, entryType: 'DEBIT', amount: Number(existing.amount), narration: `Cheque #${existing.cheque_number} to ${existing.payee_name}` },
            { glCode: '1002', entryType: 'CREDIT', amount: Number(existing.amount), narration: `Bank clearing ${updates.bank_clearing_ref}` }
          ]
        });
        if (!glRes.ok) {
          await supabase
            .from('issued_cheques')
            .update({ status: existing.status, cleared_date: existing.cleared_date, bank_clearing_ref: existing.bank_clearing_ref })
            .eq('id', chequeId)
            .eq('status', 'CLEARED');
          return NextResponse.json(
            { success: false, message: `GL batch posting failed (${glRes.error}); cheque clearance rolled back.` },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'CHEQUE_REGISTER',
        action,
        entityType: 'ISSUED_CHEQUE',
        entityId: existing.cheque_number,
        payloadBefore: { status: existing.status },
        payloadAfter: updates,
        details: `Cheque #${existing.cheque_number} updated (${action})`
      });

      return NextResponse.json({ success: true, cheque: updated, message: `Cheque #${existing.cheque_number} updated (${action}).` }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: false, message: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/cheques POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Cheque operation failed' }, { status: 500 });
  }
}
