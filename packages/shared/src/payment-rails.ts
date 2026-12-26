import { generateUpiUri } from './payment.dto.js';

export type PennyDropStatus =
  | 'UNVERIFIED'
  | 'VERIFIED_ACTIVE'
  | 'NAME_MISMATCH'
  | 'INACTIVE_ACCOUNT'
  | 'FAILED';

export interface PennyDropDisbursementInput {
  disbursementChannel: 'DIRECT_COMPANY_BANK' | 'THIRD_PARTY_POOL' | 'NODAL_PASS_THROUGH' | 'LSP_ESCROW';
  bankAccountNo?: string | null;
  bankIfsc?: string | null;
  pennyDropStatus?: PennyDropStatus | string | null;
  pennyDropConfidence?: number | null;
}

export function evaluatePennyDropDirectDisbursement(input: PennyDropDisbursementInput): {
  passed: boolean;
  reason?: string;
} {
  if (input.disbursementChannel !== 'DIRECT_COMPANY_BANK') {
    return {
      passed: false,
      reason: `RBI Digital Lending 2025 Violation: Direct bank-to-bank disbursement required; '${input.disbursementChannel}' pool/pass-through accounts are strictly prohibited.`
    };
  }
  const acct = String(input.bankAccountNo || '').trim();
  const ifsc = String(input.bankIfsc || '').trim().toUpperCase();
  if (!/^\d{9,18}$/.test(acct)) {
    return { passed: false, reason: 'Borrower bank account number is missing or invalid (must be 9-18 digits).' };
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    return { passed: false, reason: 'Borrower bank IFSC code is missing or invalid.' };
  }
  if (input.pennyDropStatus !== 'VERIFIED_ACTIVE') {
    return {
      passed: false,
      reason: `Penny-drop gate blocked: Borrower bank account status is '${input.pennyDropStatus || 'UNVERIFIED'}' (must be VERIFIED_ACTIVE).`
    };
  }
  const confidence = Number(input.pennyDropConfidence ?? 0);
  if (!Number.isFinite(confidence) || confidence < 85) {
    return {
      passed: false,
      reason: `Penny-drop gate blocked: Name match confidence ${confidence}% is below the mandatory 85% threshold.`
    };
  }
  return { passed: true };
}

export function buildLoanVirtualAccountNumber(branchCode: string, accountNumberOrSeq: string): string {
  const sol = String(branchCode || '2020').replace(/\D/g, '').padStart(4, '0').slice(0, 4);
  const digits = String(accountNumberOrSeq || '').replace(/\D/g, '');
  const seq = digits.slice(-10).padStart(10, '0');
  return `GGY${sol}${seq}`;
}

export function buildLoanVirtualUpiUri(params: {
  vpa: string;
  payeeName: string;
  amount: number;
  virtualAccountNo: string;
  accountNumber: string;
}): string {
  return generateUpiUri({
    vpa: params.vpa,
    payeeName: params.payeeName,
    amount: params.amount > 0 ? params.amount : 1,
    transactionRef: params.virtualAccountNo,
    accountNumber: params.accountNumber
  });
}

export interface WaterfallInput {
  paymentAmountInr: number;
  overdueInterestInr: number;
  principalDueInr: number;
  unbilledPrincipalInr: number;
  flatPenalChargesInr: number;
}

export interface WaterfallBreakdown {
  allocatedOverdueInterestInr: number;
  allocatedPrincipalDueInr: number;
  allocatedUnbilledPrincipalInr: number;
  allocatedFlatPenalInr: number;
  excessSuspenseInr: number;
  totalAllocatedInr: number;
}

/**
 * Regulatory Waterfall Order:
 * (1) Overdue Interest -> (2) Principal Due -> (3) Unbilled Principal (Prepayment) -> (4) Flat Delayed Penal Charges (Non-Compounding).
 */
export function allocateRepaymentWaterfall(input: WaterfallInput): WaterfallBreakdown {
  let remaining = Math.max(0, Number(input.paymentAmountInr.toFixed(2)));
  const round2 = (n: number) => Number(n.toFixed(2));

  const overdueIntCap = Math.max(0, round2(input.overdueInterestInr));
  const allocatedOverdueInterestInr = round2(Math.min(remaining, overdueIntCap));
  remaining = round2(remaining - allocatedOverdueInterestInr);

  const principalDueCap = Math.max(0, round2(input.principalDueInr));
  const allocatedPrincipalDueInr = round2(Math.min(remaining, principalDueCap));
  remaining = round2(remaining - allocatedPrincipalDueInr);

  const unbilledCap = Math.max(0, round2(input.unbilledPrincipalInr));
  const allocatedUnbilledPrincipalInr = round2(Math.min(remaining, unbilledCap));
  remaining = round2(remaining - allocatedUnbilledPrincipalInr);

  const penalCap = Math.max(0, round2(input.flatPenalChargesInr));
  const allocatedFlatPenalInr = round2(Math.min(remaining, penalCap));
  remaining = round2(remaining - allocatedFlatPenalInr);

  const totalAllocatedInr = round2(
    allocatedOverdueInterestInr +
      allocatedPrincipalDueInr +
      allocatedUnbilledPrincipalInr +
      allocatedFlatPenalInr
  );

  return {
    allocatedOverdueInterestInr,
    allocatedPrincipalDueInr,
    allocatedUnbilledPrincipalInr,
    allocatedFlatPenalInr,
    excessSuspenseInr: remaining,
    totalAllocatedInr
  };
}

export function buildBilingualPreDebitReminder(params: {
  borrowerName: string;
  accountNumber: string;
  debitAmountInr: number;
  debitDateIso: string;
  umrn: string;
}): { en: string; kn: string } {
  const amt = params.debitAmountInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return {
    en: `GGY Finance: Dear ${params.borrowerName}, your EMI of Rs.${amt} for Loan ${params.accountNumber} will auto-debit on ${params.debitDateIso} via Mandate ${params.umrn}. Ensure sufficient balance.`,
    kn: `ಜಿಜಿವೈ ಫೈನಾನ್ಸ್: ಪ್ರಿಯ ${params.borrowerName}, ನಿಮ್ಮ ಸಾಲ ${params.accountNumber} ರ ಇಎಂಐ ರೂ.${amt} ದಿನಾಂಕ ${params.debitDateIso} ರಂದು ಮ್ಯಾಂಡೇಟ್ ${params.umrn} ಮೂಲಕ ಕಡಿತಗೊಳ್ಳಲಿದೆ. ದಯವಿಟ್ಟು ಖಾತೆಯಲ್ಲಿ ಸಾಕಷ್ಟು ಬಾಕಿ ಇರಿಸಿ.`
  };
}

export function buildBilingualForm1012CashReceipt(params: {
  receiptNo: string;
  borrowerName: string;
  accountNumber: string;
  amountInr: number;
  agentName: string;
  agentEmpNo: string;
}): { en: string; kn: string } {
  const amt = params.amountInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return {
    en: `GGY Form 10-12 Receipt ${params.receiptNo}: Received Rs.${amt} CASH for Loan ${params.accountNumber} from ${params.borrowerName} by ${params.agentName} (ID: ${params.agentEmpNo}).`,
    kn: `ಜಿಜಿವೈ ನಮೂನೆ 10-12 ರಸೀದಿ ${params.receiptNo}: ${params.borrowerName} ಅವರಿಂದ ಸಾಲ ${params.accountNumber} ಗಾಗಿ ರೂ.${amt} ನಗದು ಪಾವತಿಯನ್ನು ${params.agentName} (ಐಡಿ: ${params.agentEmpNo}) ಸ್ವೀಕರಿಸಿದ್ದಾರೆ.`
  };
}

export interface FieldContactGuardrailInput {
  actionType: 'REVEAL_PHONE' | 'CALL' | 'WHATSAPP' | 'SMS' | 'PHYSICAL_VISIT' | 'CASH_COLLECTION';
  preVisitSmsSent: boolean;
  istHour: number;
  callsTodayCount: number;
  visitsThisWeekCount: number;
  contactTargetType: string;
  cashCollectedInr?: number;
  gpsLat?: number | null;
  gpsLng?: number | null;
  borrowerOtpVerified?: boolean;
  unremittedCashInr?: number;
  unremittedHours?: number;
  agentCollectionFrozen?: boolean;
}

export function evaluateFieldContactGuardrails(input: FieldContactGuardrailInput): {
  allowed: boolean;
  violations: string[];
} {
  const violations: string[] = [];

  if (!['BORROWER', 'CO_BORROWER', 'GUARANTOR'].includes(String(input.contactTargetType || '').toUpperCase())) {
    violations.push(
      `Zero-Harassment Violation: Contacting '${input.contactTargetType}' (family/neighbors/references) is strictly prohibited.`
    );
  }

  if (['REVEAL_PHONE', 'PHYSICAL_VISIT', 'CASH_COLLECTION'].includes(input.actionType) && !input.preVisitSmsSent) {
    violations.push(
      'Pre-Visit Notification Lock: Automated SMS/email disclosing assigned agent full name, employee ID, and authorization must be sent before revealing phone or checking in.'
    );
  }

  if (input.actionType !== 'REVEAL_PHONE' && (input.istHour < 8 || input.istHour >= 19)) {
    violations.push(
      `Contact-Hour Lock: Outreach is strictly prohibited outside 8:00 AM - 7:00 PM IST (current IST hour: ${input.istHour}).`
    );
  }

  if (input.actionType === 'CALL' && input.callsTodayCount >= 3) {
    violations.push('Frequency Cap: Maximum 3 collection calls per day reached for this loan.');
  }

  if (input.actionType === 'PHYSICAL_VISIT' && input.visitsThisWeekCount >= 1) {
    violations.push('Frequency Cap: Maximum 1 physical visit per week reached for this loan.');
  }

  if (input.actionType === 'CASH_COLLECTION') {
    const cash = Number(input.cashCollectedInr ?? 0);
    if (!Number.isFinite(cash) || cash <= 0) {
      violations.push('Cash collection amount must be greater than ₹0.');
    }
    if (cash >= 20000) {
      violations.push('Income Tax Sec 269T Violation: Cash repayment cannot equal or exceed ₹20,000.');
    }
    if (
      typeof input.gpsLat !== 'number' ||
      typeof input.gpsLng !== 'number' ||
      !Number.isFinite(input.gpsLat) ||
      !Number.isFinite(input.gpsLng)
    ) {
      violations.push('Geo-Fence Lock: Live GPS latitude and longitude are mandatory for doorstep cash collection.');
    }
    if (!input.borrowerOtpVerified) {
      violations.push('OTP Lock: Borrower OTP confirmation is mandatory before issuing a Form 10-12 cash receipt.');
    }
    const unremitted = Number(input.unremittedCashInr ?? 0);
    const unremittedHrs = Number(input.unremittedHours ?? 0);
    if (input.agentCollectionFrozen || unremitted + cash > 25000 || unremittedHrs > 24) {
      violations.push(
        'Agent Cash Limit Frozen: Unremitted cash exceeds ₹25,000 or 24-hour branch deposit SLA. Deposit pending cash before collecting more.'
      );
    }
  }

  return { allowed: violations.length === 0, violations };
}
