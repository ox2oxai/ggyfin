/**
 * Centralized Regulatory & Security Input Validation Engine
 * Enforces RBI, UIDAI, TRAI, and OWASP boundary validation standards
 * across both client-side UI and server-side Fastify controllers.
 */

import { getIndianIsoDate } from './timezone.js';

// 1. Regex Specifications
export const IndianMobileRegex = /^[6-9]\d{9}$/;
export const IndianPanRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const IndianPincodeRegex = /^[1-9][0-9]{5}$/;
export const StrictEmailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
export const LegalNameRegex = /^[a-zA-Z\s.'-]+$/;
export const UsernameRegex = /^[a-zA-Z0-9_-]{3,30}$/;
export const PasswordPolicyRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_-])[A-Za-z\d@$!%*?&#^()_-]{8,128}$/;
export const AadhaarMaskRegex = /^XXXX-XXXX-\d{4}$/;
export const AadhaarStrictRegex = /^(\d{12}|[X\d]{4}-[X\d]{4}-\d{4})$/;
export const BranchCodeRegex = /^\d{4}$/; // Single branch code: 2020
export const ChequeNumberRegex = /^\d{5,6}$/; // Zero-padded 5-6 digit CTS cheque leaf
export const IfscRegex = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const LegacyAccountRegex = /^\d{6,16}$/;
export const CkycRegex = /^\d{14}$/;
export const IsoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

// 2. Client-Side Keystroke & Input Sanitizers
export function sanitizeDigits(input: string, maxLen?: number): string {
  const digits = (input || '').replace(/\D/g, '');
  return typeof maxLen === 'number' ? digits.slice(0, maxLen) : digits;
}

export function sanitizePhoneInput(input: string): string {
  return sanitizeDigits(input, 10);
}

export function sanitizeUsername(input: string): string {
  return (input || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
}

export function sanitizeLegalName(input: string): string {
  // Strip any HTML tags completely, then preserve legitimate name characters (letters, spaces, dots, single quotes, hyphens)
  const noTags = (input || '').replace(/<[^>]*>?/gm, '');
  return noTags.replace(/[^a-zA-Z\s.'-]/g, '').slice(0, 70);
}

export function normalizeTitleCase(input: string): string {
  return sanitizeLegalName(input)
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/(^|[\s.'-])([a-z])/g, (_, sep, ch) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Validates that an ISO YYYY-MM-DD string is a real calendar date (no 2026-02-30 or 2026-99-99).
 */
export function isValidCalendarDate(iso: string): boolean {
  if (!IsoDateRegex.test((iso || '').trim())) return false;
  const [y, m, d] = iso.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isPastOrTodayDate(iso: string): boolean {
  if (!isValidCalendarDate(iso)) return false;
  const todayIso = getIndianIsoDate();
  return iso <= todayIso;
}

export function sanitizeChequeNumber(input: string): string {
  return sanitizeDigits(input, 6);
}

export function isValidChequeNumber(val: string): boolean {
  return ChequeNumberRegex.test((val || '').trim());
}

export function isValidIfsc(val: string): boolean {
  return IfscRegex.test((val || '').trim().toUpperCase());
}

export function isValidPanOrForm60(val: string): boolean {
  const normalized = (val || '').trim().toUpperCase();
  return normalized === 'FORM_60' || IndianPanRegex.test(normalized);
}

// 3. Predicate Validators
export function isValidMobile(phone: string): boolean {
  return IndianMobileRegex.test((phone || '').trim());
}

export function isValidEmail(email: string): boolean {
  const trimmed = (email || '').trim();
  return trimmed.length >= 5 && trimmed.length <= 254 && StrictEmailRegex.test(trimmed);
}

export function isValidLegalName(name: string): boolean {
  const trimmed = (name || '').trim();
  return trimmed.length >= 2 && trimmed.length <= 70 && LegalNameRegex.test(trimmed);
}

export function isValidUsername(username: string): boolean {
  const trimmed = (username || '').trim();
  return trimmed.length >= 3 && trimmed.length <= 30 && UsernameRegex.test(trimmed);
}

export function isValidAadhaarInput(val: string): boolean {
  return AadhaarStrictRegex.test((val || '').trim());
}

/**
 * Statutory Section 269ST Income Tax Act Validator
 * Cash collections cannot exceed ₹2,00,000 per borrower per day.
 */
export function isValidCashCollectionAmount(amount: number): boolean {
  return typeof amount === 'number' && !isNaN(amount) && amount > 0 && amount <= 200000;
}

/**
 * NPCI UPI Collection Amount Validator
 * Standard UPI micro-repayment ceiling of ₹1,00,000 per transaction.
 */
export function isValidUpiCollectionAmount(amount: number): boolean {
  return typeof amount === 'number' && !isNaN(amount) && amount > 0 && amount <= 100000;
}

/**
 * Bank UPI 12-Digit Unique Transaction Reference (UTR) Validator
 */
export function isValidUtr(utr: string): boolean {
  return /^\d{12}$/.test((utr || '').trim());
}

/**
 * Pure-Numeric Employee Numbering Engine
 * Branch code: 2020
 * First 10 numbers reserved (202000 to 202009)
 * First assigned employee number: 202010
 * Monotonic sequence: 202011, 202012, etc. (no characters, no hyphens, no spaces)
 */
export function generateNextEmployeeNumber(
  existingNumbers: Array<string | undefined | null>,
  branchCode: string = '2020'
): string {
  const branch = /^\d+$/.test(branchCode) ? branchCode : '2020';
  const minEmp = parseInt(`${branch}10`, 10); // 202010
  let maxNum = minEmp - 1; // 202009

  for (const num of existingNumbers) {
    if (!num) continue;
    const digits = num.replace(/\D/g, '');
    const parsed = parseInt(digits, 10);
    if (!isNaN(parsed) && digits.startsWith(branch) && parsed >= minEmp) {
      if (parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }

  return String(maxNum + 1);
}

const ONES = ["","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
const TENS = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];

function twoDigitWords(n: number): string {
  if (n === 0) return "";
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  return u === 0 ? TENS[t] : TENS[t] + " " + ONES[u];
}

function threeDigitWords(n: number): string {
  if (n === 0) return "";
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(ONES[h] + " Hundred");
  if (rem > 0) parts.push(twoDigitWords(rem));
  return parts.join(" ");
}

/**
 * Converts a numeric INR amount into Indian English words (Crore / Lakh / Thousand).
 */
export function amountToIndianWords(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return "Zero Rupees Only";
  }
  const roundedPaise = Math.round(amount * 100);
  const rupees = Math.floor(roundedPaise / 100);
  const paise = roundedPaise % 100;
  if (rupees === 0 && paise === 0) return "Zero Rupees Only";
  const parts: string[] = [];
  if (rupees > 0) {
    const crore = Math.floor(rupees / 10000000);
    const lakh = Math.floor((rupees % 10000000) / 100000);
    const thousand = Math.floor((rupees % 100000) / 1000);
    const remainder = rupees % 1000;
    if (crore > 0) {
      parts.push((crore >= 100 ? amountToIndianWords(crore).replace(/ Rupees Only$/, "") : twoDigitWords(crore)) + " Crore");
    }
    if (lakh > 0) parts.push(twoDigitWords(lakh) + " Lakh");
    if (thousand > 0) parts.push(twoDigitWords(thousand) + " Thousand");
    if (remainder > 0) parts.push(threeDigitWords(remainder));
    parts.push(rupees === 1 ? "Rupee" : "Rupees");
  }
  if (paise > 0) {
    if (parts.length > 0) parts.push("and");
    parts.push(twoDigitWords(paise) + " " + (paise === 1 ? "Paisa" : "Paise"));
  }
  return parts.join(" ") + " Only";
}
