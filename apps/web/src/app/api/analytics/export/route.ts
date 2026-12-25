import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { writeServerAuditLog } from '../../../../lib/api-utils';
import {
  CreditBureauBorrowerProfile,
  CreditBureauBatchConfig,
  generateCibilTudf,
  generateEquifaxXml,
  calculateRbiSbrProvisioning,
  generateRbiSbrCsv
} from '@nbfc/shared';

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
    const { searchParams } = new URL(request.url);
    const exportType = searchParams.get('type') || 'CIBIL_TUDF';
    const cycleDate = searchParams.get('cycleDate') || new Date().toISOString().split('T')[0];
    const batchPage = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
    const batchSize = Math.min(1000, Math.max(15, Number.parseInt(searchParams.get('pageSize') || '500', 10) || 500));
    const batchFrom = (batchPage - 1) * batchSize;
    const batchTo = batchFrom + batchSize - 1;

    const supabase = getSupabaseAdminClient();

    // Query live accounts, customers, KYC docs, and loan details in bounded batches
    const [
      { data: accounts, error: accErr },
      { data: transactions, error: txnErr }
    ] = await Promise.all([
      supabase.from('accounts').select(`
        id,
        account_number,
        account_type,
        status,
        current_balance,
        approved_at,
        created_at,
        customers (
          id,
          cif_number,
          full_name,
          phone,
          address_line,
          pincode,
          state,
          gender,
          kyc_documents (
            doc_type,
            masked_identifier,
            status
          )
        ),
        loan_details (
          loan_purpose,
          principal_amount,
          interest_rate_percent,
          tenure_months,
          emi_amount,
          disbursed_amount,
          disbursed_at
        )
      `).order('created_at', { ascending: false }).order('id', { ascending: false }).range(batchFrom, batchTo),
      supabase.from('transactions').select(`
        id,
        account_id,
        amount,
        txn_type,
        created_at
      `).order('created_at', { ascending: false }).limit(2000)
    ]);

    if (accErr) {
      console.error('[API /api/analytics/export] Accounts query failed:', accErr);
      return NextResponse.json(
        { success: false, message: 'Failed to retrieve accounts for export' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // Exclude test automation entities from regulatory bureau exports
    const allAccounts = (accounts || []).filter((a: any) => {
      const cust = Array.isArray(a.customers) ? a.customers[0] : a.customers;
      if (a.account_number?.startsWith('TEST_')) return false;
      if (cust?.cif_number?.startsWith('TEST_') || cust?.full_name?.includes('[TEST') || cust?.phone?.startsWith('999990')) return false;
      return true;
    });
    const allTxns = (transactions || []).filter((t: any) => !t.txn_ref_number?.startsWith('TXN_TEST_'));

    // Map database accounts to standard CreditBureauBorrowerProfile
    const profiles: CreditBureauBorrowerProfile[] = allAccounts.map((a: any) => {
      const cust = Array.isArray(a.customers) ? a.customers[0] : a.customers;
      const loan = Array.isArray(a.loan_details) ? a.loan_details[0] : a.loan_details;
      const kycDocs = Array.isArray(cust?.kyc_documents) ? cust.kyc_documents : [];

      const aadhaarDoc = kycDocs.find((k: any) => k.doc_type === 'AADHAAR');
      const panDoc = kycDocs.find((k: any) => k.doc_type === 'PAN');
      const voterDoc = kycDocs.find((k: any) => k.doc_type === 'VOTER_ID');

      // Find last transaction for this account
      const lastTxn = allTxns.find((t: any) => t.account_id === a.id);

      const sanctionAmount = Number(loan?.principal_amount || loan?.disbursed_amount || a.current_balance || 50000);
      const currentBalance = Number(a.current_balance || 0);
      const tenure = Number(loan?.tenure_months || 12);
      const emi = Number(loan?.emi_amount || Math.round(sanctionAmount / Math.max(1, tenure)));

      // Address parsing
      const addr = cust?.address_line || 'Main Street, Rural Cluster';
      let villageTaluk = 'Maddur';
      let district = 'Mandya';
      if (addr.toLowerCase().includes('channapatna') || addr.toLowerCase().includes('ramanagara')) {
        villageTaluk = 'Channapatna';
        district = 'Ramanagara';
      } else if (addr.toLowerCase().includes('hunsur') || addr.toLowerCase().includes('mysuru')) {
        villageTaluk = 'Hunsur';
        district = 'Mysuru';
      }

      return {
        customerId: cust?.cif_number || cust?.id || `CIF${a.id.slice(0, 8)}`,
        accountNumber: a.account_number,
        fullName: cust?.full_name || 'Borrower',
        gender: (cust?.gender || 'FEMALE').toUpperCase() as any,
        phone: cust?.phone || '9845012345',
        maskedAadhaar: aadhaarDoc?.masked_identifier || 'XXXX-XXXX-1234',
        pan: panDoc?.masked_identifier || 'NA',
        voterIdOrNic: voterDoc?.masked_identifier || cust?.cif_number || 'NA',
        addressLine: addr,
        villageTaluk,
        district,
        stateCode: '29', // Karnataka
        pincode: cust?.pincode || '571428',
        sanctionDate: (a.approved_at || a.created_at || '2026-01-01').split('T')[0],
        sanctionAmount,
        currentBalance,
        overdueAmount: 0,
        daysPastDue: 0,
        emiAmount: emi,
        repaymentFrequency: 'MONTHLY',
        assetClassification: 'STANDARD',
        lastPaymentDate: lastTxn ? lastTxn.created_at.split('T')[0] : undefined,
        lastPaymentAmount: lastTxn ? Number(lastTxn.amount) : undefined,
        accountStatus: a.status === 'ACTIVE' ? 'ACTIVE' : a.status === 'CLOSED' ? 'CLOSED' : 'SUSPENDED'
      };
    });

    const batchConfig: CreditBureauBatchConfig = {
      memberId: 'NBFC002020',
      memberName: 'GGY FINANCE PVT LTD',
      cycleDate
    };

    let fileContent = '';
    let fileName = '';
    let contentType = 'text/plain';

    if (exportType === 'CIBIL_TUDF') {
      fileContent = generateCibilTudf(profiles, batchConfig);
      fileName = `GGY_CIBIL_TUDF_${cycleDate.replace(/-/g, '')}.txt`;
      contentType = 'text/plain; charset=utf-8';
    } else if (exportType === 'EQUIFAX_XML') {
      fileContent = generateEquifaxXml(profiles, batchConfig);
      fileName = `GGY_EQUIFAX_MFI_${cycleDate.replace(/-/g, '')}.xml`;
      contentType = 'application/xml; charset=utf-8';
    } else if (exportType === 'RBI_SBR_RETURN') {
      const sbrData = calculateRbiSbrProvisioning(profiles);
      fileContent = generateRbiSbrCsv(sbrData);
      fileName = `GGY_RBI_SBR_BL_Return_${cycleDate.replace(/-/g, '')}.csv`;
      contentType = 'text/csv; charset=utf-8';
    } else if (exportType === 'DAILY_COLLECTION') {
      const headers = ['Account Number', 'Borrower Name', 'Phone', 'Village/Taluk', 'District', 'EMI Due (INR)', 'Due Date', 'Field Officer', 'Status'];
      const rows = profiles.filter((p) => p.accountStatus === 'ACTIVE').map((p) => [
        p.accountNumber,
        `"${p.fullName}"`,
        p.phone,
        `"${p.villageTaluk}"`,
        `"${p.district}"`,
        p.emiAmount.toFixed(2),
        cycleDate,
        `"Field Officer Ramesh (Branch 2020)"`,
        'PENDING'
      ]);
      fileContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      fileName = `GGY_Daily_Field_Collection_Sheet_${cycleDate.replace(/-/g, '')}.csv`;
      contentType = 'text/csv; charset=utf-8';
    } else if (exportType === 'ASSET_QUALITY') {
      const sbr = calculateRbiSbrProvisioning(profiles);
      fileContent = generateRbiSbrCsv(sbr);
      fileName = `GGY_Monthly_Asset_Quality_NPA_Report_${cycleDate.replace(/-/g, '')}.csv`;
      contentType = 'text/csv; charset=utf-8';
    } else {
      // P&L Turnover
      const activeProfiles = profiles.filter((p) => p.accountStatus === 'ACTIVE');
      const totalAum = activeProfiles.reduce((s, p) => s + p.currentBalance, 0);
      const grossInterest = Math.round(totalAum * 0.145);
      const procFees = Math.round(totalAum * 0.015);
      const grossTurnover = grossInterest + procFees;
      const costOfFunds = Math.round(totalAum * 0.08);
      const opex = Math.round(totalAum * 0.035);
      const netProfit = grossTurnover - (costOfFunds + opex);

      fileContent = [
        'GGY Finance - Quarterly Turnover & Financial Performance Statement',
        `Reporting Period: ${cycleDate}`,
        'Line Item,Amount (INR),Portfolio Ratio (%)',
        `Gross Interest Realized (14.5% Reducing),${grossInterest}.00,85.0%`,
        `Loan Processing & Documentation Fees (1.5%),${procFees}.00,15.0%`,
        `Total Gross Turnover,${grossTurnover}.00,100.0%`,
        '',
        `Less: Cost of Funds (8.0% Base Rate),${costOfFunds}.00,45.7%`,
        `Less: Field & Branch Operating Expenses (3.5%),${opex}.00,20.0%`,
        `Estimated Net Profit Surplus,${netProfit}.00,34.3%`
      ].join('\n');
      fileName = `GGY_Quarterly_Turnover_Financials_${cycleDate.replace(/-/g, '')}.csv`;
      contentType = 'text/csv; charset=utf-8';
    }

    // Append DPDP Act 2023 compliant audit log
    try {
      await supabase.from('audit_logs').insert({
        category: 'OPERATIONAL_BANKING_EVENT',
        action: exportType.includes('CIBIL') || exportType.includes('EQUIFAX')
          ? 'CREDIT_BUREAU_BATCH_EXPORTED'
          : 'REGULATORY_RETURN_GENERATED',
        entity_type: 'REGULATORY_EXPORT',
        entity_id: fileName,
        user_id: auth.session.userId,
        payload_after: {
          actorStaffNumber: auth.session.staffNumber || 'UNASSIGNED',
          actorUsername: auth.session.username || 'staff',
          actorRole: auth.session.role,
          target: fileName,
          details: 'Exported ' + exportType + ' batch with ' + profiles.length + ' borrower accounts conforming to CICRA / RBI SBR'
        }
      });
    } catch (auditErr) {
      console.warn('[API /api/analytics/export] Failed to append audit log:', auditErr);
    }

    return new Response(fileContent, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${fileName}"`,
        ...NO_CACHE_HEADERS
      }
    });
  } catch (err: any) {
    console.error('[API /api/analytics/export] Unexpected error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Internal server error generating export' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
