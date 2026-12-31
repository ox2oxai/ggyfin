import { z } from 'zod';
import { AadhaarMaskRegex, isValidCalendarDate } from './validation.js';

function isAdultDob(dobStr: string, minYears = 18): boolean {
  if (!isValidCalendarDate(dobStr)) return false;
  const [y, m, d] = dobStr.split('-').map(Number);
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - minYears);
  const dob = new Date(Date.UTC(y, m - 1, d));
  return dob <= cutoff;
}

export type InvestorReturnOption = 'FIXED_INTEREST' | 'PROFIT_SHARE_DIVIDEND' | 'EQUITY_NOF';
export type InvestorPayoutFrequency = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'REINVEST';

export const PanRegex = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export const OnboardInvestorSchema = z.object({
  partnerName: z.string().trim().min(2).max(70).regex(/^[a-zA-Z\s.'-]+$/, 'Invalid partner name'),
  dob: z.string().trim().refine((d) => isAdultDob(d, 18), 'Partner must be at least 18 years old with valid DOB'),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Phone must be 10 digits starting with 6-9'),
  email: z.string().trim().email('Valid email is required').max(254),
  addressLine: z.string().trim().min(5, 'Full residential address is required').max(250),
  pincode: z.string().trim().regex(/^\d{6}$/, 'Valid 6-digit pincode is required'),
  state: z.string().trim().min(2).max(60).default('Karnataka'),
  panNumber: z.string().trim().toUpperCase().regex(PanRegex, 'Valid 10-character PAN (e.g. ABCDE1234F) is required'),
  maskedAadhaar: z.string().trim().regex(AadhaarMaskRegex, 'Masked Aadhaar must be XXXX-XXXX-1234'),
  nomineeName: z.string().trim().min(2, 'Nominee name is required').max(70),
  nomineeRelation: z.string().trim().min(2, 'Nominee relationship is required').max(40),
  dpdpConsentGranted: z.literal(true, { errorMap: () => ({ message: 'DPDP Act 2023 explicit consent is mandatory.' }) }),
  bankAccountNo: z.string().trim().regex(/^\d{9,18}$/, 'Bank account must be 9-18 digits'),
  bankIfsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC code'),
  returnOption: z.enum(['FIXED_INTEREST', 'PROFIT_SHARE_DIVIDEND', 'EQUITY_NOF']),
  payoutFrequency: z.enum(['MONTHLY', 'QUARTERLY', 'ANNUAL', 'REINVEST']).default('QUARTERLY'),
  annualRatePercent: z.number().finite().min(0).max(36).default(0),
  profitSharePercent: z.number().finite().min(0).max(100).default(0),
  initialCapitalInr: z.number().finite().positive().min(10000).max(100000000),
  utrNumber: z.string().trim().min(4).max(40).regex(/^[a-zA-Z0-9_-]+$/, 'Invalid UTR/reference'),
  paymentMode: z.enum(['NEFT_IMPS', 'UPI', 'CHEQUE']).default('NEFT_IMPS')
});

export const EditInvestorKycSchema = z.object({
  investorAccountId: z.string().uuid(),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Phone must be 10 digits starting with 6-9'),
  email: z.string().trim().email('Valid email is required').max(254),
  addressLine: z.string().trim().min(5).max(250),
  pincode: z.string().trim().regex(/^\d{6}$/, 'Valid 6-digit pincode is required'),
  state: z.string().trim().min(2).max(60),
  panNumber: z.string().trim().toUpperCase().regex(PanRegex, 'Valid 10-character PAN required'),
  bankAccountNo: z.string().trim().regex(/^\d{9,18}$/, 'Bank account must be 9-18 digits'),
  bankIfsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC code'),
  nomineeName: z.string().trim().min(2).max(70),
  nomineeRelation: z.string().trim().min(2).max(40),
  editReason: z.string().trim().min(5, 'Mandatory audit reason (min 5 chars) is required').max(200)
});

export const InvestorActionSchema = z.object({
  investorAccountId: z.string().uuid(),
  action: z.enum(['TOP_UP', 'PAY_RETURN', 'REDEEM']),
  amountInr: z.number().finite().positive().max(100000000),
  utrNumber: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  paymentMode: z.enum(['NEFT_IMPS', 'UPI', 'CHEQUE', 'INTERNAL_REINVEST']).default('NEFT_IMPS'),
  periodLabel: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(250).optional()
});

export function maskPanForDisplay(pan?: string | null): string {
  const clean = String(pan || '').trim().toUpperCase();
  if (clean.length !== 10) return 'NOT_ON_FILE';
  return `${clean.slice(0, 2)}***${clean.slice(5, 9)}${clean.slice(9)}`;
}

/**
 * Calculates period interest for FIXED_INTEREST passive partner accounts.
 */
export function calculatePartnerPeriodReturn(params: {
  investedCapitalInr: number;
  annualRatePercent: number;
  payoutFrequency: InvestorPayoutFrequency;
  months?: number;
}): number {
  const capital = Math.max(0, Number(params.investedCapitalInr || 0));
  const rate = Math.max(0, Number(params.annualRatePercent || 0));
  if (capital <= 0 || rate <= 0) return 0;

  const periodMonths =
    params.months && params.months > 0
      ? params.months
      : params.payoutFrequency === 'MONTHLY'
      ? 1
      : params.payoutFrequency === 'QUARTERLY'
      ? 3
      : 12;

  return Number(((capital * (rate / 100) * periodMonths) / 12).toFixed(2));
}

/**
 * Computes Gross Return, Income Tax TDS (Sec 194A 10% for interest > ₹40,000/yr; Sec 194 10% for dividend > ₹5,000/yr; 20% u/s 206AA if PAN missing), and Net Payable.
 */
export function calculatePartnerReturnWithTds(params: {
  returnOption: InvestorReturnOption;
  grossAmountInr: number;
  hasValidPan: boolean;
  annualizedReturnInr?: number;
}): {
  grossAmountInr: number;
  tdsRatePercent: number;
  tdsDeductedInr: number;
  netPayableInr: number;
} {
  const gross = Math.max(0, Number(params.grossAmountInr.toFixed(2)));
  if (gross <= 0) {
    return { grossAmountInr: 0, tdsRatePercent: 0, tdsDeductedInr: 0, netPayableInr: 0 };
  }
  const annualized = params.annualizedReturnInr ?? gross;
  const threshold = params.returnOption === 'FIXED_INTEREST' ? 40000 : 5000;
  let tdsRatePercent = 0;
  if (annualized > threshold) {
    tdsRatePercent = params.hasValidPan ? 10 : 20;
  }
  const tdsDeductedInr = Number(((gross * tdsRatePercent) / 100).toFixed(2));
  const netPayableInr = Number((gross - tdsDeductedInr).toFixed(2));
  return { grossAmountInr: gross, tdsRatePercent, tdsDeductedInr, netPayableInr };
}
