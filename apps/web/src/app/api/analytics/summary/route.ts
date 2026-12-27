import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { fetchAllRows, NO_CACHE_HEADERS } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SYSTEM_ADMIN', 'BRANCH_MANAGER', 'AUTHORIZER']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();

    const isScopedBranch = auth.session.role !== 'SYSTEM_ADMIN' && Boolean(auth.session.branchCode);
    const [accRes, txnRes, custRes] = await Promise.all([
      fetchAllRows((rFrom, rTo) => {
        let q = supabase.from('accounts').select(`
          id, account_number, account_type, branch_code, current_balance, status, created_at,
          customers ( id, cif_number, full_name, gender ),
          loan_details ( principal_amount, interest_rate_percent, tenure_months, emi_amount )
        `).order('created_at', { ascending: false }).order('id', { ascending: false }).range(rFrom, rTo);
        if (isScopedBranch) q = q.eq('branch_code', auth.session.branchCode);
        return q;
      }),
      fetchAllRows((rFrom, rTo) =>
        supabase.from('transactions').select('id, account_id, txn_ref_number, amount, txn_type, mode, balance_after, notes, created_at').order('created_at', { ascending: false }).order('id', { ascending: false }).range(rFrom, rTo)
      ),
      fetchAllRows((rFrom, rTo) => {
        let q = supabase.from('customers').select('id, cif_number, full_name, gender, branch_code').order('id', { ascending: true }).range(rFrom, rTo);
        if (isScopedBranch) q = q.eq('branch_code', auth.session.branchCode);
        return q;
      })
    ]);
    const { data: accounts, error: accErr } = accRes;
    const { data: txns, error: txnErr } = txnRes;
    const { data: customers, error: custErr } = custRes;

    if (accErr || txnErr || custErr) {
      console.error('[API /api/analytics/summary] Supabase query error:', accErr || txnErr || custErr);
      return NextResponse.json({ success: false, message: 'Analytics query failed' }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const allAccounts = (accounts || []).filter((a: any) => !String(a.account_number || '').startsWith('TEST_') && (!a.account_type || a.account_type === 'LOAN'));
    const loanAccountIds = new Set(allAccounts.map((a: any) => a.id));
    const activeAccounts = allAccounts.filter((a) => a.status === 'ACTIVE');
    const allTxns = (txns || []).filter((t: any) => loanAccountIds.has(t.account_id) && !String(t.notes || '').includes('TEST_') && !String(t.txn_ref_number || '').startsWith('TEST_'));
    const realCustomers = (customers || []).filter((c: any) => !String(c.cif_number || '').startsWith('TEST_') && !String(c.full_name || '').startsWith('TEST_'));

    // 1. Gross AUM (Active Loans Current Balance)
    const grossAum = activeAccounts.reduce((sum, a) => sum + Number(a.current_balance || 0), 0);

    // 2. Active Borrowers
    const activeBorrowersCount = activeAccounts.length;

    // 3. Women Borrower Ratio
    const femaleCustCount = realCustomers.filter((c) => (c.gender || '').toUpperCase() === 'FEMALE').length;
    const totalCustCount = realCustomers.length;
    const womenRatio = totalCustCount > 0 ? Math.round((femaleCustCount / totalCustCount) * 100) : 0;

    // 4. Collections and Turnover
    const totalRepayments = allTxns
      .filter((t) => t.txn_type === 'CREDIT')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const totalDisbursed = allTxns
      .filter((t) => t.txn_type === 'DEBIT')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const monthlyExpectedEmi = activeAccounts.reduce((sum, a) => {
      const loan = Array.isArray(a.loan_details) ? a.loan_details[0] : a.loan_details;
      return sum + Number(loan?.emi_amount || 0);
    }, 0);

    const collectionEfficiency = monthlyExpectedEmi > 0
      ? Math.min(100, Math.round(((totalRepayments / Math.max(totalRepayments, monthlyExpectedEmi)) * 100) * 10) / 10)
      : 0;

    // 5. Asset Quality & Overdue Buckets (PAR / SMA Framework from loan_repayment_schedule)
    const activeIds = activeAccounts.map((a) => a.id);
    const earliestOverdue = new Map<string, string>();
    if (activeIds.length > 0) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const CHUNK = 200;
      for (let i = 0; i < activeIds.length; i += CHUNK) {
        const chunk = activeIds.slice(i, i + CHUNK);
        const { data: overdueRows, error: overdueErr } = await supabase
          .from('loan_repayment_schedule')
          .select('loan_account_id, due_date')
          .in('loan_account_id', chunk)
          .in('status', ['PENDING', 'PARTIAL', 'OVERDUE'])
          .lt('due_date', todayIso)
          .order('due_date', { ascending: true });
        if (overdueErr) {
          console.error('[API /api/analytics/summary] Schedule query error:', overdueErr);
          return NextResponse.json({ success: false, message: 'Analytics schedule query failed' }, { status: 500, headers: NO_CACHE_HEADERS });
        }
        for (const r of overdueRows || []) {
          if (!earliestOverdue.has(r.loan_account_id)) earliestOverdue.set(r.loan_account_id, r.due_date);
        }
      }
    }

    const nowMs = Date.now();
    const bucketAgg = {
      std: { count: 0, exp: 0 },
      sma0: { count: 0, exp: 0 },
      sma1: { count: 0, exp: 0 },
      sma2: { count: 0, exp: 0 },
      npa: { count: 0, exp: 0 }
    };
    for (const a of activeAccounts) {
      const bal = Number(a.current_balance || 0);
      const due = earliestOverdue.get(a.id);
      const dpd = due ? Math.max(0, Math.floor((nowMs - new Date(`${String(due).slice(0, 10)}T00:00:00Z`).getTime()) / 86400000)) : 0;
      if (dpd <= 0) { bucketAgg.std.count++; bucketAgg.std.exp += bal; }
      else if (dpd <= 30) { bucketAgg.sma0.count++; bucketAgg.sma0.exp += bal; }
      else if (dpd <= 60) { bucketAgg.sma1.count++; bucketAgg.sma1.exp += bal; }
      else if (dpd <= 90) { bucketAgg.sma2.count++; bucketAgg.sma2.exp += bal; }
      else { bucketAgg.npa.count++; bucketAgg.npa.exp += bal; }
    }

    const pct = (val: number) => (grossAum > 0 ? `${((val / grossAum) * 100).toFixed(1)}%` : '0.0%');
    const grossNpaExposure = bucketAgg.npa.exp;
    const grossNpaRatio = grossAum > 0 ? ((grossNpaExposure / grossAum) * 100).toFixed(2) : '0.00';

    const buckets = [
      { category: 'Standard (Current)', dpdWindow: '0 Days', accountCount: bucketAgg.std.count, exposure: bucketAgg.std.exp, share: pct(bucketAgg.std.exp), provisionRate: '0.25%' },
      { category: 'SMA-0 (Early Stress)', dpdWindow: '1-30 Days', accountCount: bucketAgg.sma0.count, exposure: bucketAgg.sma0.exp, share: pct(bucketAgg.sma0.exp), provisionRate: '0.25%' },
      { category: 'SMA-1 (Medium Stress)', dpdWindow: '31-60 Days', accountCount: bucketAgg.sma1.count, exposure: bucketAgg.sma1.exp, share: pct(bucketAgg.sma1.exp), provisionRate: '5.00%' },
      { category: 'SMA-2 (High Stress)', dpdWindow: '61-90 Days', accountCount: bucketAgg.sma2.count, exposure: bucketAgg.sma2.exp, share: pct(bucketAgg.sma2.exp), provisionRate: '10.00%' },
      { category: 'Gross NPA (Sub-Standard)', dpdWindow: '> 90 Days', accountCount: bucketAgg.npa.count, exposure: bucketAgg.npa.exp, share: pct(bucketAgg.npa.exp), provisionRate: '15.00%' }
    ];

    return NextResponse.json({
      success: true,
      summary: {
        grossAum,
        grossAumFormatted: `₹ ${(grossAum / 100000).toFixed(2)} L`,
        activeBorrowers: activeBorrowersCount,
        womenBorrowersPercent: womenRatio,
        collectionRatio: `${collectionEfficiency}%`,
        grossNpaRatio: `${grossNpaRatio}%`,
        quarterlyTurnover: `₹ ${(totalRepayments / 100000).toFixed(2)} L`,
        totalRepayments,
        totalDisbursed,
        estimatedNetProfit: `₹ ${((totalRepayments * 0.45) / 100000).toFixed(2)} L`
      },
      buckets
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/analytics/summary GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Server error' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
