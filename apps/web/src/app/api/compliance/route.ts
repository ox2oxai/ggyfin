import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { NO_CACHE_HEADERS, writeServerAuditLog } from '../../../lib/api-utils';
import { ComplianceEvaluator, NBFC_READINESS_DASHBOARD_SQL } from '../../../lib/compliance-evaluator';
import { buildKarnatakaRegisterCsv, type ComplianceRuleCode, type ExecutionMode } from '@nbfc/shared';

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
        const { data: pledges } = await supabase.from('ka_pawn_form_e_register').select('*').order('pledge_date', { ascending: false }).limit(500);
        const rows = (pledges || []).map((p: any) => ({
          pawn_ticket_no: p.pawn_ticket_form_f_no,
          borrower_name: p.pawner_full_name,
          item_description: p.article_desc_en,
          caratage: 22,
          net_weight_grams: p.net_weight_grams,
          pledge_date: p.date_of_pawn,
          redemption_due_date: p.statutory_redemption_due_date,
          grace_days: 15,
          status: p.status,
          auction_sale_price: ''
        }));
        const csv = buildKarnatakaRegisterCsv('PAWN_FORM_E_F_G_H', rows);
        return new NextResponse(csv, {
          status: 200,
          headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="KA_Pawnbroker_Form_EFGH.csv"' }
        });
      }
      const { data: accs } = await supabase.from('accounts').select('account_number, opening_date, current_balance, status, customers(cif_number, full_name), loan_details(principal_amount, interest_rate_percent)').order('created_at', { ascending: false }).limit(500);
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
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${exportType}.csv"` }
      });
    }

    const [{ data: rules }, { data: rateCaps }, { data: shadowLogs }, { data: stagingOutbox }] = await Promise.all([
      supabase.from('compliance_rule_registry').select('*').order('regime', { ascending: true }),
      supabase.from('regulatory_rate_caps').select('*').order('regime', { ascending: true }),
      supabase.from('shadow_compliance_logs').select('rule_code, passed, evaluated_at').order('evaluated_at', { ascending: false }).limit(500),
      supabase.from('regulatory_staging_outbox').select('*').order('created_at', { ascending: false }).limit(25)
    ]);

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
    const body = await request.json();
    const action = String(body.action || '');

    if (action === 'UPDATE_RULE_MODE') {
      const ruleCode = String(body.ruleCode || '') as ComplianceRuleCode;
      const executionMode = String(body.executionMode || '') as ExecutionMode;
      if (!ruleCode || !['ENFORCE', 'SHADOW', 'DISABLED'].includes(executionMode)) {
        return NextResponse.json({ success: false, message: 'Invalid ruleCode or executionMode' }, { status: 400 });
      }
      const { error } = await supabase
        .from('compliance_rule_registry')
        .update({ execution_mode: executionMode, updated_by: auth.session.staffNumber || auth.session.username, updated_at: new Date().toISOString() })
        .eq('rule_code', ruleCode);
      if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'COMPLIANCE_RULE_MODE_UPDATED',
        entityType: 'COMPLIANCE_RULE',
        entityId: ruleCode,
        payloadAfter: { ruleCode, executionMode },
        details: `Compliance rule ${ruleCode} switched to ${executionMode}`
      });
      return NextResponse.json({ success: true, message: `Rule ${ruleCode} updated to ${executionMode}.` });
    }

    if (action === 'RUN_NIGHTLY_NPA_SHADOW') {
      const { data: liveLoans } = await supabase
        .from('accounts')
        .select('id, account_number, current_balance, opening_date')
        .eq('account_type', 'LOAN')
        .eq('status', 'ACTIVE')
        .limit(200);
      let evaluated = 0;
      for (const loan of liveLoans || []) {
        const ageDays = Math.max(0, Math.floor((Date.now() - new Date(loan.opening_date).getTime()) / 86400000));
        const dpd = Math.max(0, ageDays - 30);
        await ComplianceEvaluator.evaluate(supabase, 'RBI_90DPD_NPA_CLASSIFIER', {
          entityType: 'LOAN_ACCOUNT',
          entityId: loan.account_number,
          dpd,
          outstandingPrincipal: Number(loan.current_balance || 0)
        });
        evaluated++;
      }
      return NextResponse.json({ success: true, evaluated, message: `Shadow 90-DPD NPA classifier evaluated ${evaluated} live loan(s).` });
    }

    if (action === 'STAGE_EXTERNAL_RETURNS') {
      const ruleCode = (body.ruleCode || 'RBI_4CIC_FORTNIGHTLY_PUSH') as 'RBI_4CIC_FORTNIGHTLY_PUSH' | 'RBI_CKYC_SYNC' | 'RBI_CIMS_REPORTING';
      const { data: accs } = await supabase.from('accounts').select('account_number, status, current_balance').limit(50);
      const res = await ComplianceEvaluator.evaluate(supabase, ruleCode, {
        entityType: 'REGULATORY_BATCH',
        entityId: ruleCode,
        stagingRecords: accs || []
      });
      return NextResponse.json({ success: true, result: res, message: res.message });
    }

    return NextResponse.json({ success: false, message: 'Unsupported compliance action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/compliance POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Compliance action failed' }, { status: 500 });
  }
}
