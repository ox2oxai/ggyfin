import { z } from 'zod';
import {
  BranchCodeRegex,
  ChequeNumberRegex,
  CkycRegex,
  IndianMobileRegex,
  IndianPanRegex,
  IndianPincodeRegex,
  IsoDateRegex,
  LegacyAccountRegex,
  LegalNameRegex,
  StrictEmailRegex,
  isValidCalendarDate,
  isPastOrTodayDate
} from './validation.js';
import { Gender } from './customer.dto.js';

export const AccountTypeValues = ['LOAN', 'SAVINGS', 'WALLET', 'FD', 'RD', 'PIGMY', 'SHG'] as const;
export const ModeOfOperationValues = ['SELF', 'JOINT_EITHER', 'JOINT_ALL', 'SHG_SIGNATORIES'] as const;
export const ChequePurposeValues = [
  'LOAN_DISBURSEMENT',
  'PIGMY_CLOSING',
  'FD_MATURITY',
  'RD_MATURITY',
  'REFUND',
  'VENDOR_EXPENSE',
  'OTHER'
] as const;
export const ChequeTypeValues = ['ACCOUNT_PAYEE', 'ORDER', 'BEARER'] as const;
export const CompoundingFrequencyValues = ['SIMPLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const;
export const FdPayoutModeValues = ['CUMULATIVE', 'MONTHLY_PAYOUT', 'QUARTERLY_PAYOUT'] as const;
export const FdMaturityInstructionValues = ['PAYOUT', 'AUTO_RENEW_PRINCIPAL', 'AUTO_RENEW_ALL'] as const;

function calculateAgeYears(dobIso: string, referenceIso?: string): number {
  const dob = new Date(dobIso);
  const ref = referenceIso ? new Date(referenceIso) : new Date();
  let age = ref.getUTCFullYear() - dob.getUTCFullYear();
  const m = ref.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && ref.getUTCDate() < dob.getUTCDate())) {
    age--;
  }
  return age;
}

const ValidCalendarDateSchema = z
  .string()
  .regex(IsoDateRegex, 'Date must be YYYY-MM-DD')
  .refine(isValidCalendarDate, 'Invalid calendar date');

const PastOrTodayDateSchema = ValidCalendarDateSchema.refine(
  isPastOrTodayDate,
  'Date cannot be in the future'
);

// 1. Account Nominee Schema (Mandatory Nominee or Explicit Opt-Out)
export const AccountNomineeSchema = z
  .object({
    nomineeOptOut: z.boolean().default(false),
    nomineeName: z.string().trim().max(120).regex(LegalNameRegex).optional().or(z.literal('')),
    relationship: z.string().trim().max(40).optional().or(z.literal('')),
    nomineeDob: PastOrTodayDateSchema.optional().or(z.literal('')),
    guardianName: z.string().trim().max(120).regex(LegalNameRegex).optional().or(z.literal('')),
    guardianRelationship: z.string().trim().max(40).optional().or(z.literal(''))
  })
  .superRefine((val, ctx) => {
    if (val.nomineeOptOut) return;
    if (!val.nomineeName || val.nomineeName.trim().length < 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['nomineeName'], message: 'Nominee full name is required unless opted out' });
    }
    if (!val.relationship || val.relationship.trim().length < 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['relationship'], message: 'Nominee relationship is required' });
    }
    if (val.nomineeDob && calculateAgeYears(val.nomineeDob) < 18) {
      if (!val.guardianName || val.guardianName.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['guardianName'],
          message: 'Guardian name is mandatory when nominee is a minor (< 18 years)'
        });
      }
    }
  });

// 2. Standardized Account Opening Schema (Dual-Layer Client & Server)
export const AccountOpeningSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(50).regex(LegalNameRegex, 'Invalid characters in first name'),
  middleName: z.string().trim().max(50).regex(LegalNameRegex, 'Invalid characters in middle name').optional().or(z.literal('')),
  lastName: z.string().trim().max(50).regex(LegalNameRegex, 'Invalid characters in last name').optional().or(z.literal('')),
  fatherOrSpouseName: z.string().trim().min(2, 'Father/Spouse name is required').max(120).regex(LegalNameRegex),
  dob: PastOrTodayDateSchema,
  gender: z.nativeEnum(Gender),
  mobileNumber: z.string().regex(IndianMobileRegex, 'Must be a valid 10-digit Indian mobile starting with 6-9'),
  alternatePhone: z.string().regex(IndianMobileRegex, 'Invalid alternate mobile').optional().or(z.literal('')),
  email: z.string().trim().min(5).max(254).regex(StrictEmailRegex, 'Invalid email address').optional().or(z.literal('')),
  occupation: z.string().trim().min(2).max(60),
  annualHouseholdIncome: z.number().finite().min(0).max(100000000),
  addressLine: z.string().trim().min(5, 'Address must be at least 5 characters').max(300),
  villageTaluk: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(50),
  pincode: z.string().regex(IndianPincodeRegex, 'Must be a valid 6-digit Indian PIN code'),
  panOrForm60: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === 'FORM_60' || IndianPanRegex.test(v), 'Must be a valid 10-character PAN or FORM_60'),
  ckycNumber: z.string().trim().regex(CkycRegex, 'CKYC must be 14 digits').optional().or(z.literal('')),
  pepDeclared: z.boolean().default(false),
  dpdpConsent: z.literal(true, {
    errorMap: () => ({ message: 'DPDP Act 2023 explicit customer consent is mandatory' })
  }),
  branchCode: z.string().regex(BranchCodeRegex, 'Branch SOL code must be 4 digits').default('2020'),
  accountType: z.enum(AccountTypeValues),
  schemeCode: z.string().trim().min(2).max(30),
  modeOfOperation: z.enum(ModeOfOperationValues).default('SELF'),
  openingDate: PastOrTodayDateSchema,
  legacyAccountNumber: z.string().trim().regex(LegacyAccountRegex, 'Legacy account number must be 6-16 digits').optional().or(z.literal('')),
  loanPurpose: z.string().trim().min(2).max(100).optional(),
  loanPrincipal: z.number().finite().positive().max(10000000).optional(),
  interestRatePercent: z.number().finite().min(0.1).max(36).optional(),
  tenureMonths: z.number().int().min(1).max(360).optional(),
  nominee: AccountNomineeSchema
}).superRefine((val, ctx) => {
  if (val.accountType === 'LOAN') {
    if (!val.loanPrincipal || val.loanPrincipal <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loanPrincipal'], message: 'Loan principal must be greater than zero' });
    }
    if (!val.tenureMonths || val.tenureMonths <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tenureMonths'], message: 'Loan tenure (months) must be greater than zero' });
    }
  }
});

export type AccountOpeningInput = z.infer<typeof AccountOpeningSchema>;

// 3. Cheque Issuance Schema
export const IssueChequeSchema = z
  .object({
    chequeBookId: z.string().uuid().optional(),
    chequeNumber: z.string().trim().regex(ChequeNumberRegex, 'Cheque number must be 5 or 6 digits (zero-padded)'),
    customerId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    payeeName: z.string().trim().min(2).max(120).regex(LegalNameRegex, 'Payee name contains invalid characters'),
    issuedDate: ValidCalendarDateSchema,
    amount: z.number().finite().positive('Cheque amount must be positive').max(5000000, 'Amount exceeds single-cheque limit'),
    purpose: z.enum(ChequePurposeValues),
    chequeType: z.enum(ChequeTypeValues).default('ACCOUNT_PAYEE'),
    notes: z.string().trim().max(300).optional()
  })
  .superRefine((val, ctx) => {
    if (val.chequeType === 'BEARER' && val.amount > 10000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chequeType'],
        message: 'Income Tax & RBI Safety: Cheques above ₹10,000 must be ACCOUNT_PAYEE (crossed)'
      });
    }
  });

export type IssueChequeInput = z.infer<typeof IssueChequeSchema>;

// 4. Fixed Deposit Schema
export const CreateFixedDepositSchema = z.object({
  accountId: z.string().uuid(),
  principalAmount: z.number().finite().min(1000, 'Minimum FD amount is ₹1,000').max(10000000),
  depositDate: ValidCalendarDateSchema,
  tenureMonths: z.number().int().min(1).max(120),
  roiPercent: z.number().finite().min(1).max(24),
  isSeniorCitizen: z.boolean().default(false),
  compoundingFrequency: z.enum(CompoundingFrequencyValues).default('QUARTERLY'),
  payoutMode: z.enum(FdPayoutModeValues).default('CUMULATIVE'),
  maturityInstruction: z.enum(FdMaturityInstructionValues).default('PAYOUT'),
  form15g15hSubmitted: z.boolean().default(false)
});

// 5. Recurring Deposit Schema
export const CreateRecurringDepositSchema = z.object({
  accountId: z.string().uuid(),
  monthlyInstallment: z.number().finite().min(100, 'Minimum RD installment is ₹100').max(500000),
  tenureMonths: z.number().int().min(6).max(120),
  roiPercent: z.number().finite().min(1).max(24),
  openingDate: ValidCalendarDateSchema,
  dueDayOfMonth: z.number().int().min(1).max(28).default(10)
});

// 6. Loan Guarantor Schema
export const LoanGuarantorSchema = z.object({
  loanAccountId: z.string().uuid(),
  guarantorCustomerId: z.string().uuid().optional(),
  fullName: z.string().trim().min(2).max(120).regex(LegalNameRegex),
  mobileNumber: z.string().regex(IndianMobileRegex),
  relationship: z.string().trim().min(2).max(50),
  addressLine: z.string().trim().min(5).max(300).optional(),
  dpdpConsent: z.literal(true)
});

// 7. Pigmy Account & Daily Collection Schemas
export const CreatePigmyAccountSchema = z.object({
  accountId: z.string().uuid(),
  assignedAgentUserId: z.string().uuid().optional(),
  expectedDailyAmount: z.number().finite().min(10, 'Minimum daily Pigmy amount is ₹10').max(50000),
  tenureMonths: z.number().int().min(6).max(60).default(12),
  roiPercent: z.number().finite().min(0).max(15).default(4.0),
  openingDate: ValidCalendarDateSchema
});

export const RecordPigmyCollectionSchema = z.object({
  pigmyAccountId: z.string().uuid(),
  collectionDate: PastOrTodayDateSchema,
  amount: z.number().finite().min(0, 'Amount cannot be negative').max(200000, 'Exceeds Section 269ST ₹2,00,000 daily cash limit'),
  paymentMode: z.enum(['CASH', 'UPI']).default('CASH'),
  offlineClientId: z.string().trim().max(64).optional()
});

// 8. Safe Banking Calculations (Rounded to 2 decimals)
export function roundInr(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Adds N months to an ISO YYYY-MM-DD date, clamping to the last day of the target month
 * (e.g. 2022-01-31 + 3m = 2022-04-30, 2026-01-31 + 1m = 2026-02-28).
 */
export function addMonthsClamped(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetTotalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonthIndex = targetTotalMonths % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Computes RBI 3-month cheque expiry date from issued date (YYYY-MM-DD).
 */
export function computeChequeExpiryDate(issuedDateIso: string): string {
  return addMonthsClamped(issuedDateIso, 3);
}

/**
 * Calculates Fixed Deposit interest and maturity payable.
 */
export function calculateFdMaturity(
  principal: number,
  roiPercent: number,
  tenureMonths: number,
  compounding: (typeof CompoundingFrequencyValues)[number] = 'QUARTERLY'
): { expectedInterest: number; totalPayable: number } {
  const years = tenureMonths / 12;
  const r = roiPercent / 100;
  let total = principal;

  if (compounding === 'SIMPLE') {
    total = principal * (1 + r * years);
  } else {
    const nMap: Record<string, number> = {
      MONTHLY: 12,
      QUARTERLY: 4,
      HALF_YEARLY: 2,
      YEARLY: 1
    };
    const n = nMap[compounding] ?? 4;
    total = principal * Math.pow(1 + r / n, n * years);
  }

  const totalPayable = roundInr(total);
  const expectedInterest = roundInr(totalPayable - principal);
  return { expectedInterest, totalPayable };
}

/**
 * Calculates Recurring Deposit maturity using standard quarterly compounding.
 */
export function calculateRdMaturity(
  monthlyInstallment: number,
  roiPercent: number,
  tenureMonths: number
): { totalPrincipal: number; interestEarned: number; maturityValue: number } {
  const quarterlyRate = roiPercent / 400;
  let maturity = 0;

  for (let m = tenureMonths; m >= 1; m--) {
    const quartersRemaining = m / 3;
    maturity += monthlyInstallment * Math.pow(1 + quarterlyRate, quartersRemaining);
  }

  const totalPrincipal = roundInr(monthlyInstallment * tenureMonths);
  const maturityValue = roundInr(maturity);
  const interestEarned = roundInr(maturityValue - totalPrincipal);
  return { totalPrincipal, interestEarned, maturityValue };
}
