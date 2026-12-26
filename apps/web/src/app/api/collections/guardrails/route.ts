import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { NO_CACHE_HEADERS, writeServerAuditLog, sanitizeDbError, getIstToday } from '../../../../lib/api-utils';
import {
  buildBilingualForm1012CashReceipt,
  evaluateFieldContactGuardrails,
  isWithinRbiRecoveryHours,
  NotificationEventType
} from '@nbfc/shared';
import { dispatchBorrowerNotification } from '../../../../lib/notifications';
import { postBalancedGlBatch } from '../../../../lib/gl-poster';

export const dynamic = 'force-dynamic';

const GuardrailLogInteractionSchema = z.object({
  accountId: z.string().uuid(),
  interactionType: z.enum(['CALL', 'WHATSAPP', 'SMS', 'PHYSICAL_VISIT', 'CASH_COLLECTION']),
  contactTargetType: z.string().trim().min(1).max(32).default('BORROWER'),
  gpsLat: z.number().finite().min(-90).max(90).optional().nullable(),
  gpsLng: z.number().finite().min(-180).max(180).optional().nullable(),
  borrowerOtpVerified: z.boolean().optional().default(false),
  cashCollectedInr: z.number().finite().min(0).max(20000).optional().default(0),
  disposition: z.string().trim().min(1).max(80).default('CONTACTED'),
  notes: z.string().trim().max(500).optional().default('')
});

function getCurrentIstWeekStart(): string {
  const today = getIstToday();
  const d = new Date(`${today}T00:00:00Z`);
  const day = d.getUTCDay();
  const diff = (day === 0 ? -6 : 1) - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

/**
 * POST /api/collections/guardrails
 * Enforces Karnataka 2025 Microloan Act & RBI Fair Practices Collection Guardrails:
 *  - ASSIGN_AND_NOTIFY: Assigns agent and sends mandatory pre-visit SMS/email disclosure
 *  - REVEAL_PHONE: Blocks borrower phone reveal until pre-visit SMS disclosure is logged
 *  - LOG_INTERACTION: Enforces 8 AM-7 PM IST, 3 calls/day, 1 visit/week, zero-harassment target check,
 *                     GPS + borrower OTP for <₹20k cash, Kannada+English Form 10-12 SMS receipt, and ₹25k/24h freeze
 *  - REMIT_BRANCH_CASH: Clears unremitted cash balance and lifts collection freeze
 */
export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;

    const body = await request.json();
    const action = String(body.action || '').toUpperCase();
    const supabase = getSupabaseAdminClient();
    const istHour =
      process.env.NODE_ENV === 'test' && typeof body.overrideIstHour === 'number'
        ? body.overrideIstHour
        : isWithinRbiRecoveryHours().istHour;
    const istToday = getIstToday();
    const istWeekStart = getCurrentIstWeekStart();

    if (action === 'ASSIGN_AND_NOTIFY') {
      const { accountId } = body;
      if (!accountId) {
        return NextResponse.json({ success: false, message: 'accountId is required.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      const { data: acc, error: accErr } = await supabase
        .from('accounts')
        .select('id, account_number, branch_code, customer_id, customers(id, cif_number, full_name, phone)')
        .eq('id', accountId)
        .maybeSingle();

      if (accErr || !acc) {
        return NextResponse.json({ success: false, message: 'Loan account not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && acc.branch_code && acc.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch collection assignment is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }
      const cust = Array.isArray(acc.customers) ? acc.customers[0] : acc.customers;
      const agentName = auth.session.username;
      const agentEmpNo = auth.session.staffNumber || '202012';
      const smsRef = `PVN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

      if (cust?.phone) {
        dispatchBorrowerNotification({
          recipientPhone: cust.phone,
          eventType: NotificationEventType.REPAYMENT_RECEIVED,
          customerId: cust.cif_number,
          accountNumber: acc.account_number,
          variables: {
            var1: acc.account_number,
            var2: `Assigned Agent: ${agentName} (ID: ${agentEmpNo})`,
            var3: smsRef
          }
        }).catch(() => {});
      }

      const { data: assignment, error: upErr } = await supabase
        .from('collection_assignments')
        .upsert(
          {
            account_id: acc.id,
            customer_id: acc.customer_id,
            assigned_agent_id: auth.session.userId,
            assigned_agent_name: agentName,
            assigned_agent_emp_no: agentEmpNo,
            pre_visit_sms_sent: true,
            pre_visit_sms_sent_at: new Date().toISOString(),
            pre_visit_sms_ref: smsRef,
            status: 'IN_PROGRESS',
            updated_at: new Date().toISOString()
          },
          { onConflict: 'account_id,assigned_agent_emp_no' }
        )
        .select()
        .single();

      if (upErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(upErr, 'Failed to create collection assignment') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      return NextResponse.json({ success: true, assignment, preVisitSmsRef: smsRef }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'REVEAL_PHONE') {
      const { accountId } = body;
      const agentEmpNo = auth.session.staffNumber || '202012';
      const { data: assignment } = await supabase
        .from('collection_assignments')
        .select('*, accounts(branch_code), customers(phone, full_name)')
        .eq('account_id', accountId)
        .eq('assigned_agent_emp_no', agentEmpNo)
        .maybeSingle();

      const revealAcc = Array.isArray(assignment?.accounts) ? assignment.accounts[0] : assignment?.accounts;
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && revealAcc?.branch_code && revealAcc.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch phone reveal is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }

      const guard = evaluateFieldContactGuardrails({
        actionType: 'REVEAL_PHONE',
        preVisitSmsSent: Boolean(assignment?.pre_visit_sms_sent),
        istHour,
        callsTodayCount: Number(assignment?.calls_today_count || 0),
        visitsThisWeekCount: Number(assignment?.visits_this_week_count || 0),
        contactTargetType: 'BORROWER'
      });

      if (!guard.allowed) {
        return NextResponse.json({ success: false, message: guard.violations.join(' '), violations: guard.violations }, { status: 403, headers: NO_CACHE_HEADERS });
      }
      const cust = Array.isArray(assignment?.customers) ? assignment.customers[0] : assignment?.customers;
      return NextResponse.json({ success: true, phone: cust?.phone || null, borrowerName: cust?.full_name || null }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'REMIT_BRANCH_CASH') {
      if (!['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN'].includes(auth.session.role)) {
        return NextResponse.json({ success: false, message: 'Forbidden: Only Branch Manager or Authorizer can clear agent cash remittance.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }
      const { assignmentId } = body;
      if (!assignmentId) {
        return NextResponse.json({ success: false, message: 'assignmentId is required.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: existingAssign } = await supabase
        .from('collection_assignments')
        .select('id, accounts(branch_code)')
        .eq('id', assignmentId)
        .maybeSingle();
      if (!existingAssign) {
        return NextResponse.json({ success: false, message: 'Collection assignment not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      const assignAcc = Array.isArray(existingAssign.accounts) ? existingAssign.accounts[0] : existingAssign.accounts;
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && assignAcc?.branch_code && assignAcc.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch cash remittance is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }
      const { data: upd, error: remErr } = await supabase
        .from('collection_assignments')
        .update({
          unremitted_cash_inr: 0,
          oldest_unremitted_at: null,
          agent_collection_frozen: false,
          updated_at: new Date().toISOString()
        })
        .eq('id', assignmentId)
        .select()
        .single();
      if (remErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(remErr, 'Failed to clear cash remittance') }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      return NextResponse.json({ success: true, assignment: upd }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'LOG_INTERACTION') {
      const parsedInteraction = GuardrailLogInteractionSchema.safeParse({
        ...body,
        interactionType: String(body.interactionType || 'CALL').toUpperCase(),
        contactTargetType: String(body.contactTargetType || 'BORROWER').toUpperCase(),
        gpsLat: body.gpsLat != null ? Number(body.gpsLat) : null,
        gpsLng: body.gpsLng != null ? Number(body.gpsLng) : null,
        cashCollectedInr: body.cashCollectedInr != null ? Number(body.cashCollectedInr) : 0
      });
      if (!parsedInteraction.success) {
        return NextResponse.json({ success: false, message: parsedInteraction.error.issues[0]?.message || 'Invalid interaction payload.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const {
        accountId,
        interactionType,
        contactTargetType,
        gpsLat,
        gpsLng,
        borrowerOtpVerified,
        cashCollectedInr,
        disposition,
        notes
      } = parsedInteraction.data;

      const agentEmpNo = auth.session.staffNumber || '202012';
      const { data: assignment } = await supabase
        .from('collection_assignments')
        .select('*, accounts(id, account_number, branch_code, status, current_balance), customers(cif_number, full_name, phone)')
        .eq('account_id', accountId)
        .eq('assigned_agent_emp_no', agentEmpNo)
        .maybeSingle();

      if (!assignment) {
        return NextResponse.json(
          { success: false, message: 'Pre-Visit Notification Lock: No collection assignment found. Dispatch ASSIGN_AND_NOTIFY first.' },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
      const accCheck = Array.isArray(assignment.accounts) ? assignment.accounts[0] : assignment.accounts;
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && accCheck?.branch_code && accCheck.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch collection logging is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }

      const callsToday = assignment.calls_count_date === istToday ? Number(assignment.calls_today_count || 0) : 0;
      const visitsWeek = assignment.week_start_date === istWeekStart ? Number(assignment.visits_this_week_count || 0) : 0;
      const unremittedCash = Number(assignment.unremitted_cash_inr || 0);
      const unremittedHours = assignment.oldest_unremitted_at
        ? (Date.now() - new Date(assignment.oldest_unremitted_at).getTime()) / (1000 * 60 * 60)
        : 0;

      const guard = evaluateFieldContactGuardrails({
        actionType: String(interactionType || 'CALL').toUpperCase() as any,
        preVisitSmsSent: Boolean(assignment.pre_visit_sms_sent),
        istHour,
        callsTodayCount: callsToday,
        visitsThisWeekCount: visitsWeek,
        contactTargetType: String(contactTargetType).toUpperCase(),
        cashCollectedInr: Number(cashCollectedInr || 0),
        gpsLat: gpsLat != null ? Number(gpsLat) : null,
        gpsLng: gpsLng != null ? Number(gpsLng) : null,
        borrowerOtpVerified: Boolean(borrowerOtpVerified),
        unremittedCashInr: unremittedCash,
        unremittedHours,
        agentCollectionFrozen: Boolean(assignment.agent_collection_frozen)
      });

      if (!guard.allowed) {
        if (unremittedCash > 25000 || unremittedHours > 24) {
          await supabase
            .from('collection_assignments')
            .update({ agent_collection_frozen: true, updated_at: new Date().toISOString() })
            .eq('id', assignment.id);
        }
        return NextResponse.json({ success: false, message: guard.violations.join(' '), violations: guard.violations }, { status: 403, headers: NO_CACHE_HEADERS });
      }

      const iType = String(interactionType || 'CALL').toUpperCase();
      const cashAmt = iType === 'CASH_COLLECTION' ? Number(Number(cashCollectedInr).toFixed(2)) : 0;
      const receiptNo = cashAmt > 0 ? `F10-${crypto.randomUUID().slice(0, 8).toUpperCase()}` : null;
      const accObj = Array.isArray(assignment.accounts) ? assignment.accounts[0] : assignment.accounts;
      const custObj = Array.isArray(assignment.customers) ? assignment.customers[0] : assignment.customers;

      if (cashAmt > 0 && accObj) {
        if (accObj.status !== 'ACTIVE') {
          return NextResponse.json({ success: false, message: `Account is ${accObj.status} and cannot accept cash repayments.` }, { status: 409, headers: NO_CACHE_HEADERS });
        }
        const currentBal = Number(accObj.current_balance || 0);
        if (cashAmt > currentBal) {
          return NextResponse.json({ success: false, message: `Cash collection (₹${cashAmt}) exceeds outstanding loan balance (₹${currentBal}).` }, { status: 400, headers: NO_CACHE_HEADERS });
        }
        const newBal = Math.max(0, Number((currentBal - cashAmt).toFixed(2)));
        const { data: balUpd } = await supabase
          .from('accounts')
          .update({ current_balance: String(newBal) })
          .eq('id', accObj.id)
          .eq('current_balance', accObj.current_balance)
          .select('id')
          .maybeSingle();
        if (!balUpd) {
          return NextResponse.json({ success: false, message: 'Concurrent account balance update detected; retry cash collection.' }, { status: 409, headers: NO_CACHE_HEADERS });
        }
        const glRes = await postBalancedGlBatch(supabase, {
          sourceModule: 'FIELD_CASH_COLLECTION',
          sourceEntityId: accObj.id,
          narration: `Form 10-12 Field Cash Receipt ${receiptNo} (${accObj.account_number})`,
          postedByUserId: auth.session.userId,
          legs: [
            { glCode: '1001', entryType: 'DEBIT', amount: cashAmt, narration: `Field cash collected by ${agentEmpNo}` },
            { glCode: '1101', entryType: 'CREDIT', amount: cashAmt, narration: `Loan principal credit ${accObj.account_number}` }
          ]
        });
        if (!glRes.ok) {
          await supabase.from('accounts').update({ current_balance: accObj.current_balance }).eq('id', accObj.id);
          return NextResponse.json({ success: false, message: glRes.error || 'GL posting failed for field cash receipt' }, { status: 500, headers: NO_CACHE_HEADERS });
        }
        await supabase.from('transactions').insert({
          account_id: accObj.id,
          txn_ref_number: receiptNo,
          txn_type: 'CREDIT',
          mode: 'CASH',
          amount: String(cashAmt),
          balance_after: String(newBal),
          notes: `[PENDING VERIFICATION] Geo-fenced Form 10-12 cash receipt by ${agentEmpNo} (GPS ${gpsLat},${gpsLng})`
        });

        if (custObj?.phone) {
          const smsTemplates = buildBilingualForm1012CashReceipt({
            receiptNo: receiptNo!,
            borrowerName: custObj.full_name || 'Borrower',
            accountNumber: accObj.account_number,
            amountInr: cashAmt,
            agentName: assignment.assigned_agent_name,
            agentEmpNo
          });
          dispatchBorrowerNotification({
            recipientPhone: custObj.phone,
            eventType: NotificationEventType.CASH_RECEIPT_ISSUED,
            customerId: custObj.cif_number,
            accountNumber: accObj.account_number,
            variables: { var1: smsTemplates.en, var2: smsTemplates.kn }
          }).catch(() => {});
        }
      }

      const { data: logRow, error: logErr } = await supabase
        .from('field_visit_audit_logs')
        .insert({
          assignment_id: assignment.id,
          account_id: accountId,
          agent_user_id: auth.session.userId,
          agent_emp_no: agentEmpNo,
          interaction_type: iType,
          contact_target_type: String(contactTargetType).toUpperCase(),
          ist_hour: istHour,
          gps_lat: gpsLat != null ? Number(gpsLat) : null,
          gps_lng: gpsLng != null ? Number(gpsLng) : null,
          borrower_otp_verified: Boolean(borrowerOtpVerified),
          cash_collected_inr: cashAmt,
          form_10_12_receipt_no: receiptNo,
          sms_receipt_sent: cashAmt > 0,
          disposition: String(disposition),
          notes: notes ? String(notes).slice(0, 500) : null
        })
        .select()
        .single();

      if (logErr) {
        if (cashAmt > 0 && accObj) {
          await supabase.from('accounts').update({ current_balance: accObj.current_balance }).eq('id', accObj.id);
          if (receiptNo) await supabase.from('transactions').delete().eq('txn_ref_number', receiptNo);
        }
        return NextResponse.json({ success: false, message: sanitizeDbError(logErr, 'Failed to write immutable field audit log') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      const nextUnremitted = Number((unremittedCash + cashAmt).toFixed(2));
      await supabase
        .from('collection_assignments')
        .update({
          calls_today_count: iType === 'CALL' ? callsToday + 1 : callsToday,
          calls_count_date: istToday,
          visits_this_week_count: iType === 'PHYSICAL_VISIT' ? visitsWeek + 1 : visitsWeek,
          week_start_date: istWeekStart,
          unremitted_cash_inr: nextUnremitted,
          oldest_unremitted_at: nextUnremitted > 0 ? assignment.oldest_unremitted_at || new Date().toISOString() : null,
          agent_collection_frozen: nextUnremitted >= 25000,
          updated_at: new Date().toISOString()
        })
        .eq('id', assignment.id);

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: `FIELD_${iType}`,
        entityType: 'COLLECTION_ASSIGNMENT',
        entityId: assignment.id,
        details: `Logged ${iType} to ${contactTargetType} at IST ${istHour}:00${receiptNo ? ` (Receipt ${receiptNo})` : ''}`
      });

      return NextResponse.json({ success: true, log: logRow, receiptNo }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: false, message: 'Unsupported action' }, { status: 400, headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/collections/guardrails POST] Error:', err);
    return NextResponse.json({ success: false, message: sanitizeDbError(err, 'Collection guardrail error') }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
