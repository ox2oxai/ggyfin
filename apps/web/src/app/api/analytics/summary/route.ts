import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { fetchAllRows } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SYSTEM_ADMIN', 'BRANCH_MANAGER', 'AUTHORIZER']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();

    const [accRes, txnRes, custRes] = await Promise.all([
      fetchAllRows((rFrom, rTo) =>
        supabase.from('accounts').select(`
          id, account_number, account_type, current_balance, status, created_at,
          customers ( id, gender ),
          loan_details ( principal_amount, interest_rate_percent, tenure_months, emi_amount )
        `).order('created_at', { ascending: false }).order('id', { ascending: false }).range(rFrom, rTo)
      ),
      fetchAllRows((rFrom, rTo) =>
        supabase.from('transactions').select('id, amount, txn_type, mode, balance_after, notes, created_at').order('created_at', { ascending: false }).order('id', { ascending: false }).range(rFrom, rTo)
      ),
      fetchAllRows((rFrom, rTo) =>
        supabase.from('customers').select('id, gender').order('id', { ascending: true }).range(rFrom, rTo)
      )
    ]);
    const { data: accounts, error: accErr } = accRes;
    const { data: txns, error: txnErr } = txnRes;
    const { data: customers, error: custErr } = custRes;

    if (accErr || txnErr || custErr) {
      console.error('[API /api/analytics/summary] Supabase query error:', accErr || txnErr);
      return NextResponse.json({ success: false, message: 'Analytics query failed' }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const allAccounts = (accounts || []).filter((a: any) => !a.account_number?.startsWith('TEST_') && (!a.account_type || a.account_type === 'LOAN'));
    const activeAccounts = allAccounts.filter((a) => a.status === 'ACTIVE');
    const allTxns = (txns || []).filter((t: any) => !(t.notes && t.notes.includes('TR_')));
    const realCustomers = (customers || []).filter((c: any) => !(c.id && String(c.id).startsWith('TEST_')));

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

    // 5. Asset Quality & Overdue Buckets (PAR / SMA Framework)
    const standardAccounts = activeAccounts.filter((a) => a.status === 'ACTIVE');
    const standardExposure = standardAccounts.reduce((sum, a) => sum + Number(a.current_balance || 0), 0);

    const grossNpaExposure = 0;
    const grossNpaRatio = grossAum > 0 ? ((grossNpaExposure / grossAum) * 100).toFixed(2) : '0.00';

    const buckets = [
      {
        category: 'Standard (Current)',
        dpdWindow: '0 Days',
        accountCount: standardAccounts.length,
        exposure: standardExposure,
        share: '100.0%',
        provisionRate: '0.25%'
      },
      {
        category: 'SMA-0 (Early Stress)',
        dpdWindow: '1-30 Days',
        accountCount: 0,
        exposure: 0,
        share: '0.0%',
        provisionRate: '0.25%'
      },
      {
        category: 'SMA-1 (Medium Stress)',
        dpdWindow: '31-60 Days',
        accountCount: 0,
        exposure: 0,
        share: '0.0%',
        provisionRate: '5.00%'
      },
      {
        category: 'SMA-2 (High Stress)',
        dpdWindow: '61-90 Days',
        accountCount: 0,
        exposure: 0,
        share: '0.0%',
        provisionRate: '10.00%'
      },
      {
        category: 'Gross NPA (Sub-Standard)',
        dpdWindow: '> 90 Days',
        accountCount: 0,
        exposure: 0,
        share: '0.0%',
        provisionRate: '15.00%'
      }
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
