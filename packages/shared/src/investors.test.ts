import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePartnerPeriodReturn,
  calculatePartnerReturnWithTds,
  OnboardInvestorSchema,
  EditInvestorKycSchema
} from './investors.js';

describe('Passive Partner / Investor Capital Module', () => {
  it('computes monthly, quarterly, and annual fixed returns + TDS u/s 194A/194 accurately', () => {
    const qtr = calculatePartnerPeriodReturn({
      investedCapitalInr: 1000000,
      annualRatePercent: 12,
      payoutFrequency: 'QUARTERLY'
    });
    assert.equal(qtr, 30000);

    const tdsWithPan = calculatePartnerReturnWithTds({
      returnOption: 'FIXED_INTEREST',
      grossAmountInr: qtr,
      hasValidPan: true,
      annualizedReturnInr: 120000
    });
    assert.equal(tdsWithPan.tdsRatePercent, 10);
    assert.equal(tdsWithPan.tdsDeductedInr, 3000);
    assert.equal(tdsWithPan.netPayableInr, 27000);

    const tdsNoPan = calculatePartnerReturnWithTds({
      returnOption: 'PROFIT_SHARE_DIVIDEND',
      grossAmountInr: 10000,
      hasValidPan: false
    });
    assert.equal(tdsNoPan.tdsRatePercent, 20);
    assert.equal(tdsNoPan.netPayableInr, 8000);
  });

  it('validates OnboardInvestorSchema with full KYC, 18+ DOB, PAN, Aadhaar & DPDP consent', () => {
    const valid = OnboardInvestorSchema.safeParse({
      partnerName: 'Ramesh Patil',
      dob: '1985-06-15',
      phone: '9845012345',
      email: 'ramesh.patil@example.com',
      addressLine: '12 MG Road, Belagavi',
      pincode: '590001',
      state: 'Karnataka',
      panNumber: 'ABCDE1234F',
      maskedAadhaar: 'XXXX-XXXX-8421',
      nomineeName: 'Sunita Patil',
      nomineeRelation: 'Spouse',
      dpdpConsentGranted: true,
      bankAccountNo: '123456789012',
      bankIfsc: 'SBIN0002020',
      returnOption: 'FIXED_INTEREST',
      payoutFrequency: 'QUARTERLY',
      annualRatePercent: 12,
      initialCapitalInr: 500000,
      utrNumber: 'UTR20261227001'
    });
    assert.equal(valid.success, true);

    const minor = OnboardInvestorSchema.safeParse({
      partnerName: 'Minor Test',
      dob: '2015-01-01',
      phone: '9845012345',
      email: 'test@example.com',
      addressLine: '12 MG Road',
      pincode: '590001',
      panNumber: 'ABCDE1234F',
      maskedAadhaar: 'XXXX-XXXX-8421',
      nomineeName: 'Guardian',
      nomineeRelation: 'Parent',
      dpdpConsentGranted: true,
      bankAccountNo: '123456789012',
      bankIfsc: 'SBIN0002020',
      returnOption: 'FIXED_INTEREST',
      initialCapitalInr: 500000,
      utrNumber: 'UTR20261227002'
    });
    assert.equal(minor.success, false);

    const editValid = EditInvestorKycSchema.safeParse({
      investorAccountId: '11111111-1111-4111-8111-111111111111',
      phone: '9845012345',
      email: 'new@example.com',
      addressLine: 'New Address, Athani',
      pincode: '591304',
      state: 'Karnataka',
      panNumber: 'ABCDE1234F',
      bankAccountNo: '123456789012',
      bankIfsc: 'SBIN0002020',
      nomineeName: 'Sunita Patil',
      nomineeRelation: 'Spouse',
      editReason: 'Partner updated bank account mandate'
    });
    assert.equal(editValid.success, true);
  });
});
