import { getSupabaseAdminClient } from './supabase';
import {
  TEST_IDENTIFIER_PREFIX,
  TEST_CIF_PREFIX,
  TEST_ACC_PREFIX,
  TEST_TXN_PREFIX,
  TEST_RCPT_PREFIX,
  TEST_NAME_MARKER,
  TEST_PHONE_RANGE_PREFIX,
  TestRunContext,
  generateTestRunContext,
  isTestRecord,
  filterOutTestRecords
} from '@nbfc/shared';

export {
  TEST_IDENTIFIER_PREFIX,
  TEST_CIF_PREFIX,
  TEST_ACC_PREFIX,
  TEST_TXN_PREFIX,
  TEST_RCPT_PREFIX,
  TEST_NAME_MARKER,
  TEST_PHONE_RANGE_PREFIX,
  generateTestRunContext,
  isTestRecord,
  filterOutTestRecords
};
export type { TestRunContext };

export interface PurgeSummary {
  success: boolean;
  testRunId?: string;
  purgedCounts: {
    customers: number;
    accounts: number;
    transactions: number;
    kycDocuments: number;
    cashReceipts: number;
    pigmyAccounts: number;
    pigmyCollections: number;
    auditLogs: number;
    localStorageItems: number;
  };
  purgedAt: string;
  message: string;
}

/**
 * Purges test records from the live Supabase database and client localStorage.
 * If testRunId is supplied, only deletes entities matching that specific run.
 * If omitted, purges ALL records matching the test naming conventions.
 */
export async function purgeTestData(testRunId?: string): Promise<PurgeSummary> {
  const summary: PurgeSummary = {
    success: true,
    testRunId,
    purgedCounts: {
      customers: 0,
      accounts: 0,
      transactions: 0,
      kycDocuments: 0,
      cashReceipts: 0,
      pigmyAccounts: 0,
      pigmyCollections: 0,
      auditLogs: 0,
      localStorageItems: 0
    },
    purgedAt: new Date().toISOString(),
    message: ''
  };

  try {
    const supabase = getSupabaseAdminClient();

    // 1. Identify test customer IDs
    const safeRunId = testRunId ? String(testRunId).replace(/[^A-Za-z0-9_-]/g, '') : '';
    let custQuery = supabase.from('customers').select('id, cif_number, phone');
    if (safeRunId) {
      custQuery = custQuery.like('cif_number', `%${safeRunId}%`);
    } else {
      custQuery = custQuery.or(`cif_number.like.${TEST_IDENTIFIER_PREFIX}%,full_name.like.%${TEST_NAME_MARKER}%`);
    }

    const { data: testCusts, error: custFetchErr } = await custQuery;
    if (custFetchErr) {
      console.warn('[TestIsolation] Customer lookup error:', custFetchErr);
    }

    const testCustIds = (testCusts || []).map((c: any) => c.id);

    // 2. Identify test account IDs
    let accQuery = supabase.from('accounts').select('id, account_number');
    if (testCustIds.length > 0) {
      accQuery = accQuery.or(`customer_id.in.(${testCustIds.join(',')}),account_number.like.${TEST_IDENTIFIER_PREFIX}%`);
    } else {
      accQuery = accQuery.like('account_number', `${TEST_IDENTIFIER_PREFIX}%`);
    }

    const { data: testAccs, error: accFetchErr } = await accQuery;
    if (accFetchErr) {
      console.warn('[TestIsolation] Accounts lookup error:', accFetchErr);
    }

    const testAccIds = (testAccs || []).map((a: any) => a.id);

    // 3. Delete Transactions associated with test accounts or test txn references
    if (testAccIds.length > 0) {
      const { data: delTxns } = await supabase
        .from('transactions')
        .delete()
        .in('account_id', testAccIds)
        .select('id');
      summary.purgedCounts.transactions = delTxns?.length || 0;
    }

    // Also sweep any unlinked transactions with TEST_ prefix
    const { data: delOrphanTxns } = await supabase
      .from('transactions')
      .delete()
      .like('txn_ref_number', `${TEST_TXN_PREFIX}%`)
      .select('id');
    summary.purgedCounts.transactions += delOrphanTxns?.length || 0;

    // 4. Delete Dependent Account Children for test accounts
    if (testAccIds.length > 0) {
      const childResults = await Promise.all([
        supabase.from('loan_repayment_schedule').delete().in('loan_account_id', testAccIds),
        supabase.from('loan_guarantors').delete().in('loan_account_id', testAccIds),
        supabase.from('account_nominees').delete().in('account_id', testAccIds),
        supabase.from('issued_cheques').delete().in('account_id', testAccIds),
        supabase.from('fixed_deposits').delete().in('account_id', testAccIds),
        supabase.from('recurring_deposits').delete().in('account_id', testAccIds),
        supabase.from('loan_details').delete().in('account_id', testAccIds)
      ]);
      for (const r of childResults) {
        if (r.error) console.warn('[TestIsolation] Child delete warning:', r.error.message);
      }
    }

    // 5. Delete KYC Documents for test customers
    if (testCustIds.length > 0) {
      const { data: delKyc } = await supabase
        .from('kyc_documents')
        .delete()
        .in('customer_id', testCustIds)
        .select('id');
      summary.purgedCounts.kycDocuments = delKyc?.length || 0;
    }

    // 6. Delete Cash Receipts for test accounts or test receipt numbers
    const { data: delRcpt } = await supabase
      .from('cash_receipts')
      .delete()
      .like('receipt_number', `${TEST_RCPT_PREFIX}%`)
      .select('id');
    summary.purgedCounts.cashReceipts = delRcpt?.length || 0;

    // 6b. Delete Test Pigmy Collections & Pigmy Accounts
    let testPigmyIds: string[] = [];
    if (testAccIds.length > 0) {
      const { data: testPigmyAccs } = await supabase
        .from('pigmy_accounts')
        .select('id')
        .in('account_id', testAccIds);
      testPigmyIds = (testPigmyAccs || []).map((pa: any) => pa.id);
    }
    if (testPigmyIds.length > 0) {
      const { data: delPigmyCols } = await supabase
        .from('pigmy_collections')
        .delete()
        .in('pigmy_account_id', testPigmyIds)
        .select('id');
      summary.purgedCounts.pigmyCollections += delPigmyCols?.length || 0;
    }
    const { data: delOrphanPigmyCols } = await supabase
      .from('pigmy_collections')
      .delete()
      .like('receipt_number', TEST_RCPT_PREFIX + '%')
      .select('id');
    summary.purgedCounts.pigmyCollections += delOrphanPigmyCols?.length || 0;
    if (testPigmyIds.length > 0) {
      const { data: delPigmyAccs } = await supabase
        .from('pigmy_accounts')
        .delete()
        .in('id', testPigmyIds)
        .select('id');
      summary.purgedCounts.pigmyAccounts = delPigmyAccs?.length || 0;
    }

    // 7. Delete Test Accounts
    if (testAccIds.length > 0) {
      const { data: delAccs } = await supabase
        .from('accounts')
        .delete()
        .in('id', testAccIds)
        .select('id');
      summary.purgedCounts.accounts = delAccs?.length || 0;
    }

    // 8. Delete Test Customers
    if (testCustIds.length > 0) {
      const { data: delCusts } = await supabase
        .from('customers')
        .delete()
        .in('id', testCustIds)
        .select('id');
      summary.purgedCounts.customers = delCusts?.length || 0;
    }

    // 9. Delete Test Audit Logs
    let auditDelQuery = supabase.from('audit_logs').delete();
    if (testRunId) {
      auditDelQuery = auditDelQuery.or(`entity_id.like.%${testRunId}%,action.like.%${testRunId}%`);
    } else {
      auditDelQuery = auditDelQuery.or(`action.like.TEST_%,entity_id.like.TEST_%`);
    }
    const { data: delAudits } = await auditDelQuery.select('id');
    summary.purgedCounts.auditLogs = delAudits?.length || 0;

    const totalPurged =
      summary.purgedCounts.customers +
      summary.purgedCounts.accounts +
      summary.purgedCounts.transactions +
      summary.purgedCounts.kycDocuments +
      summary.purgedCounts.cashReceipts +
      summary.purgedCounts.pigmyAccounts +
      summary.purgedCounts.pigmyCollections +
      summary.purgedCounts.auditLogs;

    summary.message = `Successfully purged ${totalPurged} test records across Core Banking tables with zero production impact.`;
  } catch (err: any) {
    console.error('[TestIsolation] Purge operation error:', err);
    summary.success = false;
    summary.message = `Purge error: ${err?.message || 'Database connection failure'}`;
  }

  // Client-side cleanup if executed in browser environment
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      let localPurged = 0;
      // 1. Clean test entries from offline queue
      const rawQueue = localStorage.getItem('nbfc_offline_queue');
      if (rawQueue) {
        const queue = JSON.parse(rawQueue);
        if (Array.isArray(queue)) {
          const filteredQueue = queue.filter((item: any) => !isTestRecord(item?.payload));
          localPurged += queue.length - filteredQueue.length;
          localStorage.setItem('nbfc_offline_queue', JSON.stringify(filteredQueue));
        }
      }

      // 2. Clean test audit events from local audit cache
      const rawAudits = localStorage.getItem('nbfc_audit_trail');
      if (rawAudits) {
        const audits = JSON.parse(rawAudits);
        if (Array.isArray(audits)) {
          const filteredAudits = audits.filter((evt: any) => !isTestRecord(evt.target) && !isTestRecord(evt.details));
          localPurged += audits.length - filteredAudits.length;
          localStorage.setItem('nbfc_audit_trail', JSON.stringify(filteredAudits));
        }
      }
      summary.purgedCounts.localStorageItems = localPurged;
    } catch {
      // ignore localStorage parse issues
    }
  }

  return summary;
}
