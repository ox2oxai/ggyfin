export type ExecutionMode = 'ENFORCE' | 'SHADOW' | 'DISABLED';
export type ComplianceRegime = 'PHASE_1_KA' | 'COMMON' | 'PHASE_2_RBI';

export type ComplianceRuleCode =
  | 'KA_INTEREST_CAP'
  | 'KA_2025_MICROLOAN_GUARD'
  | 'KA_STATUTORY_REGISTERS'
  | 'SEC_269SS_269T_CASH_LIMIT'
  | 'GL_NOF_OPEX_GUARD'
  | 'RBI_GOLD_TIERED_LTV'
  | 'RBI_GOLD_7DAY_RELEASE_SLA'
  | 'RBI_90DPD_NPA_CLASSIFIER'
  | 'RBI_DIGITAL_LENDING_2025'
  | 'RBI_4CIC_FORTNIGHTLY_PUSH'
  | 'RBI_CKYC_SYNC'
  | 'RBI_CIMS_REPORTING';

export const ALLOWED_KA_2025_FEE_COMPONENTS = [
  'INTEREST',
  'PROCESSING_CHARGE',
  'INSURANCE_PREMIUM',
  'DELAYED_PENAL_PAYMENT'
] as const;

export interface ComplianceRuleResult {
  ruleCode: ComplianceRuleCode | string;
  mode: ExecutionMode;
  passed: boolean;
  blocked: boolean;
  message: string;
  variancePayload: Record<string, unknown>;
}

/** 1. Dynamic Karnataka Interest Rate Ceiling (no hardcoded single-regime lock) */
export function evaluateKaInterestCap(
  roiPercent: number,
  isSecured: boolean,
  params?: { securedMaxRoi?: number; unsecuredMaxRoi?: number }
): { passed: boolean; cap: number; message: string } {
  const securedCap = Number(params?.securedMaxRoi ?? 14.0);
  const unsecuredCap = Number(params?.unsecuredMaxRoi ?? 16.0);
  const cap = isSecured ? securedCap : unsecuredCap;
  const passed = Number.isFinite(roiPercent) && roiPercent > 0 && roiPercent <= cap;
  return {
    passed,
    cap,
    message: passed
      ? `ROI ${roiPercent}% is within Karnataka ${isSecured ? 'Secured' : 'Unsecured'} ceiling (${cap}% p.a.).`
      : `KA_INTEREST_CAP Violation: ROI ${roiPercent}% exceeds active Karnataka ${isSecured ? 'Secured' : 'Unsecured'} cap of ${cap}% p.a.`
  };
}

/** 2. Karnataka 2025 Microloan Act & Rules Guard */
export function evaluateKa2025MicroloanGuard(input: {
  isSecured: boolean;
  hasCollateral?: boolean;
  productCategory?: string;
  feeComponents?: Array<{ type: string; amount: number }>;
}): { passed: boolean; violations: string[]; message: string } {
  const violations: string[] = [];
  const cat = String(input.productCategory || '').toUpperCase();
  const isUnsecuredMicro = !input.isSecured || cat === 'PERSONAL' || cat === 'MICRO_BUSINESS' || cat === 'MICRO_ENTERPRISE';

  if (isUnsecuredMicro && input.hasCollateral) {
    violations.push('Zero-collateral rule violated: Personal and Micro-Business loans cannot carry collateral.');
  }

  const allowedSet = new Set<string>(ALLOWED_KA_2025_FEE_COMPONENTS);
  for (const fee of input.feeComponents || []) {
    const key = String(fee.type || '').toUpperCase();
    if (!allowedSet.has(key)) {
      violations.push(`Prohibited fee component "${fee.type}". Only INTEREST, PROCESSING_CHARGE, INSURANCE_PREMIUM, and DELAYED_PENAL_PAYMENT are permitted.`);
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    message: violations.length === 0 ? 'Compliant with Karnataka 2025 Microloan pricing & collateral rules.' : violations.join(' ')
  };
}

/** Bilingual (English + Kannada) Key Facts Statement (KFS) Generator */
export function buildBilingualKfs(input: {
  organizationName: string;
  borrowerName: string;
  accountNumber: string;
  principal: number;
  roiPercent: number;
  tenureMonths: number;
  emiAmount: number;
  processingCharge?: number;
  insurancePremium?: number;
  purpose: string;
  aprPercent?: number;
}): {
  english: Record<string, string | number>;
  kannada: Record<string, string | number>;
} {
  const proc = Number(input.processingCharge || 0);
  const ins = Number(input.insurancePremium || 0);
  const totalInterest = Math.max(0, Math.round(input.emiAmount * input.tenureMonths - input.principal));
  const apr = input.aprPercent ?? calculateAprIrr({
    principal: input.principal,
    processingCharge: proc,
    insurancePremium: ins,
    emiAmount: input.emiAmount,
    tenureMonths: input.tenureMonths
  });

  return {
    english: {
      title: 'KEY FACTS STATEMENT (KFS) — ENGLISH',
      lender: input.organizationName,
      borrower: input.borrowerName,
      accountNumber: input.accountNumber,
      purpose: input.purpose,
      sanctionedPrincipalInr: input.principal,
      interestRatePctPa: input.roiPercent,
      annualPercentageRateAprPct: apr,
      tenureMonths: input.tenureMonths,
      monthlyEmiInr: input.emiAmount,
      processingChargeInr: proc,
      insurancePremiumInr: ins,
      totalInterestInr: totalInterest,
      totalRepayableInr: input.principal + totalInterest + proc + ins,
      delayedPenalRule: 'Delayed penal charges apply only on overdue amount and never capitalize into principal.',
      zeroCollateralNotice: 'Unsecured Personal/Micro-Business loans carry strictly ZERO collateral.'
    },
    kannada: {
      title: 'ಪ್ರಮುಖ ಸಂಗತಿಗಳ ವಿವರಣೆ (KFS) — ಕನ್ನಡ',
      lender: input.organizationName,
      borrower: input.borrowerName,
      accountNumber: input.accountNumber,
      purpose: input.purpose,
      sanctionedPrincipalInr: input.principal,
      interestRatePctPa: input.roiPercent,
      annualPercentageRateAprPct: apr,
      tenureMonths: input.tenureMonths,
      monthlyEmiInr: input.emiAmount,
      processingChargeInr: proc,
      insurancePremiumInr: ins,
      totalInterestInr: totalInterest,
      totalRepayableInr: input.principal + totalInterest + proc + ins,
      delayedPenalRule: 'ವಿಳಂಬ ದಂಡ ಶುಲ್ಕವನ್ನು ಅಸಲಿಗೆ ಸೇರಿಸಲಾಗುವುದಿಲ್ಲ.',
      zeroCollateralNotice: 'ವೈಯಕ್ತಿಕ ಮತ್ತು ಸೂಕ್ಷ್ಮ ವ್ಯಾಪಾರ ಸಾಲಗಳಿಗೆ ಯಾವುದೇ ಭದ್ರತೆ (Collateral) ಅಗತ್ಯವಿಲ್ಲ.'
    }
  };
}

/** 3. Income Tax Sec 269SS / 269T Cash Limit (< ₹20,000 strictly) */
export function evaluateSec269CashLimit(mode: string, amount: number): { passed: boolean; message: string } {
  const isCash = String(mode || '').toUpperCase() === 'CASH';
  if (isCash && amount >= 20000) {
    return {
      passed: false,
      message: `Income Tax Sec 269SS/269T Violation: Cash disbursement or repayment of ₹${amount.toLocaleString('en-IN')} (>= ₹20,000) is strictly prohibited. Use UPI or NEFT/IMPS.`
    };
  }
  return { passed: true, message: 'Cash threshold compliant (< ₹20,000).' };
}

/** 4. RBI Gold & Silver Collateral Directions 2025/2026 Tiered LTV & Weight Caps */
export function evaluateRbiGoldTieredLtv(input: {
  principalAmount: number;
  totalMaturityInterest: number;
  netWeightGrams: number;
  itemCategory: 'ORNAMENT' | 'BANK_COIN' | 'BULLION';
  prevCloseRate: number;
  trailing30dAvgRate: number;
  tenureMonths: number;
  existingOrnamentGrams?: number;
  existingCoinGrams?: number;
  hasIncomeAssessment?: boolean;
}): {
  passed: boolean;
  valuationRatePerGram: number;
  goldValue: number;
  ltvPercent: number;
  applicableLtvCap: number;
  violations: string[];
} {
  const violations: string[] = [];
  if (
    !Number.isFinite(input.principalAmount) || input.principalAmount <= 0 ||
    !Number.isFinite(input.netWeightGrams) || input.netWeightGrams <= 0 ||
    !Number.isFinite(input.prevCloseRate) || input.prevCloseRate <= 0 ||
    !Number.isFinite(input.trailing30dAvgRate) || input.trailing30dAvgRate <= 0 ||
    !Number.isFinite(input.tenureMonths) || input.tenureMonths <= 0
  ) {
    return {
      passed: false,
      valuationRatePerGram: 0,
      goldValue: 0,
      ltvPercent: 999,
      applicableLtvCap: 75,
      violations: ['Invalid or non-finite gold loan valuation parameters.']
    };
  }
  const valuationRatePerGram = Math.min(input.prevCloseRate, input.trailing30dAvgRate);
  const goldValue = Math.round(input.netWeightGrams * valuationRatePerGram * 100) / 100;
  const totalBulletExposure = input.principalAmount + input.totalMaturityInterest;
  const ltvPercent = goldValue > 0 ? Math.round((totalBulletExposure / goldValue) * 10000) / 100 : 999;

  const applicableLtvCap = input.principalAmount <= 250000 ? 85 : input.principalAmount <= 500000 ? 80 : 75;

  if (input.tenureMonths > 12) {
    violations.push(`Bullet gold loan tenure ${input.tenureMonths}m exceeds 12-month RBI ceiling.`);
  }
  if (input.itemCategory === 'BULLION') {
    violations.push('Primary gold bullion is prohibited as collateral under RBI Gold Directions.');
  }
  if (input.itemCategory === 'ORNAMENT' && (input.existingOrnamentGrams || 0) + input.netWeightGrams > 1000) {
    violations.push('Aggregate gold ornaments exceed 1,000g per-borrower RBI cap.');
  }
  if (input.itemCategory === 'BANK_COIN' && (input.existingCoinGrams || 0) + input.netWeightGrams > 50) {
    violations.push('Aggregate bank-minted gold coins exceed 50g per-borrower RBI cap.');
  }
  if (ltvPercent > applicableLtvCap) {
    violations.push(`Bullet LTV ${ltvPercent}% exceeds tiered cap of ${applicableLtvCap}% (Exposure ₹${totalBulletExposure.toLocaleString('en-IN')} / Gold ₹${goldValue.toLocaleString('en-IN')}).`);
  }
  if (input.principalAmount > 250000 && !input.hasIncomeAssessment) {
    violations.push('Loans > ₹2,50,000 require documented borrower income assessment.');
  }

  return {
    passed: violations.length === 0,
    valuationRatePerGram,
    goldValue,
    ltvPercent,
    applicableLtvCap,
    violations
  };
}

/** 5. RBI 7-Working-Day Gold Release SLA & Auction Floor */
export function evaluateRbi7DayReleaseSla(input: {
  workingDaysElapsed: number;
  auctionPrice?: number;
  goldValue?: number;
  failedAuctionCount?: number;
}): { passed: boolean; compensationInr: number; minAuctionFloorPct: number; violations: string[] } {
  const violations: string[] = [];
  const overdueDays = Math.max(0, input.workingDaysElapsed - 7);
  const compensationInr = overdueDays * 5000;
  if (overdueDays > 0) {
    violations.push(`Gold release delayed by ${overdueDays} working day(s) beyond 7-day SLA (₹${compensationInr.toLocaleString('en-IN')} compensation exposure).`);
  }
  const minAuctionFloorPct = (input.failedAuctionCount || 0) >= 2 ? 85 : 90;
  if (input.auctionPrice !== undefined && input.goldValue && input.goldValue > 0) {
    const pct = (input.auctionPrice / input.goldValue) * 100;
    if (pct < minAuctionFloorPct) {
      violations.push(`Auction reserve/sale (${pct.toFixed(1)}%) below RBI floor of ${minAuctionFloorPct}%.`);
    }
  }
  return { passed: violations.length === 0, compensationInr, minAuctionFloorPct, violations };
}

/** 6. Nightly RBI 90-DPD Asset Classification & Ind-AS Shadow Provisioning */
export function classifyDpdRbi90(dpd: number, outstandingPrincipal: number): {
  assetClass: 'STANDARD' | 'SMA-0' | 'SMA-1' | 'SMA-2' | 'NPA';
  provisionRatePct: number;
  shadowProvisionInr: number;
} {
  if (dpd <= 0) return { assetClass: 'STANDARD', provisionRatePct: 0.4, shadowProvisionInr: Math.round(outstandingPrincipal * 0.004 * 100) / 100 };
  if (dpd <= 30) return { assetClass: 'SMA-0', provisionRatePct: 0.4, shadowProvisionInr: Math.round(outstandingPrincipal * 0.004 * 100) / 100 };
  if (dpd <= 60) return { assetClass: 'SMA-1', provisionRatePct: 0.4, shadowProvisionInr: Math.round(outstandingPrincipal * 0.004 * 100) / 100 };
  if (dpd <= 90) return { assetClass: 'SMA-2', provisionRatePct: 0.4, shadowProvisionInr: Math.round(outstandingPrincipal * 0.004 * 100) / 100 };
  return { assetClass: 'NPA', provisionRatePct: 10.0, shadowProvisionInr: Math.round(outstandingPrincipal * 0.10 * 100) / 100 };
}

/** 7. RBI Digital Lending APR (Annualized IRR factoring upfront fees & insurance) */
export function calculateAprIrr(input: {
  principal: number;
  processingCharge: number;
  insurancePremium: number;
  emiAmount: number;
  tenureMonths: number;
}): number {
  const netDisbursed = input.principal - input.processingCharge - input.insurancePremium;
  if (netDisbursed <= 0 || input.emiAmount <= 0 || input.tenureMonths <= 0) return 0;
  if (input.emiAmount * input.tenureMonths <= netDisbursed) return 0;

  let r = 0.015; // initial monthly rate guess (18% p.a.)
  for (let iter = 0; iter < 40; iter++) {
    let pv = 0;
    let dpv = 0;
    for (let m = 1; m <= input.tenureMonths; m++) {
      const disc = Math.pow(1 + r, -m);
      pv += input.emiAmount * disc;
      dpv -= m * input.emiAmount * Math.pow(1 + r, -m - 1);
    }
    const diff = pv - netDisbursed;
    if (Math.abs(diff) < 0.01) break;
    if (dpv === 0) break;
    r = Math.max(0.0001, r - diff / dpv);
  }
  return Math.round(r * 12 * 10000) / 100;
}

/** RBI Digital Lending 8:00 AM - 7:00 PM IST Recovery Contact Lock */
export function isWithinRbiRecoveryHours(istHour?: number): { allowed: boolean; istHour: number } {
  const rawHour =
    typeof istHour === 'number'
      ? istHour
      : Number(
          new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date())
        );
  const hour = rawHour === 24 ? 0 : rawHour;
  return { allowed: hour >= 8 && hour < 19, istHour: hour };
}

/** 8. Karnataka Statutory Register Exporters (ML Rules 1965 Forms 4-12 & Pawnbroker Rules 1966 Forms E-H) */
export function buildKarnatakaRegisterCsv(
  registerType: 'ML_FORM_4_12' | 'PAWN_FORM_E_F_G_H' | 'DISTRICT_QUARTERLY_STATEMENT',
  rows: Array<Record<string, unknown>>
): string {
  const escapeCsv = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  if (registerType === 'PAWN_FORM_E_F_G_H') {
    const headers = ['Pawn_Ticket_No_FormF', 'Pledger_Name', 'Item_Description', 'Caratage', 'Net_Weight_g', 'Pledge_Date', 'Redemption_Due_1Yr', 'Grace_Days_7_15', 'Status', 'Sale_Price_FormG'];
    const lines = rows.map((r) => [
      r.pawn_ticket_no, r.borrower_name, r.item_description, r.caratage, r.net_weight_grams,
      r.pledge_date, r.redemption_due_date, r.grace_days, r.status, r.auction_sale_price || ''
    ].map(escapeCsv).join(','));
    return [headers.join(','), ...lines].join('\n');
  }
  if (registerType === 'DISTRICT_QUARTERLY_STATEMENT') {
    const headers = ['Quarter_Due_10th', 'Account_Number', 'Borrower_Name', 'Principal_Inr', 'ROI_Pct', 'Status', 'Closing_Balance_Inr'];
    const lines = rows.map((r) => [
      r.period || 'QUARTERLY_DUE_10TH', r.account_number, r.borrower_name, r.principal_amount, r.roi_percent, r.status, r.current_balance
    ].map(escapeCsv).join(','));
    return [headers.join(','), ...lines].join('\n');
  }
  const headers = ['Form_4_12_Account_No', 'CIF', 'Borrower_Name', 'Opening_Date', 'Principal_Inr', 'ROI_Pct', 'Outstanding_Inr', 'Status'];
  const lines = rows.map((r) => [
    r.account_number, r.cif_number, r.borrower_name, r.opening_date, r.principal_amount, r.roi_percent, r.current_balance, r.status
  ].map(escapeCsv).join(','));
  return [headers.join(','), ...lines].join('\n');
}

/** 9. MockRegulatoryAdapter Payload Builder for Disabled External Phase-2 Integrations */
export function buildMockRegulatoryStagingPayload(
  ruleCode: 'RBI_4CIC_FORTNIGHTLY_PUSH' | 'RBI_CKYC_SYNC' | 'RBI_CIMS_REPORTING',
  records: Array<Record<string, unknown>>
): { adapterName: string; fileName: string; format: string; payloadPreview: string } {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  if (ruleCode === 'RBI_4CIC_FORTNIGHTLY_PUSH') {
    return {
      adapterName: 'MOCK_4CIC_ADAPTER',
      fileName: `STAGING_4CIC_CIBIL_EXPERIAN_EQUIFAX_CRIF_${stamp}.json`,
      format: 'TUDF_V2_4CIC_JSON',
      payloadPreview: JSON.stringify({ bureaus: ['CIBIL', 'EXPERIAN', 'EQUIFAX', 'CRIF'], count: records.length, sample: records.slice(0, 3) }, null, 2)
    };
  }
  if (ruleCode === 'RBI_CKYC_SYNC') {
    return {
      adapterName: 'MOCK_CKYC_ADAPTER',
      fileName: `STAGING_CERSAI_CKYC_${stamp}.json`,
      format: 'CERSAI_CKYC_V1',
      payloadPreview: JSON.stringify({ registry: 'CERSAI_CKYC', count: records.length, sample: records.slice(0, 3) }, null, 2)
    };
  }
  return {
    adapterName: 'MOCK_CIMS_ADAPTER',
    fileName: `STAGING_RBI_CIMS_DNBS_${stamp}.json`,
    format: 'RBI_CIMS_XBRL_JSON',
    payloadPreview: JSON.stringify({ portal: 'RBI_CIMS', count: records.length, sample: records.slice(0, 3) }, null, 2)
  };
}
