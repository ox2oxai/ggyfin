import { z } from 'zod';

export type InvestorReturnOption = 'FIXED_INTEREST' | 'PROFIT_SHARE_DIVIDEND' | 'EQUITY_NOF';
export type InvestorPayoutFrequency = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'REINVEST';

export const OnboardInvestorSchema = z.object({
  partnerName: z.string().trim().min(2).max(70).regex(/^[a-zA-Z\s.'-]+$/, 'Invalid partner name'),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Phone must be 10 digits starting with 6-9'),
  email: z.string().trim().email().max(254).optional().or(z.literal('')),
  panMasked: z.string().trim().max(20).optional().or(z.literal('')),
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

export const InvestorActionSchema = z.object({
  investorAccountId: z.string().uuid(),
  action: z.enum(['TOP_UP', 'PAY_RETURN', 'REDEEM']),
  amountInr: z.number().finite().positive().max(100000000),
  utrNumber: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  paymentMode: z.enum(['NEFT_IMPS', 'UPI', 'CHEQUE', 'INTERNAL_REINVEST']).default('NEFT_IMPS'),
  periodLabel: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(250).optional()
});

/**
 * Calculates period interest for FIXED_INTEREST passive partner accounts.
 * MONTHLY = 1/12, QUARTERLY = 1/4, ANNUAL / REINVEST = 1/1 (or custom months).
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
