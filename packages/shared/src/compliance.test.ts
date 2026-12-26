import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateKaInterestCap,
  evaluateKa2025MicroloanGuard,
  evaluateSec269CashLimit,
  evaluateRbiGoldTieredLtv,
  classifyDpdRbi90,
  calculateAprIrr,
  buildBilingualKfs
} from './compliance.js';

test('Dual-Regime Compliance Engine: Karnataka Phase-1 & RBI Phase-2 Evaluators', () => {
  // 1. Dynamic KA_INTEREST_CAP
  assert.equal(evaluateKaInterestCap(14, true).passed, true);
  assert.equal(evaluateKaInterestCap(15, true).passed, false);
  assert.equal(evaluateKaInterestCap(16, false).passed, true);
  assert.equal(evaluateKaInterestCap(18, false).passed, false);

  // 2. KA_2025_MICROLOAN_GUARD zero collateral & 4-fee lock
  const badFee = evaluateKa2025MicroloanGuard({
    isSecured: false,
    hasCollateral: true,
    productCategory: 'MICRO_BUSINESS',
    feeComponents: [{ type: 'PLATFORM_CONVENIENCE_FEE', amount: 250 }]
  });
  assert.equal(badFee.passed, false);
  assert.equal(badFee.violations.length, 2);

  // 3. Sec 269SS/269T strict < 20,000 cash limit
  assert.equal(evaluateSec269CashLimit('CASH', 19999).passed, true);
  assert.equal(evaluateSec269CashLimit('CASH', 20000).passed, false);
  assert.equal(evaluateSec269CashLimit('UPI', 50000).passed, true);

  // 4. RBI Gold Tiered LTV (LOWER OF prevClose vs 30d avg + tiered 85/80/75)
  const goldOk = evaluateRbiGoldTieredLtv({
    principalAmount: 200000,
    totalMaturityInterest: 24000,
    netWeightGrams: 40,
    itemCategory: 'ORNAMENT',
    prevCloseRate: 7000,
    trailing30dAvgRate: 6800,
    tenureMonths: 12
  });
  assert.equal(goldOk.valuationRatePerGram, 6800);
  assert.equal(goldOk.applicableLtvCap, 85);
  assert.equal(goldOk.passed, true);

  // 5. Nightly 90-DPD classifier & APR IRR & Bilingual KFS
  assert.equal(classifyDpdRbi90(95, 100000).assetClass, 'NPA');
  assert.equal(classifyDpdRbi90(45, 100000).assetClass, 'SMA-1');
  const apr = calculateAprIrr({ principal: 50000, processingCharge: 1000, insurancePremium: 500, emiAmount: 4530, tenureMonths: 12 });
  assert.ok(apr > 15 && apr < 30);

  const kfs = buildBilingualKfs({
    organizationName: 'GGY Finance Ltd',
    borrowerName: 'Lakshmi Bai',
    accountNumber: '1084202070110034',
    principal: 50000,
    roiPercent: 14,
    tenureMonths: 12,
    emiAmount: 4489,
    purpose: 'Micro-Enterprise'
  });
  assert.ok(String(kfs.kannada.title).includes('ಕನ್ನಡ'));
});
