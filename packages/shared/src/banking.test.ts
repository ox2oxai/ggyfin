import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AccountOpeningSchema,
  IssueChequeSchema,
  calculateFdMaturity,
  calculateRdMaturity,
  computeChequeExpiryDate,
  normalizeTitleCase,
  sanitizeChequeNumber,
  isValidPanOrForm60,
  Gender
} from './index.js';

test('Unified Banking Schema & Financial Calculations', async (t) => {
  await t.test('normalizes mixed-case legacy names to Title Case and strips XSS', () => {
    assert.equal(normalizeTitleCase('suhana <script>'), 'Suhana');
    assert.equal(normalizeTitleCase('  shambu   gulappa  '), 'Shambu Gulappa');
    assert.equal(normalizeTitleCase("john o'connor"), "John O'Connor");
  });

  await t.test('preserves zero-padded cheque leaf numbers and enforces RBI 3-month expiry without month-end rollover', () => {
    assert.equal(sanitizeChequeNumber('00010'), '00010');
    assert.equal(computeChequeExpiryDate('2022-01-24'), '2022-04-24');
    assert.equal(computeChequeExpiryDate('2022-01-31'), '2022-04-30');
    assert.equal(computeChequeExpiryDate('2022-11-30'), '2023-02-28');

    const validCheque = IssueChequeSchema.safeParse({
      chequeNumber: '00010',
      payeeName: 'Manjula Anand',
      issuedDate: '2022-01-24',
      amount: 25000,
      purpose: 'LOAN_DISBURSEMENT',
      chequeType: 'ACCOUNT_PAYEE'
    });
    assert.equal(validCheque.success, true);

    const unsafeBearer = IssueChequeSchema.safeParse({
      chequeNumber: '00011',
      payeeName: 'Manjula Anand',
      issuedDate: '2022-01-24',
      amount: 25000,
      purpose: 'LOAN_DISBURSEMENT',
      chequeType: 'BEARER'
    });
    assert.equal(unsafeBearer.success, false);
  });

  await t.test('validates AccountOpeningSchema with minor nominee guardian requirement', () => {
    const basePayload = {
      firstName: 'Manjula',
      middleName: 'Mahadev',
      lastName: 'Honakuppi',
      fatherOrSpouseName: 'Mahadev Honakuppi',
      dob: '1988-05-10',
      gender: Gender.FEMALE,
      mobileNumber: '9845012345',
      occupation: 'Dairy Farming',
      annualHouseholdIncome: 180000,
      addressLine: 'Main Road, Maddur',
      villageTaluk: 'Maddur',
      district: 'Mandya',
      state: 'Karnataka',
      pincode: '571428',
      panOrForm60: 'FORM_60',
      dpdpConsent: true as const,
      branchCode: '2020',
      accountType: 'PIGMY' as const,
      schemeCode: 'PIGMY_DAILY',
      modeOfOperation: 'SELF' as const,
      openingDate: '2021-11-01',
      legacyAccountNumber: '202100001'
    };

    const minorWithoutGuardian = AccountOpeningSchema.safeParse({
      ...basePayload,
      nominee: {
        nomineeOptOut: false,
        nomineeName: 'Kavya Honakuppi',
        relationship: 'Daughter',
        nomineeDob: '2020-01-15'
      }
    });
    assert.equal(minorWithoutGuardian.success, false);

    const minorWithGuardian = AccountOpeningSchema.safeParse({
      ...basePayload,
      nominee: {
        nomineeOptOut: false,
        nomineeName: 'Kavya Honakuppi',
        relationship: 'Daughter',
        nomineeDob: '2020-01-15',
        guardianName: 'Mahadev Honakuppi',
        guardianRelationship: 'Father'
      }
    });
    assert.equal(minorWithGuardian.success, true);
  });

  await t.test('validates PAN or FORM_60 and calculates FD & RD maturity accurately', () => {
    assert.equal(isValidPanOrForm60('ABCDE1234F'), true);
    assert.equal(isValidPanOrForm60('form_60'), true);
    assert.equal(isValidPanOrForm60('INVALID123'), false);

    const fd = calculateFdMaturity(100000, 8, 12, 'QUARTERLY');
    assert.equal(fd.totalPayable, 108243.22);
    assert.equal(fd.expectedInterest, 8243.22);

    const rd = calculateRdMaturity(1000, 8, 12);
    assert.equal(rd.totalPrincipal, 12000);
    assert.ok(rd.maturityValue > 12500);
  });

  await t.test('rejects impossible calendar dates (2026-02-30) and future DOBs', () => {
    const badDate = AccountOpeningSchema.safeParse({
      firstName: 'Manjula',
      lastName: 'Honakuppi',
      fatherOrSpouseName: 'Mahadev Honakuppi',
      dob: '2026-02-30',
      gender: Gender.FEMALE,
      mobileNumber: '9845012345',
      occupation: 'Dairy Farming',
      annualHouseholdIncome: 180000,
      addressLine: 'Main Road, Maddur',
      villageTaluk: 'Maddur',
      district: 'Mandya',
      state: 'Karnataka',
      pincode: '571428',
      panOrForm60: 'FORM_60',
      dpdpConsent: true as const,
      branchCode: '2020',
      accountType: 'PIGMY' as const,
      schemeCode: 'PIGMY_DAILY',
      modeOfOperation: 'SELF' as const,
      openingDate: '2021-11-01',
      nominee: { nomineeOptOut: true }
    });
    assert.equal(badDate.success, false);
  });
});
