'use client';

import React, { useState, useEffect } from 'react';
import {
  AccountOpeningSchema,
  AccountTypeValues,
  AadhaarMaskRegex,
  Gender,
  ModeOfOperationValues,
  normalizeTitleCase,
  sanitizeDigits,
  sanitizeLegalName,
  sanitizePhoneInput,
  isValidMobile
} from '@nbfc/shared';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Search,
  ShieldCheck,
  UserCheck,
  X,
  AlertTriangle
} from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const STEPS = [
  '1. Identity & Address',
  '2. KYC & Tax IDs',
  '3. Account & Product',
  '4. Nominee & Consent',
  '5. Review & Submit'
];

const getWizardDraftKey = () => {
  if (typeof window === 'undefined') return 'ggy_account_wizard_draft_v1';
  try {
    const raw = localStorage.getItem('nbfc_user');
    const parsed = raw ? JSON.parse(raw) : null;
    const staff = parsed?.staffNumber || parsed?.username || 'anon';
    return `ggy_account_wizard_draft_v1_${String(staff).replace(/[^a-zA-Z0-9_-]/g, '')}`;
  } catch {
    return 'ggy_account_wizard_draft_v1';
  }
};

const getInitialWizardForm = () => ({
  firstName: '',
  middleName: '',
  lastName: '',
  fatherOrSpouseName: '',
  dob: '1990-01-01',
  gender: Gender.FEMALE,
  mobileNumber: '',
  alternatePhone: '',
  email: '',
  occupation: 'Dairy Farming',
  annualHouseholdIncome: 180000,
  addressLine: '',
  villageTaluk: '',
  district: '',
  state: '',
  pincode: '',
  maskedAadhaar: '',
  panOrForm60: 'FORM_60',
  ckycNumber: '',
  pepDeclared: false,
  dpdpConsent: true,
  branchCode: '2020',
  accountType: 'LOAN' as (typeof AccountTypeValues)[number],
  schemeCode: 'LOAN_STD',
  modeOfOperation: 'SELF' as (typeof ModeOfOperationValues)[number],
  openingDate: new Date().toISOString().slice(0, 10),
  legacyAccountNumber: '',
  loanPurpose: 'Micro-Enterprise Facility',
  loanPrincipal: 25000,
  interestRatePercent: 14,
  tenureMonths: 12,
  nomineeOptOut: false,
  nomineeName: '',
  relationship: 'Spouse',
  nomineeDob: '1988-01-01',
  guardianName: '',
  guardianRelationship: 'Parent'
});

export default function AccountOpeningWizardModal({ isOpen, onClose, onSuccess }: Props) {
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = React.useRef(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [existingCif, setExistingCif] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [draftRestored, setDraftRestored] = useState(false);
  const [productPerms, setProductPerms] = useState({
    enableSavingsAccounts: false,
    enableFixedDeposits: false,
    enableRecurringDeposits: false
  });

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/config', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.config) {
          const nextPerms = {
            enableSavingsAccounts: d.config.enableSavingsAccounts === true,
            enableFixedDeposits: d.config.enableFixedDeposits === true,
            enableRecurringDeposits: d.config.enableRecurringDeposits === true
          };
          setProductPerms(nextPerms);
          setForm((prev) => {
            const blocked =
              (prev.accountType === 'SAVINGS' && !nextPerms.enableSavingsAccounts) ||
              (prev.accountType === 'FD' && !nextPerms.enableFixedDeposits) ||
              (prev.accountType === 'RD' && !nextPerms.enableRecurringDeposits);
            return blocked ? { ...prev, accountType: 'LOAN' } : prev;
          });
        }
      })
      .catch(() => {});
  }, [isOpen]);

  const [form, setForm] = useState(getInitialWizardForm);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(getWizardDraftKey());
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          setForm((prev) => ({ ...prev, ...parsed }));
          setDraftRestored(true);
        }
      }
    } catch {}
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    try {
      localStorage.setItem(getWizardDraftKey(), JSON.stringify(form));
    } catch {}
  }, [form, isOpen]);

  const handleClearDraft = () => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(getWizardDraftKey());
      } catch {}
    }
    setForm(getInitialWizardForm());
    setStep(0);
    setExistingCif(null);
    setErrorMsg('');
    setDraftRestored(false);
  };

  const lookupAbortRef = React.useRef<AbortController | null>(null);
  const lookupLockRef = React.useRef(false);

  const handleClose = () => {
    lookupAbortRef.current?.abort();
    lookupLockRef.current = false;
    setLookupLoading(false);
    setSubmitting(false);
    submitLockRef.current = false;
    setStep(0);
    setErrorMsg('');
    setExistingCif(null);
    onClose();
  };

  if (!isOpen) return null;

  const isNomineeMinor = (() => {
    if (!form.nomineeDob) return false;
    const dob = new Date(form.nomineeDob);
    const now = new Date();
    let age = now.getUTCFullYear() - dob.getUTCFullYear();
    const m = now.getUTCMonth() - dob.getUTCMonth();
    if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
    return age < 18;
  })();

  const handleCifLookup = async () => {
    if (lookupLockRef.current) return;
    setErrorMsg('');
    if (!isValidMobile(form.mobileNumber)) {
      setErrorMsg('Enter a valid 10-digit Indian mobile number (starting with 6-9) to check existing CIF.');
      return;
    }
    lookupLockRef.current = true;
    lookupAbortRef.current?.abort();
    const ctrl = new AbortController();
    lookupAbortRef.current = ctrl;
    setLookupLoading(true);
    try {
      const res = await fetch(`/api/accounts/lookup?phone=${form.mobileNumber}`, { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (data.success && data.found && data.customer) {
        const c = data.customer;
        setExistingCif(c.cif_number);
        setForm((prev) => ({
          ...prev,
          firstName: c.first_name || c.full_name?.split(' ')[0] || prev.firstName,
          middleName: c.middle_name || '',
          lastName: c.last_name || c.full_name?.split(' ').slice(-1)[0] || prev.lastName,
          fatherOrSpouseName: c.father_or_spouse_name || prev.fatherOrSpouseName,
          dob: c.dob || prev.dob,
          gender: (c.gender as Gender) || prev.gender,
          email: c.email || '',
          occupation: c.occupation || prev.occupation,
          annualHouseholdIncome: Number(c.annual_household_income || prev.annualHouseholdIncome),
          addressLine: c.address_line || prev.addressLine,
          villageTaluk: c.village_taluk || prev.villageTaluk,
          district: c.district || prev.district,
          state: c.state || prev.state,
          pincode: c.pincode || prev.pincode,
          panOrForm60: c.pan_or_form60 || prev.panOrForm60,
          ckycNumber: c.ckyc_number || ''
        }));
      } else {
        setExistingCif(null);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Unable to check existing CIF right now.');
    } finally {
      lookupLockRef.current = false;
      setLookupLoading(false);
    }
  };

  const buildPayload = () => ({
    firstName: normalizeTitleCase(form.firstName),
    middleName: form.middleName ? normalizeTitleCase(form.middleName) : '',
    lastName: normalizeTitleCase(form.lastName),
    fatherOrSpouseName: normalizeTitleCase(form.fatherOrSpouseName),
    dob: form.dob,
    gender: form.gender,
    mobileNumber: form.mobileNumber,
    alternatePhone: form.alternatePhone,
    email: form.email,
    occupation: form.occupation,
    annualHouseholdIncome: Number(form.annualHouseholdIncome),
    addressLine: form.addressLine.trim(),
    villageTaluk: form.villageTaluk.trim(),
    district: form.district.trim(),
    state: form.state.trim(),
    pincode: form.pincode.trim(),
    panOrForm60: form.panOrForm60.trim().toUpperCase(),
    ckycNumber: form.ckycNumber.trim(),
    pepDeclared: form.pepDeclared,
    dpdpConsent: form.dpdpConsent as true,
    branchCode: form.branchCode,
    accountType: form.accountType,
    schemeCode: form.schemeCode,
    modeOfOperation: form.modeOfOperation,
    openingDate: form.openingDate,
    legacyAccountNumber: form.legacyAccountNumber,
    ...(form.accountType === 'LOAN'
      ? {
          loanPurpose: form.loanPurpose.trim() || 'Micro-Enterprise Facility',
          loanPrincipal: Number(form.loanPrincipal),
          interestRatePercent: Number(form.interestRatePercent),
          tenureMonths: Number(form.tenureMonths)
        }
      : {}),
    nominee: {
      nomineeOptOut: form.nomineeOptOut,
      nomineeName: form.nomineeOptOut ? '' : normalizeTitleCase(form.nomineeName),
      relationship: form.nomineeOptOut ? '' : form.relationship,
      nomineeDob: form.nomineeOptOut ? '' : form.nomineeDob,
      guardianName: form.nomineeOptOut ? '' : normalizeTitleCase(form.guardianName),
      guardianRelationship: form.nomineeOptOut ? '' : form.guardianRelationship
    }
  });

  const validateStep = (targetStep: number): string | null => {
    if (targetStep === 0) {
      if (!isValidMobile(form.mobileNumber)) return 'Enter a valid 10-digit Indian mobile number starting with 6-9.';
      if (!form.firstName.trim()) return 'First Name is required.';
      if (form.fatherOrSpouseName.trim().length < 2) return 'Father / Spouse Name must be at least 2 characters.';
      if (!form.dob) return 'Date of Birth is required.';
      if (form.addressLine.trim().length < 5) return 'Residential / Village Address must be at least 5 characters.';
      if (form.villageTaluk.trim().length < 2) return 'Village / Taluk is required.';
      if (form.district.trim().length < 2) return 'District is required.';
      if (form.state.trim().length < 2) return 'State is required.';
      if (!/^\d{6}$/.test(form.pincode.trim())) return 'Enter a valid 6-digit Indian PIN code.';
    }
    if (targetStep === 1) {
      let masked = form.maskedAadhaar.trim();
      if (/^\d{12}$/.test(masked)) masked = `XXXX-XXXX-${masked.slice(-4)}`;
      if (masked && !AadhaarMaskRegex.test(masked)) {
        return 'Aadhaar must be formatted as XXXX-XXXX-1234 (or 12 digits which will be auto-masked).';
      }
      if (!form.panOrForm60.trim()) return 'PAN or FORM_60 is required.';
    }
    if (targetStep === 2) {
      if (!form.schemeCode.trim()) return 'Scheme code is required.';
      if (!form.openingDate) return 'Account opening date is required.';
      if (form.accountType === 'LOAN') {
        if (!Number(form.loanPrincipal) || Number(form.loanPrincipal) <= 0) {
          return 'Loan Principal must be greater than zero.';
        }
        if (!Number(form.tenureMonths) || Number(form.tenureMonths) <= 0) {
          return 'Loan Tenure (months) must be greater than zero.';
        }
        if (!Number(form.interestRatePercent) || Number(form.interestRatePercent) <= 0) {
          return 'Interest Rate (% p.a.) must be greater than zero.';
        }
      }
    }
    if (targetStep === 3) {
      if (!form.nomineeOptOut) {
        if (form.nomineeName.trim().length < 2) return 'Nominee Name is required (or check Opt Out).';
        if (!form.relationship.trim()) return 'Nominee Relationship is required.';
        if (!form.nomineeDob) return 'Nominee Date of Birth is required.';
        if (isNomineeMinor && form.guardianName.trim().length < 2) {
          return 'Guardian Name is mandatory for minor nominees.';
        }
      }
      if (!form.dpdpConsent) return 'DPDP Act 2023 explicit customer consent is mandatory.';
    }
    return null;
  };

  const handleNextStep = () => {
    const err = validateStep(step);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setErrorMsg('');
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const handleStepSelect = (targetIdx: number) => {
    if (targetIdx <= step) {
      setErrorMsg('');
      setStep(targetIdx);
      return;
    }
    for (let s = step; s < targetIdx; s++) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        setErrorMsg(err);
        return;
      }
    }
    setErrorMsg('');
    setStep(targetIdx);
  };

  const handleSubmit = async () => {
    if (submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setErrorMsg('');

    let maskedAadhaar = form.maskedAadhaar.trim();
    if (/^\d{12}$/.test(maskedAadhaar)) {
      maskedAadhaar = `XXXX-XXXX-${maskedAadhaar.slice(-4)}`;
    }
    if (maskedAadhaar && !AadhaarMaskRegex.test(maskedAadhaar)) {
      submitLockRef.current = false;
      setErrorMsg('Aadhaar must be formatted as XXXX-XXXX-1234 (or 12 digits which will be auto-masked).');
      return;
    }

    const payload = buildPayload();
    const check = AccountOpeningSchema.safeParse(payload);
    if (!check.success) {
      submitLockRef.current = false;
      const issue = check.error.issues[0];
      setErrorMsg(`${issue.path.join('.')}: ${issue.message}`);
      return;
    }

    let activeMaker = '202010';
    try {
      const raw = localStorage.getItem('nbfc_staff_session');
      if (raw) {
        const s = JSON.parse(raw);
        if (s.staffNumber) activeMaker = s.staffNumber;
      }
    } catch {}

    setSubmitting(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          action: 'OPEN_STANDARD_ACCOUNT',
          payload,
          maskedAadhaar,
          makerId: activeMaker
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || 'Account opening submission failed.');
        return;
      }
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem(getWizardDraftKey());
        } catch {}
      }
      setDraftRestored(false);
      setStep(0);
      setExistingCif(null);
      setForm(getInitialWizardForm());
      onSuccess(data.message || 'Account submitted for Checker approval.');
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.name === 'AbortError'
          ? 'Request timed out on slow network. Check Accounts list before retrying to avoid duplicates.'
          : err?.message || 'Network error while submitting account opening.'
      );
    } finally {
      clearTimeout(timer);
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-4 backdrop-blur-sm">
      <div className="max-h-[94vh] w-full max-w-3xl overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">Standard Account Opening Wizard (Maker)</h2>
              {draftRestored && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  Draft Auto-Saved
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] sm:text-xs text-slate-600">RBI KYC, CIF Deduplication, Mandatory Nominee &amp; Four-Eyes Submission</p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleClearDraft}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Clear Draft
            </button>
            <button onClick={handleClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200" aria-label="Close">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Stepper: Mobile-first compact bar + Desktop 5-col grid */}
        <div className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="sm:hidden space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>Step {step + 1} of {STEPS.length}</span>
              <span className="text-amber-700 truncate max-w-[65%]">{STEPS[step].replace(/^\d+\.\s*/, '')}</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {STEPS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => handleStepSelect(idx)}
                  className={`min-h-[36px] rounded-lg text-xs font-bold transition ${
                    idx === step
                      ? 'bg-amber-600 text-white shadow-xs'
                      : idx < step
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          </div>
          <div className="hidden sm:grid sm:grid-cols-5 gap-1">
            {STEPS.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => handleStepSelect(idx)}
                className={`rounded-lg px-2 py-1.5 text-left text-xs font-semibold transition ${
                  idx === step
                    ? 'bg-amber-600 text-white'
                    : idx < step
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {existingCif && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800">
              <UserCheck className="h-4 w-4 shrink-0" />
              <span>Existing Customer CIF Found: <strong>{existingCif}</strong>. New account will link to this CIF (1 CIF : Many Accounts).</span>
            </div>
          )}

          {/* STEP 0: Identity & Address */}
          {step === 0 && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end gap-2 rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                <div className="flex-1 min-w-0">
                  <label className="block text-xs font-semibold text-slate-700">Mobile Number (10-digit Lookup / Deduplication)*</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.mobileNumber}
                    onChange={(e) => setForm({ ...form, mobileNumber: sanitizePhoneInput(e.target.value) })}
                    placeholder="9845012345"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCifLookup}
                  disabled={lookupLoading}
                  className="inline-flex w-full sm:w-auto justify-center items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 sm:py-2 text-sm font-semibold text-white hover:bg-slate-800 shrink-0"
                >
                  <Search className="h-4 w-4" />
                  {lookupLoading ? 'Checking...' : 'Check CIF'}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">First Name*</label>
                  <input
                    type="text"
                    value={form.firstName}
                    onChange={(e) => setForm({ ...form, firstName: sanitizeLegalName(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Middle Name</label>
                  <input
                    type="text"
                    value={form.middleName}
                    onChange={(e) => setForm({ ...form, middleName: sanitizeLegalName(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Last Name (Optional)</label>
                  <input
                    type="text"
                    value={form.lastName}
                    onChange={(e) => setForm({ ...form, lastName: sanitizeLegalName(e.target.value) })}
                    placeholder="Leave blank if single name"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Father / Spouse Name*</label>
                  <input
                    type="text"
                    value={form.fatherOrSpouseName}
                    onChange={(e) => setForm({ ...form, fatherOrSpouseName: sanitizeLegalName(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Date of Birth*</label>
                  <input
                    type="date"
                    value={form.dob}
                    onChange={(e) => setForm({ ...form, dob: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Gender*</label>
                  <select
                    value={form.gender}
                    onChange={(e) => setForm({ ...form, gender: e.target.value as Gender })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value={Gender.FEMALE}>Female</option>
                    <option value={Gender.MALE}>Male</option>
                    <option value={Gender.OTHER}>Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Occupation*</label>
                  <input
                    type="text"
                    value={form.occupation}
                    onChange={(e) => setForm({ ...form, occupation: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Annual Household Income (₹)*</label>
                  <input
                    type="number"
                    value={form.annualHouseholdIncome}
                    onChange={(e) => setForm({ ...form, annualHouseholdIncome: Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Full Address (House / Street)*</label>
                <input
                  type="text"
                  value={form.addressLine}
                  onChange={(e) => setForm({ ...form, addressLine: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Village / Taluk*</label>
                  <input
                    type="text"
                    value={form.villageTaluk}
                    onChange={(e) => setForm({ ...form, villageTaluk: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">District*</label>
                  <input
                    type="text"
                    value={form.district}
                    onChange={(e) => setForm({ ...form, district: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">State*</label>
                  <input
                    type="text"
                    value={form.state}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Pincode*</label>
                  <input
                    type="text"
                    value={form.pincode}
                    onChange={(e) => setForm({ ...form, pincode: sanitizeDigits(e.target.value, 6) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 1: KYC & Tax IDs */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Masked Aadhaar (UIDAI Compliant: XXXX-XXXX-1234)</label>
                <input
                  type="text"
                  value={form.maskedAadhaar}
                  onChange={(e) => setForm({ ...form, maskedAadhaar: e.target.value })}
                  placeholder="XXXX-XXXX-1234"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">PAN Number or FORM_60*</label>
                  <div className="mt-1 flex gap-2">
                    <input
                      type="text"
                      value={form.panOrForm60}
                      onChange={(e) => setForm({ ...form, panOrForm60: e.target.value.toUpperCase() })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, panOrForm60: 'FORM_60' })}
                      className="rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                    >
                      Form 60
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">14-Digit CKYC Number (Optional)</label>
                  <input
                    type="text"
                    value={form.ckycNumber}
                    onChange={(e) => setForm({ ...form, ckycNumber: sanitizeDigits(e.target.value, 14) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm">
                <input
                  type="checkbox"
                  checked={form.pepDeclared}
                  onChange={(e) => setForm({ ...form, pepDeclared: e.target.checked })}
                />
                <span>Applicant is a Politically Exposed Person (PEP) under RBI KYC Master Direction</span>
              </label>
            </div>
          )}

          {/* STEP 2: Account & Product */}
          {step === 2 && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Branch SOL Code*</label>
                <input
                  type="text"
                  value={form.branchCode}
                  onChange={(e) => setForm({ ...form, branchCode: sanitizeDigits(e.target.value, 4) })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Account Type*</label>
                <select
                  value={form.accountType}
                  onChange={(e) => setForm({ ...form, accountType: e.target.value as any })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {AccountTypeValues.filter((t) => {
                    if (t === 'SAVINGS' && !productPerms.enableSavingsAccounts) return false;
                    if (t === 'FD' && !productPerms.enableFixedDeposits) return false;
                    if (t === 'RD' && !productPerms.enableRecurringDeposits) return false;
                    return true;
                  }).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  Savings, FD &amp; RD are disabled by default under RBI Act Sec 45S / BUDS Act 2019 until enabled in IT Admin.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Scheme Code*</label>
                <input
                  type="text"
                  value={form.schemeCode}
                  onChange={(e) => setForm({ ...form, schemeCode: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Mode of Operation*</label>
                <select
                  value={form.modeOfOperation}
                  onChange={(e) => setForm({ ...form, modeOfOperation: e.target.value as any })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {ModeOfOperationValues.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">A/C Opening Date*</label>
                <input
                  type="date"
                  value={form.openingDate}
                  onChange={(e) => setForm({ ...form, openingDate: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Legacy Account No (Optional, e.g. 202100001)</label>
                <input
                  type="text"
                  value={form.legacyAccountNumber}
                  onChange={(e) => setForm({ ...form, legacyAccountNumber: sanitizeDigits(e.target.value, 16) })}
                  placeholder="202100001"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              {form.accountType === 'LOAN' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Loan Purpose*</label>
                    <input
                      type="text"
                      value={form.loanPurpose}
                      onChange={(e) => setForm({ ...form, loanPurpose: e.target.value })}
                      placeholder="Micro-Enterprise Facility"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Loan Principal (₹)*</label>
                    <input
                      type="number"
                      min={1}
                      max={10000000}
                      value={form.loanPrincipal}
                      onChange={(e) => setForm({ ...form, loanPrincipal: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Interest Rate (% p.a.)*</label>
                    <input
                      type="number"
                      min={0.1}
                      max={36}
                      step="0.1"
                      value={form.interestRatePercent}
                      onChange={(e) => setForm({ ...form, interestRatePercent: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Tenure (Months)*</label>
                    <input
                      type="number"
                      min={1}
                      max={360}
                      value={form.tenureMonths}
                      onChange={(e) => setForm({ ...form, tenureMonths: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 3: Nominee & Consent */}
          {step === 3 && (
            <div className="space-y-4">
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={form.nomineeOptOut}
                  onChange={(e) => setForm({ ...form, nomineeOptOut: e.target.checked })}
                />
                <span>Customer explicitly opts out of Nominee registration (recorded for RBI audit)</span>
              </label>

              {!form.nomineeOptOut && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Nominee Full Name*</label>
                    <input
                      type="text"
                      value={form.nomineeName}
                      onChange={(e) => setForm({ ...form, nomineeName: sanitizeLegalName(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Relationship*</label>
                    <input
                      type="text"
                      value={form.relationship}
                      onChange={(e) => setForm({ ...form, relationship: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Nominee DOB</label>
                    <input
                      type="date"
                      value={form.nomineeDob}
                      onChange={(e) => setForm({ ...form, nomineeDob: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              )}

              {!form.nomineeOptOut && isNomineeMinor && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-amber-900">Guardian Full Name (Mandatory for Minor)*</label>
                    <input
                      type="text"
                      value={form.guardianName}
                      onChange={(e) => setForm({ ...form, guardianName: sanitizeLegalName(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-amber-900">Guardian Relationship</label>
                    <input
                      type="text"
                      value={form.guardianRelationship}
                      onChange={(e) => setForm({ ...form, guardianRelationship: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <input
                  type="checkbox"
                  checked={form.dpdpConsent}
                  onChange={(e) => setForm({ ...form, dpdpConsent: e.target.checked })}
                  className="mt-0.5"
                />
                <span>DPDP Act 2023 Compliance: Explicit customer consent obtained for KYC verification, core banking ledger processing, and statutory credit/regulatory reporting.</span>
              </label>
            </div>
          )}

          {/* STEP 4: Review & Submit */}
          {step === 4 && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
                <span>Ready for Checker Four-Eyes Approval</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div><span className="text-slate-500">Full Name:</span> <strong>{[normalizeTitleCase(form.firstName), normalizeTitleCase(form.middleName), normalizeTitleCase(form.lastName)].filter(Boolean).join(' ')}</strong></div>
                <div><span className="text-slate-500">Mobile:</span> <strong>{form.mobileNumber}</strong></div>
                <div><span className="text-slate-500">Account Type:</span> <strong>{form.accountType} ({form.schemeCode})</strong></div>
                <div><span className="text-slate-500">Branch / Date:</span> <strong>SOL {form.branchCode} | {form.openingDate}</strong></div>
                <div><span className="text-slate-500">PAN / Form 60:</span> <strong>{form.panOrForm60}</strong></div>
                <div><span className="text-slate-500">Nominee:</span> <strong>{form.nomineeOptOut ? 'Opted Out' : `${normalizeTitleCase(form.nomineeName)} (${form.relationship})`}</strong></div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </button>
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={handleNextStep}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Submitting...' : 'Submit for Checker Approval'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
