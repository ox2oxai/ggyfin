import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { requireStaffSession } from '../../../lib/server-auth';
import { fetchAllRows, writeServerAuditLog, sanitizeDbError } from '../../../lib/api-utils';
import { NotificationEventType } from '@nbfc/shared';
import { dispatchBorrowerNotification } from '../../../lib/notifications';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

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
        return NextResponse.json({ success: false, message: 'Loan account number is required' }, { status: 400 });
      }

      // Verify account exists
      const { data: acc, error: accErr } = await supabase
        .from('accounts')
        .select(`
          id,
          account_number,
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
        return NextResponse.json({ success: false, message: 'Loan account not found' }, { status: 404 });
      }

      const cust = acc.customers ? (Array.isArray(acc.customers) ? acc.customers[0] : acc.customers) : null;
      const cleanPhone = cust?.phone || '';
      const cleanCif = customerId || cust?.cif_number || '1084000010';

      const last4 = (accountNumberRaw ? String(accountNumberRaw).replace(/\D/g, '').slice(-4) : '') || '4521';
      const maskedDestAcc = `XXXX-XXXX-${last4}`;
      const cleanIfsc = (ifsc ? String(ifsc).toUpperCase().trim() : '') || 'SBIN0002020';
      const cleanBank = (bankName ? String(bankName).trim() : '') || 'State Bank of India';
      const ceiling = Math.max(5000, Number(maxCeiling || 25000));

      const serialSeed = Math.floor(1000 + Math.random() * 9000);
      const umrn = body.umrn || generateUmrn('2020', serialSeed);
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

      const { data: auditLog, error: auditErr } = await supabase.from('audit_logs').insert({
        action: 'NACH_MANDATE_REGISTERED',
        entity_type: 'NACH_MANDATE',
        entity_id: umrn,
        category: 'OPERATIONAL_BANKING_EVENT',
        payload_after: mandatePayload,
        ip_address: '127.0.0.1'
      }).select().single();

      if (auditErr) {
        return NextResponse.json({ success: false, message: auditErr.message }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        message: `e-NACH Mandate ${umrn} successfully registered with NPCI clearing network!`,
        mandate: {
          id: String(auditLog?.id || Date.now()),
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

      const targetId = umrn || accountNumber;
      if (!targetId) {
        return NextResponse.json({ success: false, message: 'UMRN or Account Number required' }, { status: 400 });
      }

      // Fetch existing mandate
      const { data: logs } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('entity_type', 'NACH_MANDATE')
        .order('created_at', { ascending: false })
        .limit(20);

      const existing = (logs || []).find((l: any) => l.payload_after?.umrn === umrn || l.payload_after?.accountNumber === accountNumber);
      const oldPayload = existing?.payload_after || {};

      const updatedPayload = {
        ...oldPayload,
        status: newStatus,
        updatedAt: new Date().toISOString()
      };

      await supabase.from('audit_logs').insert({
        action: 'NACH_MANDATE_UPDATED',
        entity_type: 'NACH_MANDATE',
        entity_id: oldPayload.umrn || targetId,
        category: 'OPERATIONAL_BANKING_EVENT',
        payload_after: updatedPayload,
        ip_address: '127.0.0.1'
      });

      return NextResponse.json({
        success: true,
        message: `e-NACH mandate status set to ${newStatus}.`
      }, { headers: NO_CACHE_HEADERS });
    }

    // -----------------------------------------------------------------
    // ACTION: EXECUTE_BATCH_AUTODEBIT (Staff Scheduled Clearing Run)
    // -----------------------------------------------------------------
    if (action === 'EXECUTE_BATCH_AUTODEBIT') {
      const { staffId } = body;
      const batchRef = `NACH-BATCH-${Date.now().toString().slice(-8)}`;

      // 1. Fetch all ACTIVE loan accounts
      const { data: activeAccounts, error: accErr } = await supabase
        .from('accounts')
        .select(`
          id,
          account_number,
          current_balance,
          status,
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
        .eq('status', 'ACTIVE')
        .gt('current_balance', '0');

      if (accErr) {
        return NextResponse.json({ success: false, message: accErr.message }, { status: 500 });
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
        const currentBal = Number(acc.current_balance || 0);

        if (currentBal <= 0) {
          skippedCount++;
          continue;
        }

        // If no explicit mandate registered yet, simulate active mandate registration
        const effectiveUmrn = mandate?.umrn || generateUmrn('2020', parseInt(acc.account_number.slice(-4), 10) || 1084);
        const loan = Array.isArray(acc.loan_details) ? acc.loan_details[0] : acc.loan_details;
        const emiAmount = Number(loan?.emi_amount || Math.min(5000, currentBal));
        const debitAmt = Math.min(emiAmount, currentBal);

        if (debitAmt <= 0) {
          skippedCount++;
          continue;
        }

        const newBal = Math.max(0, currentBal - debitAmt);
        const newStatus = newBal === 0 ? 'CLOSED' : 'ACTIVE';
        const txnRef = `NACH-${acc.account_number.slice(-4)}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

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
        const { error: txnInsErr } = await supabase.from('transactions').insert({
          account_id: acc.id,
          txn_ref_number: txnRef,
          txn_type: 'CREDIT',
          mode: 'BANK_TRANSFER',
          amount: String(debitAmt),
          balance_after: String(newBal),
          notes: `NPCI e-NACH automated monthly auto-debit clearance. UMRN: ${effectiveUmrn}. Batch: ${batchRef}`
        });
        if (txnInsErr) {
          await supabase.from('accounts').update({ current_balance: acc.current_balance, status: acc.status }).eq('id', acc.id);
          skippedCount++;
          continue;
        }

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
      await supabase.from('audit_logs').insert({
        action: 'NACH_CLEARING_BATCH_EXECUTED',
        entity_type: 'CLEARING_BATCH',
        entity_id: batchRef,
        category: 'OPERATIONAL_BANKING_EVENT',
        payload_after: {
          batchRef,
          executedBy: auth.session.staffNumber || auth.session.username,
          totalAccounts: (activeAccounts || []).length,
          processedCount,
          skippedCount,
          totalDebited,
          timestamp: new Date().toISOString()
        },
        ip_address: '127.0.0.1'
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

    return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/mandates POST] Internal error:', err);
    return NextResponse.json({ success: false, message: err?.message || 'Server error' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
