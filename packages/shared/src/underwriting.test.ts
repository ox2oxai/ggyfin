import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateUnderwritingBre } from './underwriting.js';

describe('Underwriting & Credit-Scoring Decision Engine (BRE)', () => {
  it('approves compliant Micro-Business loan with >=18 active days, <=2 bounces, and <=50% FOIR', () => {
    const res = evaluateUnderwritingBre({
      productTrack: 'MICRO_BUSINESS',
      requestedAmountInr: 75000,
      tenureMonths: 12,
      proposedRoiPercent: 16,
      hasCollateral: false,
      dpdpConsentLogged: true,
      loanPurpose: 'Kirana inventory restocking',
      verifiedMonthlyHouseholdIncomeInr: 22000,
      existingMonthlyEmiInr: 2000,
      cashflowSourceType: 'UPI_MERCHANT_SUMMARY',
      avgMonthlyBusinessCreditsInr: 45000,
      avgMonthlyBalanceInr: 8000,
      activeBusinessDaysPerMonth: 25,
      outwardBounces90d: 0,
      bureauScore: 730,
      activeUnsecuredLenders: 1,
      writtenOff24mInr: 0,
      isWillfulDefaulter: false
    });
    assert.equal(res.decision, 'APPROVE');
    assert.ok(res.foirPercent <= 50);
    assert.equal(res.qualifyingMicrofinanceEligible, true); // 22k*12 = 2.64L <= 3L
    assert.ok(res.reasonCodes.includes('QUALIFYING_MICROFINANCE_ELIGIBLE'));
  });

  it('hard-rejects prohibited mobile scraping and >2 outward bounces', () => {
    const res = evaluateUnderwritingBre({
      productTrack: 'MICRO_BUSINESS',
      requestedAmountInr: 50000,
      tenureMonths: 12,
      proposedRoiPercent: 16,
      hasCollateral: false,
      dpdpConsentLogged: true,
      loanPurpose: 'Dairy cattle feed',
      verifiedMonthlyHouseholdIncomeInr: 30000,
      existingMonthlyEmiInr: 0,
      cashflowSourceType: 'MOBILE_SMS_SCRAPE',
      avgMonthlyBusinessCreditsInr: 40000,
      activeBusinessDaysPerMonth: 20,
      outwardBounces90d: 3,
      bureauScore: 720,
      activeUnsecuredLenders: 1,
      writtenOff24mInr: 0,
      isWillfulDefaulter: false
    });
    assert.equal(res.decision, 'REJECT');
    assert.ok(res.reasonCodes.includes('PROHIBITED_MOBILE_SCRAPING_OR_UNVERIFIED_SOURCE'));
    assert.ok(res.reasonCodes.includes('CASHFLOW_OUTWARD_BOUNCES_GT_2_IN_90D'));
  });

  it('downsizes/refers Personal loan when FOIR > 50% or >₹1L Phase-1 cap', () => {
    const res = evaluateUnderwritingBre({
      productTrack: 'PERSONAL_LOAN',
      requestedAmountInr: 120000,
      tenureMonths: 12,
      proposedRoiPercent: 16,
      hasCollateral: false,
      dpdpConsentLogged: true,
      loanPurpose: 'Medical expense',
      verifiedMonthlyHouseholdIncomeInr: 20000,
      existingMonthlyEmiInr: 3000,
      cashflowSourceType: 'ACCOUNT_AGGREGATOR',
      avgMonthlySalaryOrRemittanceInr: 20000,
      outwardBounces90d: 0,
      bureauScore: 710,
      activeUnsecuredLenders: 1,
      writtenOff24mInr: 0,
      isWillfulDefaulter: false
    });
    assert.equal(res.decision, 'REFER');
    assert.ok(res.recommendedAmountInr <= 100000);
    assert.ok(res.reasonCodes.includes('FOIR_EXCEEDS_50_PERCENT_DOWNSIZED'));
  });

  it('flags >₹2.5L aggregate Gold exposure for income verification', () => {
    const res = evaluateUnderwritingBre({
      productTrack: 'GOLD_LOAN',
      requestedAmountInr: 200000,
      tenureMonths: 12,
      proposedRoiPercent: 14,
      hasCollateral: true,
      dpdpConsentLogged: true,
      loanPurpose: 'Gold pledge agricultural working capital',
      verifiedMonthlyHouseholdIncomeInr: 35000,
      existingMonthlyEmiInr: 0,
      netGoldWeightGrams: 50,
      goldPrevCloseRateInr: 6800,
      goldTrailing30dAvgRateInr: 6750,
      existingActiveGoldExposureInr: 100000,
      cashflowSourceType: 'PDF_BANK_STATEMENT',
      bureauScore: -1,
      activeUnsecuredLenders: 0,
      writtenOff24mInr: 0,
      isWillfulDefaulter: false
    });
    assert.equal(res.goldIncomeVerificationRequired, true);
    assert.equal(res.decision, 'APPROVE'); // SHADOW mode on Day 1 must not block Phase-1 Gold loan
    assert.ok(res.reasonCodes.includes('RBI_SHADOW_GOLD_EXPOSURE_GT_250K_INCOME_CHECK'));

    const enforcedRes = evaluateUnderwritingBre({
      productTrack: 'GOLD_LOAN',
      requestedAmountInr: 200000,
      tenureMonths: 12,
      proposedRoiPercent: 14,
      hasCollateral: true,
      dpdpConsentLogged: true,
      loanPurpose: 'Gold pledge agricultural working capital',
      verifiedMonthlyHouseholdIncomeInr: 10000,
      existingMonthlyEmiInr: 0,
      netGoldWeightGrams: 50,
      goldPrevCloseRateInr: 6800,
      goldTrailing30dAvgRateInr: 6750,
      existingActiveGoldExposureInr: 100000,
      enforceGold250kIncomeTrigger: true,
      cashflowSourceType: 'PDF_BANK_STATEMENT',
      bureauScore: -1,
      activeUnsecuredLenders: 0,
      writtenOff24mInr: 0,
      isWillfulDefaulter: false
    });
    assert.equal(enforcedRes.decision, 'REFER');
    assert.ok(enforcedRes.reasonCodes.includes('FOIR_EXCEEDS_50_PERCENT_DOWNSIZED'));
  });
});
