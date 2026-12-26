import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePartnerPeriodReturn, OnboardInvestorSchema } from './investors.js';

describe('Passive Partner / Investor Capital Module', () => {
  it('computes monthly, quarterly, and annual fixed returns accurately', () => {
    assert.equal(
      calculatePartnerPeriodReturn({
        investedCapitalInr: 1000000,
        annualRatePercent: 12,
        payoutFrequency: 'MONTHLY'
      }),
      10000
    );
    assert.equal(
      calculatePartnerPeriodReturn({
        investedCapitalInr: 1000000,
        annualRatePercent: 12,
        payoutFrequency: 'QUARTERLY'
      }),
      30000
    );
    assert.equal(
      calculatePartnerPeriodReturn({
        investedCapitalInr: 500000,
        annualRatePercent: 15,
        payoutFrequency: 'ANNUAL'
      }),
      75000
    );
  });

  it('validates OnboardInvestorSchema and rejects invalid mobile/IFSC', () => {
    const valid = OnboardInvestorSchema.safeParse({
      partnerName: 'Ramesh Patil',
      phone: '9845012345',
      bankAccountNo: '123456789012',
      bankIfsc: 'SBIN0002020',
      returnOption: 'FIXED_INTEREST',
      payoutFrequency: 'QUARTERLY',
      annualRatePercent: 12,
      initialCapitalInr: 500000,
      utrNumber: 'UTR20261227001'
    });
    assert.equal(valid.success, true);

    const invalid = OnboardInvestorSchema.safeParse({
      partnerName: 'Ramesh Patil',
      phone: '12345',
      bankAccountNo: '123',
      bankIfsc: 'BADIFSC',
      returnOption: 'FIXED_INTEREST',
      initialCapitalInr: 500000,
      utrNumber: 'UTR1'
    });
    assert.equal(invalid.success, false);
  });
});
