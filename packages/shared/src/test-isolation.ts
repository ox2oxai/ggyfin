/**
 * Standard prefix and tagging utilities to ensure ZERO contamination
 * between test automation data and real production Core Banking records.
 */
export const TEST_IDENTIFIER_PREFIX = 'TEST_';
export const TEST_CIF_PREFIX = 'TEST_CIF_';
export const TEST_ACC_PREFIX = 'TEST_ACC_';
export const TEST_TXN_PREFIX = 'TXN_TEST_';
export const TEST_RCPT_PREFIX = 'RCPT_TEST_';
export const TEST_PIGMY_PREFIX = 'TEST_PGM_';
export const TEST_NAME_MARKER = '[TEST-VERIFICATION]';
export const TEST_PHONE_RANGE_PREFIX = '999990'; // TRAI reserved non-routable testing block

export interface TestRunContext {
  testRunId: string;
  timestamp: string;
  cifNumber: string;
  fullName: string;
  phone: string;
  accountNumber: string;
  txnRefNumber: string;
  receiptNumber: string;
  metadata: {
    is_test: true;
    test_run_id: string;
    environment: 'AUTOMATED_REGRESSION_SUITE';
  };
}

/**
 * Generates an isolated, uniquely identified set of credentials and entities
 * for an automated test run.
 */
export function generateTestRunContext(suiteName = 'REGRESSION'): TestRunContext {
  const nonce = Math.random().toString(36).slice(2, 7).toUpperCase();
  const testRunId = `TR_${Date.now()}_${nonce}`;
  const randNum = Math.floor(1000 + Math.random() * 9000);

  return {
    testRunId,
    timestamp: new Date().toISOString(),
    cifNumber: `${TEST_CIF_PREFIX}${testRunId}_${randNum}`,
    fullName: `${TEST_NAME_MARKER} Borrower ${suiteName}-${nonce}`,
    phone: `${TEST_PHONE_RANGE_PREFIX}${randNum}`,
    accountNumber: `${TEST_ACC_PREFIX}${testRunId}_${randNum}`,
    txnRefNumber: `${TEST_TXN_PREFIX}${testRunId}_${randNum}`,
    receiptNumber: `${TEST_RCPT_PREFIX}${testRunId}_${randNum}`,
    metadata: {
      is_test: true,
      test_run_id: testRunId,
      environment: 'AUTOMATED_REGRESSION_SUITE'
    }
  };
}

/**
 * Checks if a record or identifier is flagged as test data.
 */
export function isTestRecord(entity: any): boolean {
  if (!entity) return false;
  if (typeof entity === 'string') {
    return (
      entity.startsWith(TEST_IDENTIFIER_PREFIX) ||
      entity.startsWith(TEST_CIF_PREFIX) ||
      entity.startsWith(TEST_ACC_PREFIX) ||
      entity.startsWith(TEST_TXN_PREFIX) ||
      entity.startsWith(TEST_RCPT_PREFIX) ||
      entity.includes(TEST_NAME_MARKER) ||
      entity.startsWith(TEST_PHONE_RANGE_PREFIX)
    );
  }

  if (typeof entity === 'object') {
    if (entity.is_test === true || entity.isTest === true || entity.test_run_id) return true;
    if (entity.cif_number && typeof entity.cif_number === 'string' && entity.cif_number.startsWith(TEST_IDENTIFIER_PREFIX)) return true;
    if (entity.account_number && typeof entity.account_number === 'string' && entity.account_number.startsWith(TEST_IDENTIFIER_PREFIX)) return true;
    if (entity.full_name && typeof entity.full_name === 'string' && entity.full_name.includes(TEST_NAME_MARKER)) return true;
    if (entity.phone && typeof entity.phone === 'string' && entity.phone.startsWith(TEST_PHONE_RANGE_PREFIX)) return true;
    if (entity.txn_ref_number && typeof entity.txn_ref_number === 'string' && entity.txn_ref_number.startsWith(TEST_TXN_PREFIX)) return true;
    if (entity.pigmy_number && typeof entity.pigmy_number === 'string' && entity.pigmy_number.startsWith(TEST_IDENTIFIER_PREFIX)) return true;
    if (entity.pigmyNumber && typeof entity.pigmyNumber === 'string' && entity.pigmyNumber.startsWith(TEST_IDENTIFIER_PREFIX)) return true;
    if (entity.accountNumber && typeof entity.accountNumber === 'string' && entity.accountNumber.startsWith(TEST_IDENTIFIER_PREFIX)) return true;
    if (entity.receipt_number && typeof entity.receipt_number === 'string' && entity.receipt_number.startsWith(TEST_RCPT_PREFIX)) return true;
    if (entity.payload_after?.is_test === true || entity.payload_after?.test_run_id) return true;
  }

  return false;
}

/**
 * In-memory filter helper to strip out any test records from operational arrays.
 */
export function filterOutTestRecords<T>(items: T[]): T[] {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => !isTestRecord(item));
}
