import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { NO_CACHE_HEADERS, fetchAllRows, sanitizeDbError, writeServerAuditLog } from '../../../lib/api-utils';
import { ComplianceEvaluator, NBFC_READINESS_DASHBOARD_SQL } from '../../../lib/compliance-evaluator';
import { buildKarnatakaRegisterCsv, type ComplianceRuleCode, type ExecutionMode } from '@nbfc/shared';

const VALID_RULE_CODES = [
  'KA_INTEREST_CAP',
  'KA_2025_MICROLOAN_GUARD',
  'KA_STATUTORY_REGISTERS',
  'SEC_269SS_269T_CASH_LIMIT',
  'GL_NOF_OPEX_GUARD',
  'RBI_GOLD_TIERED_LTV',
  'RBI_GOLD_7DAY_RELEASE_SLA',
  'RBI_90DPD_NPA_CLASSIFIER',
  'RBI_DIGITAL_LENDING_2025',
  'RBI_4CIC_FORTNIGHTLY_PUSH',
  'RBI_CKYC_SYNC',
  'RBI_CIMS_REPORTING'
] as const;

const UpdateRuleModeSchema = z.object({
  ruleCode: z.enum(VALID_RULE_CODES),
  executionMode: z.enum(['ENFORCE', 'SHADOW', 'DISABLED'])
});

const StageExternalSchema = z.object({
  ruleCode: z.enum(['RBI_4CIC_FORTNIGHTLY_PUSH', 'RBI_CKYC_SYNC', 'RBI_CIMS_REPORTING']).default('RBI_4CIC_FORTNIGHTLY_PUSH')
});

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN', 'BRANCH_MANAGER', 'AUTHORIZER']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const exportType = searchParams.get('export');

    if (exportType === 'ML_FORM_4_12' || exportType === 'PAWN_FORM_E_F_G_H' || exportType === 'DISTRICT_QUARTERLY_STATEMENT') {
      if (exportType === 'PAWN_FORM_E_F_G_H') {
        const { data: pledges, error: pErr } = await fetchAllRows((rFrom, rTo) =>
          supabase.from('ka_pawn_form_e_register').select('*').order('date_of_pawn', { ascending: false }).order('id', { ascending: true }).range(rFrom, rTo)
        );
        if (pErr) return NextResponse.json({ success: false, message: sanitizeDbError(pErr, 'Failed to export Pawn register') }, { status: 500, headers: NO_CACHE_HEADERS });
        const rows = (pledges || []).map((p: any) => ({
          pawn_ticket_no: p.pawn_ticket_form_f_no,
          borrower_name: p.pawner_full_name,
          item_description: p.article_desc_en,
          caratage: p.caratage ?? 22,
          net_weight_grams: p.net_weight_grams,
          pledge_date: p.date_of_pawn,
          redemption_due_date: p.statutory_redemption_due_date,
          grace_days: p.grace_days ?? 15,
          status: p.status,
          auction_sale_price: ''
        }));
        const csv = buildKarnatakaRegisterCsv('PAWN_FORM_E_F_G_H', rows);
        return new NextResponse(csv, {
          status: 200,
          headers: { ...NO_CACHE_HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="KA_Pawnbroker_Form_EFGH.csv"' }
        });
      }
      const { data: accs, error: aErr } = await fetchAllRows((rFrom, rTo) =>
        supabase
          .from('accounts')
          .select('account_number, opening_date, current_balance, status, customers(cif_number, full_name), loan_details(principal_amount, interest_rate_percent)')
          .eq('account_type', 'LOAN')
          .not('account_number', 'like', 'TEST_%')
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(rFrom, rTo)
      );
      if (aErr) return NextResponse.json({ success: false, message: sanitizeDbError(aErr, 'Failed to export loan register') }, { status: 500, headers: NO_CACHE_HEADERS });
      const rows = (accs || []).map((a: any) => {
        const cust = Array.isArray(a.customers) ? a.customers[0] : a.customers;
        const loan = Array.isArray(a.loan_details) ? a.loan_details[0] : a.loan_details;
        return {
          account_number: a.account_number,
          cif_number: cust?.cif_number || '',
          borrower_name: cust?.full_name || '',
          opening_date: a.opening_date,
          principal_amount: loan?.principal_amount || a.current_balance || 0,
          roi_percent: loan?.interest_rate_percent || 0,
          current_balance: a.current_balance || 0,
          status: a.status
        };
      });
      const csv = buildKarnatakaRegisterCsv(exportType, rows);
      return new NextResponse(csv, {
        status: 200,
        headers: { ...NO_CACHE_HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${exportType}.csv"` }
      });
    }

    const [
      { data: rules, error: rErr },
      { data: rateCaps, error: rcErr },
      shadowLogsRes,
      { data: stagingOutbox, error: soErr }
    ] = await Promise.all([
      supabase.from('compliance_rule_registry').select('*').order('regime', { ascending: true }),
      supabase.from('regulatory_rate_caps').select('*').order('regime', { ascending: true }),
      fetchAllRows((rFrom, rTo) =>
        supabase.from('shadow_compliance_logs').select('rule_code, passed, evaluated_at').order('evaluated_at', { ascending: false }).order('id', { ascending: true }).range(rFrom, rTo)
      ),
      supabase.from('regulatory_staging_outbox').select('*').order('created_at', { ascending: false }).limit(25)
    ]);

    if (rErr || rcErr || shadowLogsRes.error || soErr) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(rErr || rcErr || shadowLogsRes.error || soErr, 'Failed to load compliance registry') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    const shadowLogs = shadowLogsRes.data;

    const readinessMap = new Map<string, { ruleCode: string; total: number; passed: number; failed: number }>();
    for (const s of shadowLogs || []) {
      const cur = readinessMap.get(s.rule_code) || { ruleCode: s.rule_code, total: 0, passed: 0, failed: 0 };
      cur.total += 1;
      if (s.passed) cur.passed += 1;
      else cur.failed += 1;
      readinessMap.set(s.rule_code, cur);
    }

    return NextResponse.json({
      success: true,
      viewerRole: auth.session.role,
      rules: rules || [],
      rateCaps: rateCaps || [],
      readinessSummary: Array.from(readinessMap.values()).map((r) => ({
        ...r,
        passRatePct: r.total > 0 ? Math.round((r.passed / r.total) * 10000) / 100 : 100
      })),
      readinessSql: NBFC_READINESS_DASHBOARD_SQL,
      stagingOutbox: stagingOutbox || []
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/compliance GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load compliance registry' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const action = String(body?.action || '');

    if (action === 'UPDATE_RULE_MODE') {
      const parsed = UpdateRuleModeSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid ruleCode or executionMode' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { ruleCode, executionMode } = parsed.data;
      const { data: updatedRule, error } = await supabase
        .from('compliance_rule_registry')
        .update({ execution_mode: executionMode, updated_by: auth.session.staffNumber || auth.session.username, updated_at: new Date().toISOString() })
        .eq('rule_code', ruleCode)
        .select('rule_code')
        .maybeSingle();
      if (error) return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to update rule mode') }, { status: 500, headers: NO_CACHE_HEADERS });
      if (!updatedRule) return NextResponse.json({ success: false, message: `Compliance rule ${ruleCode} not found` }, { status: 404, headers: NO_CACHE_HEADERS });

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'COMPLIANCE_RULE_MODE_UPDATED',
        entityType: 'COMPLIANCE_RULE',
        entityId: ruleCode,
        payloadAfter: { ruleCode, executionMode },
        details: `Compliance rule ${ruleCode} switched to ${executionMode}`
      });
      return NextResponse.json({ success: true, message: `Rule ${ruleCode} updated to ${executionMode}.` }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'RUN_NIGHTLY_NPA_SHADOW') {
      const { data: liveLoans, error: lErr } = await fetchAllRows((rFrom, rTo) =>
        supabase
          .from('accounts')
          .select('id, account_number, current_balance, opening_date, loan_details(days_past_due)')
          .eq('account_type', 'LOAN')
          .eq('status', 'ACTIVE')
          .not('account_number', 'like', 'TEST_%')
          .order('id', { ascending: true })
          .range(rFrom, rTo)
      );
      if (lErr) return NextResponse.json({ success: false, message: sanitizeDbError(lErr, 'Failed to read active loans') }, { status: 500, headers: NO_CACHE_HEADERS });

      const loanIds = (liveLoans || []).map((l: any) => l.id);
      const earliestOverdueByAcc = new Map<string, string>();
      if (loanIds.length > 0) {
        const todayIso = new Date().toISOString().slice(0, 10);
        const BATCH_SIZE = 200;
        for (let i = 0; i < loanIds.length; i += BATCH_SIZE) {
          const chunk = loanIds.slice(i, i + BATCH_SIZE);
          const { data: overdueRows, error: overdueErr } = await supabase
            .from('loan_repayment_schedule')
            .select('loan_account_id, due_date')
            .in('loan_account_id', chunk)
            .in('status', ['PENDING', 'PARTIAL', 'OVERDUE'])
            .lt('due_date', todayIso)
            .order('due_date', { ascending: true });
          if (overdueErr) {
            return NextResponse.json({ success: false, message: sanitizeDbError(overdueErr, 'Failed to read loan repayment schedule') }, { status: 500, headers: NO_CACHE_HEADERS });
          }
          for (const row of overdueRows || []) {
            if (!earliestOverdueByAcc.has(row.loan_account_id)) {
              earliestOverdueByAcc.set(row.loan_account_id, row.due_date);
            }
          }
        }
      }

      let evaluated = 0;
      const nowMs = Date.now();
      for (const loan of liveLoans || []) {
        const ld = Array.isArray(loan.loan_details) ? loan.loan_details[0] : loan.loan_details;
        const earliestDue = earliestOverdueByAcc.get(loan.id);
        const dpd = earliestDue
          ? Math.max(0, Math.floor((nowMs - new Date(`${String(earliestDue).slice(0, 10)}T00:00:00Z`).getTime()) / 86400000))
          : Math.max(0, Number(ld?.days_past_due || 0));
        await ComplianceEvaluator.evaluate(supabase, 'RBI_90DPD_NPA_CLASSIFIER', {
          entityType: 'LOAN_ACCOUNT',
          entityId: loan.account_number,
          dpd,
          outstandingPrincipal: Number(loan.current_balance || 0)
        });
        evaluated++;
      }
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'NIGHTLY_NPA_SHADOW_RUN',
        entityType: 'COMPLIANCE_ENGINE',
        entityId: 'RBI_90DPD_NPA_CLASSIFIER',
        payloadAfter: { evaluated },
        details: `Shadow 90-DPD NPA classifier evaluated ${evaluated} live loan(s)`
      });
      return NextResponse.json({ success: true, evaluated, message: `Shadow 90-DPD NPA classifier evaluated ${evaluated} live loan(s).` }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'STAGE_EXTERNAL_RETURNS') {
      const parsed = StageExternalSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid external return ruleCode' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { ruleCode } = parsed.data;
      const { data: accs, error: aErr } = await fetchAllRows((rFrom, rTo) =>
        supabase.from('accounts').select('account_number, status, current_balance').not('account_number', 'like', 'TEST_%').order('id', { ascending: true }).range(rFrom, rTo)
      );
      if (aErr) return NextResponse.json({ success: false, message: sanitizeDbError(aErr, 'Failed to read accounts for staging') }, { status: 500, headers: NO_CACHE_HEADERS });
      const res = await ComplianceEvaluator.evaluate(supabase, ruleCode, {
        entityType: 'REGULATORY_BATCH',
        entityId: ruleCode,
        stagingRecords: accs || []
      });
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'EXTERNAL_RETURN_STAGED',
        entityType: 'COMPLIANCE_ENGINE',
        entityId: ruleCode,
        payloadAfter: { ruleCode, recordCount: (accs || []).length },
        details: `Staged external regulatory return ${ruleCode} (${(accs || []).length} records)`
      });
      return NextResponse.json({ success: true, result: res, message: res.message }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: false, message: 'Unsupported compliance action' }, { status: 400, headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/compliance POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Compliance action failed' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
