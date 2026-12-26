import { evaluateRbiGoldTieredLtv } from './compliance.js';
import { calculateEMI } from './loan.dto.js';

export type UnderwritingProductTrack = 'GOLD_LOAN' | 'MICRO_BUSINESS' | 'PERSONAL_LOAN';
export type CashflowSourceType =
  | 'ACCOUNT_AGGREGATOR'
  | 'PDF_BANK_STATEMENT'
  | 'UPI_MERCHANT_SUMMARY'
  | 'MOBILE_SMS_SCRAPE'
  | 'MOBILE_CONTACTS_SCRAPE'
  | 'MOBILE_CALL_LOGS';

export interface UnderwritingBreInput {
  productTrack: UnderwritingProductTrack;
  requestedAmountInr: number;
  tenureMonths: number;
  proposedRoiPercent: number;
  hasCollateral: boolean;
  dpdpConsentLogged: boolean;
  loanPurpose: string;
  // Household Income & Debt Affidavit
  verifiedMonthlyHouseholdIncomeInr: number;
  existingMonthlyEmiInr: number;
  // Gold track
  netGoldWeightGrams?: number;
  goldPrevCloseRateInr?: number;
  goldTrailing30dAvgRateInr?: number;
  existingActiveGoldExposureInr?: number;
  goldItemCategory?: 'ORNAMENT' | 'BANK_COIN' | 'BULLION';
  enforceGold250kIncomeTrigger?: boolean;
  // Cashflow / AA / UPI track
  cashflowSourceType: CashflowSourceType | string;
  avgMonthlyBusinessCreditsInr?: number;
  avgMonthlySalaryOrRemittanceInr?: number;
  avgMonthlyBalanceInr?: number;
  activeBusinessDaysPerMonth?: number;
  outwardBounces90d?: number;
  // Bureau track
  bureauScore: number; // 300-900, or -1 for NTC/thin-file
  activeUnsecuredLenders: number;
  writtenOff24mInr: number;
  isWillfulDefaulter: boolean;
}

export interface UnderwritingBreResult {
  decision: 'APPROVE' | 'REFER' | 'REJECT';
  breScore: number;
  requestedAmountInr: number;
  maxEligibleAmountInr: number;
  recommendedAmountInr: number;
  proposedEmiInr: number;
  foirPercent: number;
  qualifyingMicrofinanceEligible: boolean;
  goldIncomeVerificationRequired: boolean;
  reasonCodes: string[];
  scoreBreakdown: {
    bureauPoints: number;
    foirPoints: number;
    cashflowOrCollateralPoints: number;
    conductPoints: number;
  };
}

const ALLOWED_CASHFLOW_SOURCES = new Set([
  'ACCOUNT_AGGREGATOR',
  'PDF_BANK_STATEMENT',
  'UPI_MERCHANT_SUMMARY'
]);

/**
 * Computes maximum principal supportable for a given monthly EMI ceiling, ROI, and tenure.
 */
export function computeMaxPrincipalFromEmi(
  maxMonthlyEmiInr: number,
  annualRoiPercent: number,
  tenureMonths: number
): number {
  if (!Number.isFinite(maxMonthlyEmiInr) || maxMonthlyEmiInr <= 0 || tenureMonths <= 0) return 0;
  const r = annualRoiPercent / 12 / 100;
  if (r <= 0) return Math.floor(maxMonthlyEmiInr * tenureMonths);
  const factor = Math.pow(1 + r, tenureMonths);
  const principal = (maxMonthlyEmiInr * (factor - 1)) / (r * factor);
  return Math.max(0, Math.floor(principal));
}

export function evaluateUnderwritingBre(input: UnderwritingBreInput): UnderwritingBreResult {
  const reasonCodes: string[] = [];
  let hardReject = false;
  let referFlag = false;

  const round2 = (n: number) => Number(n.toFixed(2));
  const reqAmt = Math.max(0, round2(input.requestedAmountInr));
  const monthlyIncome = Math.max(0, round2(input.verifiedMonthlyHouseholdIncomeInr));
  const existingEmi = Math.max(0, round2(input.existingMonthlyEmiInr));
  const annualIncome = round2(monthlyIncome * 12);
  const qualifyingMicrofinanceEligible = annualIncome > 0 && annualIncome <= 300000;

  // 1. DPDP Consent & Zero Prohibited Mobile Scraping Guard
  if (!input.dpdpConsentLogged) {
    hardReject = true;
    reasonCodes.push('DPDP_CONSENT_MISSING');
  }
  const sourceUpper = String(input.cashflowSourceType || '').toUpperCase();
  if (!ALLOWED_CASHFLOW_SOURCES.has(sourceUpper)) {
    hardReject = true;
    reasonCodes.push('PROHIBITED_MOBILE_SCRAPING_OR_UNVERIFIED_SOURCE');
  }
  if (!String(input.loanPurpose || '').trim()) {
    hardReject = true;
    reasonCodes.push('KA_2025_LOAN_PURPOSE_REQUIRED');
  }

  // 2. Bureau Guardrails
  if (input.isWillfulDefaulter) {
    hardReject = true;
    reasonCodes.push('BUREAU_WILLFUL_DEFAULTER_REJECT');
  }
  if (Number(input.writtenOff24mInr || 0) > 10000) {
    hardReject = true;
    reasonCodes.push('BUREAU_WRITEOFF_GT_10K_24M_REJECT');
  }
  if (input.productTrack !== 'GOLD_LOAN' && Number(input.activeUnsecuredLenders || 0) > 3) {
    hardReject = true;
    reasonCodes.push('BUREAU_OVERLEVERAGED_GT_3_UNSECURED_LENDERS');
  }

  const isThinFile = input.bureauScore === -1;
  if (input.productTrack !== 'GOLD_LOAN' && !isThinFile && input.bureauScore < 650) {
    hardReject = true;
    reasonCodes.push('BUREAU_SCORE_BELOW_650');
  }

  // 3. Product-Track Specific Checks & Ticket Ceiling
  let productMaxTicket = reqAmt;
  let goldIncomeVerificationRequired = false;
  let cashflowOrCollateralPoints = 0;

  if (input.productTrack === 'GOLD_LOAN') {
    const netWeight = Number(input.netGoldWeightGrams || 0);
    const prevRate = Number(input.goldPrevCloseRateInr || 6800);
    const avg30 = Number(input.goldTrailing30dAvgRateInr || 6750);
    const goldEval = evaluateRbiGoldTieredLtv({
      principalAmount: reqAmt,
      totalMaturityInterest: Math.round(reqAmt * (input.proposedRoiPercent / 100) * (input.tenureMonths / 12)),
      netWeightGrams: netWeight,
      itemCategory: input.goldItemCategory || 'ORNAMENT',
      prevCloseRate: prevRate,
      trailing30dAvgRate: avg30,
      tenureMonths: Math.min(12, input.tenureMonths),
      hasIncomeAssessment: monthlyIncome > 0
    });

    const totalGoldExposure = round2(Number(input.existingActiveGoldExposureInr || 0) + reqAmt);
    if (totalGoldExposure > 250000) {
      goldIncomeVerificationRequired = true;
      reasonCodes.push('RBI_SHADOW_GOLD_EXPOSURE_GT_250K_INCOME_CHECK');
    }

    const applicableTierPct = reqAmt <= 250000 ? 0.85 : reqAmt <= 500000 ? 0.80 : 0.75;
    productMaxTicket = Math.floor(goldEval.goldValue * applicableTierPct);
    if (netWeight <= 0 || goldEval.goldValue <= 0) {
      hardReject = true;
      reasonCodes.push('GOLD_VALUATION_MISSING');
    } else if (!goldEval.passed && goldEval.violations.some((v) => v.includes('Bullion'))) {
      hardReject = true;
      reasonCodes.push('GOLD_PRIMARY_BULLION_PROHIBITED');
    } else {
      cashflowOrCollateralPoints = reqAmt <= productMaxTicket ? 30 : 18;
    }
  } else {
    // Unsecured Loans: Strictly Zero Collateral under Karnataka 2025 Act
    if (input.hasCollateral) {
      hardReject = true;
      reasonCodes.push('KA_2025_UNSECURED_ZERO_COLLATERAL_VIOLATION');
    }

    const bounces = Number(input.outwardBounces90d || 0);
    if (bounces > 2) {
      hardReject = true;
      reasonCodes.push('CASHFLOW_OUTWARD_BOUNCES_GT_2_IN_90D');
    }

    if (input.productTrack === 'MICRO_BUSINESS') {
      const activeDays = Number(input.activeBusinessDaysPerMonth || 0);
      const avgCredits = Number(input.avgMonthlyBusinessCreditsInr || 0);
      const amb = Number(input.avgMonthlyBalanceInr || 0);
      if (activeDays < 18) {
        hardReject = true;
        reasonCodes.push('MICRO_BIZ_ACTIVE_DAYS_LT_18');
      }
      if (avgCredits <= 0) {
        hardReject = true;
        reasonCodes.push('MICRO_BIZ_CREDITS_ZERO');
      }
      // Cap micro-business ticket at 3x monthly business credits (or ₹50k cap for thin-file)
      productMaxTicket = Math.floor(avgCredits * 3);
      if (isThinFile) {
        productMaxTicket = Math.min(productMaxTicket, 50000);
        reasonCodes.push('THIN_FILE_NTC_TICKET_CAPPED');
      }
      if (activeDays >= 24 && amb >= avgCredits * 0.1) cashflowOrCollateralPoints = 30;
      else if (activeDays >= 18) cashflowOrCollateralPoints = 22;
    } else {
      // PERSONAL_LOAN (Phase 1 ticket cap ₹10,000 - ₹1,00,000)
      const steadyInflow = Number(input.avgMonthlySalaryOrRemittanceInr || 0);
      if (steadyInflow <= 0) {
        hardReject = true;
        reasonCodes.push('PERSONAL_STEADY_SALARY_OR_REMITTANCE_MISSING');
      }
      if (reqAmt < 10000 || reqAmt > 100000) {
        if (reqAmt < 10000) {
          hardReject = true;
          reasonCodes.push('PERSONAL_BELOW_10K_FLOOR');
        } else {
          referFlag = true;
          reasonCodes.push('PERSONAL_DOWNSIZED_TO_100K_PHASE1_CAP');
        }
      }
      productMaxTicket = Math.min(100000, Math.floor(steadyInflow * 4));
      if (isThinFile) {
        productMaxTicket = Math.min(productMaxTicket, 40000);
        reasonCodes.push('THIN_FILE_NTC_TICKET_CAPPED');
      }
      cashflowOrCollateralPoints = steadyInflow >= 25000 ? 28 : 20;
    }
  }

  // 4. Household 50% FOIR Engine (Karnataka 2025 Act + RBI Microfinance Ready)
  const proposedEmiInr = calculateEMI(reqAmt, input.proposedRoiPercent, input.tenureMonths);
  const foirPercent =
    monthlyIncome > 0 ? round2(((existingEmi + proposedEmiInr) / monthlyIncome) * 100) : 100;

  const maxAffordableEmi = Math.max(0, round2(monthlyIncome * 0.5 - existingEmi));
  const foirMaxPrincipal = computeMaxPrincipalFromEmi(
    maxAffordableEmi,
    input.proposedRoiPercent,
    input.tenureMonths
  );

  // For Gold in Phase 1 (SHADOW mode), FOIR is logged without blocking unless enforceGold250kIncomeTrigger is true
  const enforceGoldFoir = input.productTrack === 'GOLD_LOAN' && goldIncomeVerificationRequired && Boolean(input.enforceGold250kIncomeTrigger);
  let maxEligibleAmountInr = Math.min(productMaxTicket, foirMaxPrincipal);
  if (input.productTrack === 'GOLD_LOAN' && !enforceGoldFoir) {
    maxEligibleAmountInr = productMaxTicket;
  }

  if (foirPercent > 50) {
    if (input.productTrack !== 'GOLD_LOAN' || enforceGoldFoir) {
      if (maxEligibleAmountInr < 10000) {
        hardReject = true;
        reasonCodes.push('FOIR_EXCEEDS_50_PERCENT_REJECT');
      } else {
        referFlag = true;
        reasonCodes.push('FOIR_EXCEEDS_50_PERCENT_DOWNSIZED');
      }
    }
  }

  if (qualifyingMicrofinanceEligible) {
    reasonCodes.push('QUALIFYING_MICROFINANCE_ELIGIBLE');
  }

  // 5. Weighted Risk Score (0-100)
  const bureauPoints = isThinFile
    ? 18
    : input.bureauScore >= 750
    ? 30
    : input.bureauScore >= 700
    ? 25
    : input.bureauScore >= 650
    ? 20
    : 5;

  const foirPoints =
    foirPercent <= 30 ? 25 : foirPercent <= 40 ? 20 : foirPercent <= 50 ? 15 : 5;

  const bounces = Number(input.outwardBounces90d || 0);
  const conductPoints =
    !input.isWillfulDefaulter && bounces === 0 ? 15 : bounces <= 2 ? 10 : 0;

  const breScore = Math.max(
    0,
    Math.min(100, bureauPoints + foirPoints + cashflowOrCollateralPoints + conductPoints)
  );

  const recommendedAmountInr = hardReject
    ? 0
    : Math.max(0, Math.min(reqAmt, maxEligibleAmountInr));

  let decision: 'APPROVE' | 'REFER' | 'REJECT' = 'APPROVE';
  if (hardReject || recommendedAmountInr <= 0) {
    decision = 'REJECT';
  } else if (referFlag || recommendedAmountInr < reqAmt || breScore < 65) {
    decision = 'REFER';
    if (breScore < 65 && !reasonCodes.includes('SCORE_BELOW_65_REFER')) {
      reasonCodes.push('SCORE_BELOW_65_REFER');
    }
  } else {
    reasonCodes.push('ALL_UNDERWRITING_GATES_PASSED');
  }

  return {
    decision,
    breScore,
    requestedAmountInr: reqAmt,
    maxEligibleAmountInr,
    recommendedAmountInr,
    proposedEmiInr,
    foirPercent,
    qualifyingMicrofinanceEligible,
    goldIncomeVerificationRequired,
    reasonCodes,
    scoreBreakdown: {
      bureauPoints,
      foirPoints,
      cashflowOrCollateralPoints,
      conductPoints
    }
  };
}
