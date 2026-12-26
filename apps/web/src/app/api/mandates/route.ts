import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { requireStaffSession } from '../../../lib/server-auth';
import { fetchAllRows, writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS, getIstToday } from '../../../lib/api-utils';
import { postBalancedGlBatch } from '../../../lib/gl-poster';
import { buildBilingualPreDebitReminder, NotificationEventType } from '@nbfc/shared';
import { dispatchBorrowerNotification } from '../../../lib/notifications';

export const dynamic = 'force-dynamic';

export interface NachMandateRecord {
  id: string;
  umrn: string; // Unique Mandate Reference Number (20 chars)
  customerId: string;
  accountNumber: string;
  bankName: string;
  ifsc: string;
  maskedAccountNumber: string;
  maxCeiling: number;
  frequency: string;
  status: 'ACTIVE' | 'PAUSED';
  registeredAt: string;
  lastDebitedAt?: string;
}

/**
 * Generates an NPCI-compliant Unique Mandate Reference Number (UMRN).
 * Format: UMRN[Year 4][SOL 4][Serial 8] (e.g. UMRN2026202000018421)
 */
function generateUmrn(sol: string = '2020', serial: number = 1): string {
  const year = new Date().getFullYear().toString();
  const solClean = sol.padEnd(4, '0').slice(0, 4);
  const seqClean = serial.toString().padStart(8, '0').slice(-8);
  return `UMRN${year}${solClean}${seqClean}`;
}

// -------------------------------------------------------------
// GET /api/mandates?customerId=...&accountNumber=...
// -------------------------------------------------------------
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const { page, pageSize, from, to } = parsePaginationParams(request);
    const customerId = searchParams.get('customerId') || '';
    const accountNumber = searchParams.get('accountNumber') || '';

    const { data: logs, error } = await fetchAllRows((rFrom, rTo) =>
      supabase
        .from('audit_logs')
        .select('id, action, entity_id, payload_after, created_at')
        .eq('entity_type', 'NACH_MANDATE')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(rFrom, rTo)
    );

    if (error) {
      console.error('[API /api/mandates GET] Supabase error:', error);
      return NextResponse.json({ success: false, message: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    // De-duplicate latest mandate state by UMRN or AccountNumber
    const mandateMap = new Map<string, NachMandateRecord>();

    for (const log of logs || []) {
      const p = log.payload_after;
      if (!p || !p.umrn) continue;

      if (customerId && p.customerId !== customerId) continue;
      if (accountNumber && p.accountNumber !== accountNumber) continue;

      const key = p.accountNumber || p.umrn;
      if (!mandateMap.has(key)) {
        mandateMap.set(key, {
          id: String(log.id),
          umrn: p.umrn,
          customerId: p.customerId,
          accountNumber: p.accountNumber,
          bankName: p.bankName || 'State Bank of India',
          ifsc: p.ifsc || 'SBIN0002020',
          maskedAccountNumber: p.maskedAccountNumber || 'XXXX-XXXX-4521',
          maxCeiling: Number(p.maxCeiling || 25000),
          frequency: p.frequency || 'MONTHLY',
          status: p.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
          registeredAt: p.registeredAt || log.created_at,
          lastDebitedAt: p.lastDebitedAt
        });
      }
    }

    const allMandates = Array.from(mandateMap.values());
    const mandates = allMandates.slice(from, to + 1);
    return NextResponse.json(
      {
        success: true,
        mandates,
        pagination: buildPaginationMeta(page, pageSize, allMandates.length)
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/mandates GET] Internal error:', err);
    return NextResponse.json({ success: false, message: 'Failed to fetch mandates' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

// -------------------------------------------------------------
// POST /api/mandates
// -------------------------------------------------------------
export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action || 'REGISTER_MANDATE';
    if (action === 'EXECUTE_BATCH_AUTODEBIT' && !['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN'].includes(auth.session.role)) {
      return NextResponse.json({ success: false, message: 'Forbidden: Only Branch Manager, Authorizer, or System Admin can execute NACH clearing.' }, { status: 403, headers: NO_CACHE_HEADERS });
    }
    const supabase = getSupabaseAdminClient();

    // -----------------------------------------------------------------
    // ACTION: REGISTER_MANDATE
    // -----------------------------------------------------------------
    if (action === 'REGISTER_MANDATE') {
      const {
        customerId,
        accountNumber,
        bankName,
        accountNumberRaw,
        ifsc,
        maxCeiling
      } = body;

      if (!accountNumber) {
        return NextResponse.json({ success: false, message: 'Loan account number is required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      // Verify account exists, is ACTIVE LOAN, and belongs to caller's branch
      const { data: acc, error: accErr } = await supabase
        .from('accounts')
        .select(`
          id,
          account_number,
          account_type,
          status,
          branch_code,
          current_balance,
          customers (
            id,
            cif_number,
            full_name,
            phone
          )
        `)
        .eq('account_number', accountNumber.trim())
        .maybeSingle();

      if (accErr || !acc) {
        return NextResponse.json({ success: false, message: 'Loan account not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (acc.account_type !== 'LOAN' || acc.status !== 'ACTIVE') {
        return NextResponse.json(
          { success: false, message: `e-NACH mandate requires an ACTIVE LOAN account (got ${acc.account_type} / ${acc.status}).` },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && acc.branch_code && acc.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch mandate registration is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }

      const cust = acc.customers ? (Array.isArray(acc.customers) ? acc.customers[0] : acc.customers) : null;
      const cleanPhone = cust?.phone || '';
      const cleanCif = customerId || cust?.cif_number || '1084000010';

      const last4 = (accountNumberRaw ? String(accountNumberRaw).replace(/\D/g, '').slice(-4) : '') || '4521';
      const maskedDestAcc = `XXXX-XXXX-${last4}`;
      const cleanIfsc = (ifsc ? String(ifsc).toUpperCase().trim() : '') || 'SBIN0002020';
      const cleanBank = (bankName ? String(bankName).trim() : '') || 'State Bank of India';
      const ceiling = Math.max(5000, Number(maxCeiling || 25000));

      const { data: existingMandateLogs } = await supabase
        .from('audit_logs')
        .select('payload_after')
        .eq('entity_type', 'NACH_MANDATE')
        .eq('payload_after->>accountNumber', acc.account_number)
        .order('created_at', { ascending: false })
        .limit(1);
      if (existingMandateLogs?.[0]?.payload_after?.status === 'ACTIVE') {
        return NextResponse.json(
          { success: false, message: `An active e-NACH mandate (${existingMandateLogs[0].payload_after.umrn}) already exists for ${acc.account_number}.` },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }

      const serialSeed = crypto.randomInt(10000000, 99999999);
      const umrn = body.umrn || generateUmrn(acc.branch_code || '2020', serialSeed);
      const registeredAt = new Date().toISOString();

      const mandatePayload = {
        umrn,
        customerId: cleanCif,
        accountNumber: acc.account_number,
        bankName: cleanBank,
        ifsc: cleanIfsc,
        maskedAccountNumber: maskedDestAcc,
        maxCeiling: ceiling,
        frequency: 'MONTHLY',
        status: 'ACTIVE',
        registeredAt,
        details: `NPCI e-NACH auto-debit mandate registered for ${acc.account_number} with ${cleanBank} (${cleanIfsc})`
      };

      const auditRes = await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'NACH_MANDATE_REGISTERED',
        entityType: 'NACH_MANDATE',
        entityId: umrn,
        payloadAfter: mandatePayload,
        details: mandatePayload.details
      });

      if (!auditRes.ok) {
        return NextResponse.json({ success: false, message: auditRes.error || 'Failed to register mandate' }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      if (cust?.id) {
        await supabase.from('payment_mandates').upsert(
          {
            account_id: acc.id,
            customer_id: cust.id,
            mandate_type: body.mandateType === 'UPI_AUTOPAY' ? 'UPI_AUTOPAY' : 'E_NACH',
            umrn,
            bank_name: cleanBank,
            ifsc_code: cleanIfsc,
            masked_account_no: maskedDestAcc,
            max_ceiling_inr: ceiling,
            frequency: body.frequency || 'MONTHLY',
            status: 'ACTIVE',
            next_debit_date: body.nextDebitDate || null,
            updated_at: registeredAt
          },
          { onConflict: 'umrn' }
        );
      }

      return NextResponse.json({
        success: true,
        message: `e-NACH Mandate ${umrn} successfully registered with NPCI clearing network!`,
        mandate: {
          id: umrn,
          ...mandatePayload
        }
      }, { headers: NO_CACHE_HEADERS });
    }

    // -----------------------------------------------------------------
    // ACTION: TOGGLE_MANDATE
    // -----------------------------------------------------------------
    if (action === 'TOGGLE_MANDATE') {
      const { umrn, accountNumber, status } = body;
      const newStatus = status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';

      const cleanUmrn = umrn ? String(umrn).trim().replace(/[^A-Za-z0-9_-]/g, '') : '';
      const cleanAccNo = accountNumber ? String(accountNumber).trim().replace(/[^A-Za-z0-9_-]/g, '') : '';
      const targetId = cleanUmrn || cleanAccNo;
      if (!targetId) {
        return NextResponse.json({ success: false, message: 'UMRN or Account Number required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      // Fetch existing mandate directly by sanitized UMRN or accountNumber
      const orFilter = cleanUmrn && cleanAccNo
        ? `entity_id.eq.${cleanUmrn},payload_after->>umrn.eq.${cleanUmrn},payload_after->>accountNumber.eq.${cleanAccNo}`
        : cleanUmrn
          ? `entity_id.eq.${cleanUmrn},payload_after->>umrn.eq.${cleanUmrn}`
          : `payload_after->>accountNumber.eq.${cleanAccNo}`;

      const { data: logs, error: logErr } = await supabase
        .from('audit_logs')
        .select('payload_after')
        .eq('entity_type', 'NACH_MANDATE')
        .or(orFilter)
        .order('created_at', { ascending: false })
        .limit(1);

      if (logErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(logErr, 'Failed to read mandate') }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      const existing = logs?.[0];
      if (!existing?.payload_after) {
        return NextResponse.json({ success: false, message: `Mandate ${targetId} not found` }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      const oldPayload = existing.payload_after;

      const updatedPayload = {
        ...oldPayload,
        status: newStatus,
        updatedAt: new Date().toISOString()
      };

      const toggleAudit = await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'NACH_MANDATE_UPDATED',
        entityType: 'NACH_MANDATE',
        entityId: oldPayload.umrn || targetId,
        payloadBefore: { status: oldPayload.status },
        payloadAfter: updatedPayload,
        details: `e-NACH mandate ${oldPayload.umrn || targetId} set to ${newStatus}`
      });
      if (!toggleAudit.ok) {
        return NextResponse.json({ success: false, message: toggleAudit.error || 'Failed to update mandate' }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      return NextResponse.json({
        success: true,
        message: `e-NACH mandate status set to ${newStatus}.`
      }, { headers: NO_CACHE_HEADERS });
    }

    // -----------------------------------------------------------------
    // ACTION: EXECUTE_BATCH_AUTODEBIT (Staff Scheduled Clearing Run)
    // -----------------------------------------------------------------
    if (action === 'EXECUTE_BATCH_AUTODEBIT') {
      const batchRef = `NACH-BATCH-${Date.now().toString().slice(-8)}`;
      const currentCycleMonth = getIstToday().slice(0, 7);

      // 1. Fetch all ACTIVE non-test loan accounts (branch-scoped for non-SYSTEM_ADMIN)
      let accBatchQuery = supabase
        .from('accounts')
        .select(`
          id,
          account_number,
          current_balance,
          status,
          branch_code,
          customers (
            id,
            cif_number,
            full_name,
            phone
          ),
          loan_details (
            principal_amount,
            emi_amount
          )
        `)
        .eq('account_type', 'LOAN')
        .eq('status', 'ACTIVE')
        .not('account_number', 'like', 'TEST_%')
        .gt('current_balance', '0');

      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode) {
        accBatchQuery = accBatchQuery.eq('branch_code', auth.session.branchCode);
      }

      const { data: activeAccounts, error: accErr } = await accBatchQuery;

      if (accErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(accErr, 'Failed to read active loan accounts') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      // 2. Fetch latest active mandates
      const { data: mandateLogs } = await fetchAllRows((rFrom, rTo) =>
        supabase
          .from('audit_logs')
          .select('payload_after, created_at')
          .eq('entity_type', 'NACH_MANDATE')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(rFrom, rTo)
      );

      const latestMandateByAcc = new Map<string, any>();
      for (const m of mandateLogs || []) {
        const p = m.payload_after;
        if (!p || !p.accountNumber) continue;
        if (!latestMandateByAcc.has(p.accountNumber)) latestMandateByAcc.set(p.accountNumber, p);
      }

      let processedCount = 0;
      let totalDebited = 0;
      let skippedCount = 0;
      const settlements: any[] = [];

      // 3. Process each eligible account
      for (const acc of activeAccounts || []) {
        const mandate = latestMandateByAcc.get(acc.account_number);
        if (!mandate || mandate.status === 'PAUSED') { skippedCount++; continue; }
        if (mandate.lastDebitedAt && String(mandate.lastDebitedAt).slice(0, 7) === currentCycleMonth) {
          skippedCount++;
          continue;
        }
        const currentBal = Number(acc.current_balance || 0);

        if (currentBal <= 0) {
          skippedCount++;
          continue;
        }

        const effectiveUmrn = mandate.umrn;
        const loan = Array.isArray(acc.loan_details) ? acc.loan_details[0] : acc.loan_details;
        const emiAmount = Number(loan?.emi_amount || Math.min(5000, currentBal));
        const maxCeiling = Number(mandate.maxCeiling || emiAmount);
        const debitAmt = Math.min(emiAmount, currentBal, maxCeiling);

        if (debitAmt <= 0) {
          skippedCount++;
          continue;
        }

        const newBal = Math.max(0, Number((currentBal - debitAmt).toFixed(2)));
        const newStatus = newBal === 0 ? 'CLOSED' : 'ACTIVE';
        const txnRef = `NACH-${acc.account_number.slice(-4)}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

        const { data: cycleTxn } = await supabase
          .from('transactions')
          .select('id')
          .eq('account_id', acc.id)
          .like('notes', `%Cycle: ${currentCycleMonth}%`)
          .limit(1)
          .maybeSingle();
        if (cycleTxn) {
          skippedCount++;
          continue;
        }

        const { data: upAcc, error: upErr } = await supabase
          .from('accounts')
          .update({ current_balance: String(newBal), status: newStatus })
          .eq('id', acc.id)
          .eq('current_balance', acc.current_balance)
          .select('id')
          .maybeSingle();

        if (upErr || !upAcc) {
          skippedCount++;
          continue;
        }

        // Insert double-entry ledger record
        const { data: insTxn, error: txnInsErr } = await supabase.from('transactions').insert({
          account_id: acc.id,
          txn_ref_number: txnRef,
          txn_type: 'CREDIT',
          mode: 'BANK_TRANSFER',
          amount: String(debitAmt),
          balance_after: String(newBal),
          notes: `NPCI e-NACH automated monthly auto-debit clearance. UMRN: ${effectiveUmrn}. Batch: ${batchRef}. Cycle: ${currentCycleMonth}`
        }).select('id').single();
        if (txnInsErr) {
          await supabase.from('accounts').update({ current_balance: acc.current_balance, status: acc.status }).eq('id', acc.id).eq('current_balance', String(newBal));
          skippedCount++;
          continue;
        }

        const glRes = await postBalancedGlBatch(supabase, {
          sourceModule: 'NACH_AUTODEBIT',
          sourceEntityId: acc.account_number,
          narration: `NPCI e-NACH clearing ${txnRef} (${batchRef})`,
          postedByUserId: auth.session.userId,
          legs: [
            { glCode: '1002', entryType: 'DEBIT', amount: debitAmt, narration: `NACH bank clearing ${txnRef}` },
            { glCode: '1101', entryType: 'CREDIT', amount: debitAmt, narration: `Principal repayment ${acc.account_number}` }
          ]
        });
        if (!glRes.ok) {
          if (insTxn?.id) await supabase.from('transactions').delete().eq('id', insTxn.id);
          await supabase.from('accounts').update({ current_balance: acc.current_balance, status: acc.status }).eq('id', acc.id).eq('current_balance', String(newBal));
          skippedCount++;
          continue;
        }

        await writeServerAuditLog(supabase, auth.session, request, {
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'NACH_MANDATE_UPDATED',
          entityType: 'NACH_MANDATE',
          entityId: effectiveUmrn,
          payloadAfter: { ...mandate, lastDebitedAt: new Date().toISOString(), lastBatchRef: batchRef },
          details: `Mandate ${effectiveUmrn} debited ₹${debitAmt} in batch ${batchRef}`
        });

        // Trigger Statutory TRAI DLT & WhatsApp Alert
        const cust = Array.isArray(acc.customers) ? acc.customers[0] : acc.customers;
        if (cust?.phone) {
          dispatchBorrowerNotification({
            recipientPhone: cust.phone,
            eventType: NotificationEventType.REPAYMENT_RECEIVED,
            customerId: cust.cif_number,
            accountNumber: acc.account_number,
            variables: {
              var1: debitAmt,
              var2: acc.account_number,
              var3: newBal,
              var4: txnRef
            }
          }).catch(() => {});
        }

        processedCount++;
        totalDebited += debitAmt;
        settlements.push({
          accountNumber: acc.account_number,
          borrowerName: cust?.full_name || 'Borrower',
          umrn: effectiveUmrn,
          amount: debitAmt,
          balanceAfter: newBal,
          status: 'CLEARED',
          reference: txnRef
        });
      }

      // Record batch audit trail
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'NACH_CLEARING_BATCH_EXECUTED',
        entityType: 'CLEARING_BATCH',
        entityId: batchRef,
        payloadAfter: {
          batchRef,
          executedBy: auth.session.staffNumber || auth.session.username,
          totalAccounts: (activeAccounts || []).length,
          processedCount,
          skippedCount,
          totalDebited,
          timestamp: new Date().toISOString()
        },
        details: `NPCI e-NACH clearing batch ${batchRef}: ${processedCount} cleared, ${skippedCount} skipped, ₹${totalDebited.toLocaleString('en-IN')}`
      });

      return NextResponse.json({
        success: true,
        message: `NPCI e-NACH clearing batch executed successfully! Cleared ${processedCount} accounts for ₹${totalDebited.toLocaleString('en-IN')}.`,
        summary: {
          batchRef,
          processedCount,
          skippedCount,
          totalDebited,
          totalAccounts: (activeAccounts || []).length,
          settlements
        }
      }, { headers: NO_CACHE_HEADERS });
    }

    // -----------------------------------------------------------------
    // ACTION: SEND_T3_PREDEBIT_REMINDERS (Kannada + English T-3 Day Alert)
    // -----------------------------------------------------------------
    if (action === 'SEND_T3_PREDEBIT_REMINDERS') {
      const targetDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const dedupeCutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: dueMandates, error: mErr } = await supabase
        .from('payment_mandates')
        .select('id, umrn, max_ceiling_inr, next_debit_date, last_pre_debit_notified_at, accounts(account_number, loan_details(emi_amount)), customers(cif_number, full_name, phone)')
        .eq('status', 'ACTIVE')
        .lte('next_debit_date', targetDate);

      if (mErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(mErr, 'Failed to query due mandates') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      let notifiedCount = 0;
      for (const m of dueMandates || []) {
        if (m.last_pre_debit_notified_at && m.last_pre_debit_notified_at >= dedupeCutoffIso) continue;
        const acc = Array.isArray(m.accounts) ? m.accounts[0] : m.accounts;
        const cust = Array.isArray(m.customers) ? m.customers[0] : m.customers;
        const loanDet = acc?.loan_details ? (Array.isArray(acc.loan_details) ? acc.loan_details[0] : acc.loan_details) : null;
        const debitAmt = Number(loanDet?.emi_amount || m.max_ceiling_inr || 0);
        if (!cust?.phone || !acc?.account_number || debitAmt <= 0) continue;

        const msg = buildBilingualPreDebitReminder({
          borrowerName: cust.full_name || 'Borrower',
          accountNumber: acc.account_number,
          debitAmountInr: debitAmt,
          debitDateIso: m.next_debit_date || targetDate,
          umrn: m.umrn
        });

        dispatchBorrowerNotification({
          recipientPhone: cust.phone,
          eventType: NotificationEventType.REPAYMENT_RECEIVED,
          customerId: cust.cif_number,
          accountNumber: acc.account_number,
          variables: { var1: msg.en, var2: msg.kn }
        }).catch(() => {});

        await supabase
          .from('payment_mandates')
          .update({ last_pre_debit_notified_at: new Date().toISOString() })
          .eq('id', m.id);
        notifiedCount++;
      }

      return NextResponse.json({ success: true, targetDate, notifiedCount }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/mandates POST] Internal error:', err);
    return NextResponse.json({ success: false, message: err?.message || 'Server error' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
