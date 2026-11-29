import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  generateTestRunContext,
  isTestRecord,
  filterOutTestRecords,
  TEST_IDENTIFIER_PREFIX,
  TEST_CIF_PREFIX,
  TEST_ACC_PREFIX,
  TEST_TXN_PREFIX,
  TEST_NAME_MARKER,
  TEST_PHONE_RANGE_PREFIX
} from './test-isolation.js';

describe('Test Data Isolation & Anti-Contamination Engine', () => {
  it('generates uniquely identified test run context with TEST_ prefixes and TRAI reserved range', () => {
    const ctx = generateTestRunContext('KYC_VERIFY');

    assert.ok(ctx.testRunId.startsWith('TR_'), 'testRunId must start with TR_');
    assert.ok(ctx.cifNumber.startsWith(TEST_CIF_PREFIX), 'cifNumber must start with TEST_CIF_');
    assert.ok(ctx.fullName.includes(TEST_NAME_MARKER), 'fullName must include [TEST-VERIFICATION]');
    assert.ok(ctx.phone.startsWith(TEST_PHONE_RANGE_PREFIX), 'phone must start with 999990');
    assert.ok(ctx.accountNumber.startsWith(TEST_ACC_PREFIX), 'accountNumber must start with TEST_ACC_');
    assert.ok(ctx.txnRefNumber.startsWith(TEST_TXN_PREFIX), 'txnRefNumber must start with TXN_TEST_');
    assert.strictEqual(ctx.metadata.is_test, true, 'metadata.is_test must be true');
    assert.strictEqual(ctx.metadata.environment, 'AUTOMATED_REGRESSION_SUITE');
  });

  it('correctly identifies test records across string identifiers and database entity objects', () => {
    // Strings
    assert.strictEqual(isTestRecord('TEST_CIF_2026_01'), true);
    assert.strictEqual(isTestRecord('TEST_ACC_2026_01'), true);
    assert.strictEqual(isTestRecord('TXN_TEST_12345'), true);
    assert.strictEqual(isTestRecord('9999901234'), true);
    assert.strictEqual(isTestRecord('Anandi Devi [TEST-VERIFICATION]'), true);

    // Production Strings
    assert.strictEqual(isTestRecord('CIF20260010'), false);
    assert.strictEqual(isTestRecord('2020520000000010'), false);
    assert.strictEqual(isTestRecord('9845012345'), false);
    assert.strictEqual(isTestRecord('Anandi Devi Gowda'), false);

    // Objects
    assert.strictEqual(isTestRecord({ cif_number: 'TEST_CIF_9999' }), true);
    assert.strictEqual(isTestRecord({ account_number: 'TEST_ACC_8888' }), true);
    assert.strictEqual(isTestRecord({ phone: '9999904567' }), true);
    assert.strictEqual(isTestRecord({ full_name: 'Lakshmi Bai [TEST-VERIFICATION]' }), true);
    assert.strictEqual(isTestRecord({ is_test: true }), true);
    assert.strictEqual(isTestRecord({ payload_after: { is_test: true } }), true);

    // Production Objects
    assert.strictEqual(isTestRecord({ cif_number: 'CIF20260010', full_name: 'Anandi Devi Gowda', phone: '9845012345' }), false);
  });

  it('filters out all test records from mixed arrays preserving production data', () => {
    const mixedRecords = [
      { id: '1', cif_number: 'CIF20260010', full_name: 'Anandi Devi Gowda' },
      { id: '2', cif_number: 'TEST_CIF_TR_1001', full_name: '[TEST-VERIFICATION] Borrower 1' },
      { id: '3', cif_number: 'CIF20260011', full_name: 'Parvathamma K.' },
      { id: '4', cif_number: 'TEST_CIF_TR_1002', full_name: '[TEST-VERIFICATION] Borrower 2' }
    ];

    const clean = filterOutTestRecords(mixedRecords);
    assert.strictEqual(clean.length, 2);
    assert.strictEqual(clean[0].cif_number, 'CIF20260010');
    assert.strictEqual(clean[1].cif_number, 'CIF20260011');
  });
});
