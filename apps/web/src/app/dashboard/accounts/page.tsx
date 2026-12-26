'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import { useFormDraft } from '../../../lib/use-form-draft';
import { DraftBanner } from '../../../components/DraftBanner';
import { useLanguage } from '../../../components/language-context';
import {
  generateCustomerId,
  generateCBSAccountNumber,
  sanitizePhoneInput,
  sanitizeLegalName,
  isValidMobile,
  isValidLegalName,
  isValidAadhaarInput
} from '@nbfc/shared';
import { recordAuditLog } from '../../../lib/audit';
import { parseJsonSafe } from '../../../lib/safe-fetch';
import {
  Users,
  PlusCircle,
  Search,
  CheckCircle2,
  AlertTriangle,
  Ban,
  FileCheck2,
  Download,
  Info,
  Shield,
  X,
  FileSpreadsheet,
  UserPlus,
  ExternalLink,
  IndianRupee,
  Landmark,
  BookOpen
} from 'lucide-react';
import AccountOpeningWizardModal from '../../../components/accounts/AccountOpeningWizardModal';
import LoanGuarantorModal from '../../../components/accounts/LoanGuarantorModal';

interface AccountRecord {
  id: string;
  customerId: string;
  accountNumber: string;
  borrowerName: string;
  maskedAadhaar: string;
  phone: string;
  taluk: string;
  product: string;
  principal: number;
  balance: number;
  interestRate: number;
  tenureMonths: number;
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
  makerId: string;
  checkerId?: string;
  disbursedAt?: string;
  closedAt?: string;
  suspensionReason?: string;
}

const INITIAL_ACCOUNTS: AccountRecord[] = [];

export default function AccountsPage() {
  const { lang } = useLanguage();
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [statusCounts, setStatusCounts] = useState<{ all: number; active: number; pendingApproval: number; closed: number } | null>(null);
  const [accountsError, setAccountsError] = useState('');
  const [expandedAccId, setExpandedAccId] = useState<string | null>(null);
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);

  React.useEffect(() => {
    if (!openActionMenuId) return;
    const close = () => setOpenActionMenuId(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [openActionMenuId]);
  const cursorStackRef = React.useRef<string[]>([]);
  const nextCursorRef = React.useRef<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const fetchAccounts = async (targetPage = page) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      setIsLoading(true);
      setAccountsError('');
      const qs = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
      const activeCursor = targetPage > 1 ? cursorStackRef.current[targetPage - 2] : null;
      if (activeCursor) qs.set('cursor', activeCursor);
      if (statusFilter && statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());
      const res = await fetch(`/api/accounts?${qs.toString()}`, { signal: ctrl.signal });
      const data = await parseJsonSafe(res);
      if (ctrl.signal.aborted) return;
      if (res.ok && data.success && Array.isArray(data.accounts)) {
        if (data.accounts.length === 0 && targetPage > 1 && data.pagination?.totalCount > 0) {
          setPage(Math.max(1, data.pagination.totalPages));
          return;
        }
        setAccounts(data.accounts);
        setPagination(data.pagination || null);
        nextCursorRef.current = data.nextCursor || null;
        if (data.statusCounts) setStatusCounts(data.statusCounts);
      } else {
        setAccountsError(data.message || `Failed to load CBS accounts (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setAccountsError('Network error loading CBS accounts. Please retry.');
      }
    } finally {
      if (!ctrl.signal.aborted) setIsLoading(false);
    }
  };

  const initialLoadRef = React.useRef(true);
  React.useEffect(() => {
    if (initialLoadRef.current) {
      initialLoadRef.current = false;
      fetchAccounts(page);
      return;
    }
    const delay = searchTerm ? 250 : 0;
    const timer = setTimeout(() => {
      fetchAccounts(page);
    }, delay);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [page, statusFilter, searchTerm]);

  // Modal states
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showWizardModal, setShowWizardModal] = useState(false);
  const [showGuarantorModal, setShowGuarantorModal] = useState(false);
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showNocModal, setShowNocModal] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<AccountRecord | null>(null);
  const [account360, setAccount360] = useState<AccountRecord | null>(null);
  const [copied360Acc, setCopied360Acc] = useState(false);
  const [productPerms, setProductPerms] = useState({ enableFixedDeposits: false, enableRecurringDeposits: false });

  React.useEffect(() => {
    let ctrl: AbortController | null = null;
    const loadPerms = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      fetch('/api/config', { cache: 'no-store', signal: ctrl.signal })
        .then((r) => r.json())
        .then((d) => {
          if (!ctrl?.signal.aborted && d.success && d.config) {
            setProductPerms({
              enableFixedDeposits: d.config.enableFixedDeposits === true,
              enableRecurringDeposits: d.config.enableRecurringDeposits === true
            });
          }
        })
        .catch(() => {});
    };
    loadPerms();
    window.addEventListener('nbfc_config_updated', loadPerms);
    return () => {
      ctrl?.abort();
      window.removeEventListener('nbfc_config_updated', loadPerms);
    };
  }, []);
  const [suspensionReason, setSuspensionReason] = useState('');
  const [closeError, setCloseError] = useState('');
  const [successToast, setSuccessToast] = useState('');

  // New Account Form State
  const [newBorrower, setNewBorrower] = useState({
    name: '',
    aadhaarMasked: '',
    phone: '',
    taluk: '',
    product: 'Dairy Development Micro-Loan',
    principal: 50000,
    interestRate: 14.5,
    tenureMonths: 12,
    dpdpConsent: true
  });
  const [placeSuggestions, setPlaceSuggestions] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [createError, setCreateError] = useState('');

  const defaultNewBorrower = {
    name: '', aadhaarMasked: '', phone: '', taluk: '', product: 'Dairy Development Micro-Loan', principal: 50000, interestRate: 14.5, tenureMonths: 12, dpdpConsent: true
  };
  const { hasRestoredDraft: hasNewAccDraft, lastSavedAt: newAccSavedAt, clearDraft: clearNewAccDraft } = useFormDraft({
    formKey: 'accounts_new_borrower',
    value: newBorrower,
    enabled: Boolean(newBorrower.name || newBorrower.phone || newBorrower.taluk || newBorrower.aadhaarMasked),
    onRestore: (d: any) => setNewBorrower((prev) => ({ ...prev, ...d }))
  });

  // Auto-populate existing customer KYC when valid 10-digit mobile is entered
  React.useEffect(() => {
    const clean = (newBorrower.phone || '').replace(/\D/g, '');
    if (!showCreateModal || !/^[6-9]\d{9}$/.test(clean) || newBorrower.name.trim().length > 0) return;
    const ctrl = new AbortController();
    fetch(`/api/accounts/lookup?phone=${clean}`, { cache: 'no-store', signal: ctrl.signal })
      .then((r) => r.json())
      .then((d) => {
        if (!ctrl.signal.aborted && d.success && d.found && d.customer) {
          setNewBorrower((prev) => ({
            ...prev,
            name: prev.name || d.customer.full_name || '',
            taluk: prev.taluk || d.customer.village_taluk || d.customer.address_line || ''
          }));
        }
      }).catch(() => {});
    return () => ctrl.abort();
  }, [newBorrower.phone, showCreateModal]);

  React.useEffect(() => {
    if (!showCreateModal) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const qs = newBorrower.taluk.trim() ? `?q=${encodeURIComponent(newBorrower.taluk.trim())}` : '';
      fetch(`/api/places${qs}`, { cache: 'no-store', signal: ctrl.signal })
        .then((res) => res.json())
        .then((data) => {
          if (!ctrl.signal.aborted && data.success && Array.isArray(data.places)) {
            setPlaceSuggestions(data.places);
          }
        })
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [showCreateModal, newBorrower.taluk]);

  const t = {
    en: {
      title: 'Loan Accounts & Lifecycle Management',
      subtitle: 'Maker-Checker dual-control core banking ledger compliant with National NBFC Lending Regulations & DPDP Act 2023.',
      createBtn: 'New Loan Application (Maker)',
      searchPlaceholder: 'Search by borrower name, account number, or taluk...',
      all: 'All Accounts',
      pending: 'Pending Approval',
      active: 'Active Loans',
      suspended: 'Suspended',
      closed: 'Closed',
      colAcc: 'Account Number',
      colBorrower: 'Borrower & Taluk',
      colProduct: 'Product',
      colBalance: 'Outstanding Balance',
      colStatus: 'Status',
      colActions: 'Lifecycle Actions',
      suspendAction: 'Suspend',
      reactivateAction: 'Reactivate',
      closeAction: 'Close Loan (NOC)',
      deleteAction: 'Delete/Purge',
      makerSignature: 'Maker',
      checkerSignature: 'Checker',
      createModalTitle: 'Create Micro-Lending Account Application (Maker)',
      borrowerName: 'Borrower Full Name (as per KYC)',
      aadhaarField: 'Masked Aadhaar (e.g. XXXX-XXXX-1234)',
      phoneField: 'Mobile Number (+91)',
      talukField: 'Operational Taluk / District',
      productField: 'Loan Product',
      principalField: 'Sanction Amount (₹10,000 - ₹2,00,000)',
      rateField: 'Interest Rate (% p.a. Reducing Balance)',
      tenureField: 'Repayment Tenure (Months)',
      consentNotice: 'I hereby confirm explicit DPDP Act 2023 consent obtained for digital credit evaluation.',
      submitApplication: 'Submit for Checker 4-Eyes Approval',
      zeroBalanceRule: 'Zero-Balance Rule: An account can only be formally closed when the outstanding balance is exactly ₹0.00.',
      closeSuccess: 'Loan account successfully closed. Tamper-evident No Objection Certificate (NOC) generated.',
      suspendModalTitle: 'Suspend Account (Dual-Control Lock)',
      suspendReasonPrompt: 'Specify mandatory regulatory or operational justification for account suspension:',
      confirmSuspend: 'Confirm Suspension',
      deleteModalTitle: 'DPDP Data Minimization & Statutory Retention Notice',
      deleteExplanation: 'Under Section 8(7) of the Digital Personal Data Protection (DPDP) Act 2023 and statutory financial audit retention rules, active and historical credit ledgers CANNOT be deleted for a statutory period of 8 years. When a loan reaches CLOSED status with zero balance, borrower PII is scrubbed and archived in encrypted cold storage.',
      closeNocTitle: 'No Objection Certificate (NOC) & Loan Clearance',
      nocStatement: 'This certifies that the loan facility has been fully satisfied with ZERO outstanding liability. The borrower is cleared for new credit facilities.'
    },
    kn: {
      title: 'ಸಾಲ ಖಾತೆಗಳು ಮತ್ತು ನಿರ್ವಹಣೆ (Loan Accounts)',
      subtitle: 'ರಾಷ್ಟ್ರೀಯ ಕಿರು ಸಾಲ ನಿಯಮಾವಳಿಗಳು ಮತ್ತು DPDP ಕಾಯ್ದೆ 2023 ರ ಅನ್ವಯ ಡ್ಯುಯಲ್-ಕಂಟ್ರೋಲ್ ಕೋರ್ ಬ್ಯಾಂಕಿಂಗ್ ಲೆಡ್ಜರ್.',
      createBtn: 'ಹೊಸ ಸಾಲ ಅರ್ಜಿ (New Loan Application)',
      searchPlaceholder: 'ಸಾಲಗಾರರ ಹೆಸರು, ಖಾತೆ ಸಂಖ್ಯೆ ಅಥವಾ ತಾಲೂಕಿನ ಮೂಲಕ ಹುಡುಕಿ...',
      all: 'ಎಲ್ಲಾ ಖಾತೆಗಳು',
      pending: 'ಅನುಮೋದನೆ ಬಾಕಿ',
      active: 'ಸಕ್ರಿಯ ಸಾಲಗಳು',
      suspended: 'ಅಮಾನತುಗೊಂಡಿದೆ',
      closed: 'ಮುಕ್ತಾಯಗೊಂಡಿದೆ',
      colAcc: 'ಖಾತೆ ಸಂಖ್ಯೆ',
      colBorrower: 'ಸಾಲಗಾರರು & ತಾಲೂಕು',
      colProduct: 'ಯೋಜನೆ',
      colBalance: 'ಬಾಕಿ ಮೊತ್ತ',
      colStatus: 'ಸ್ಥಿತಿ',
      colActions: 'ಕ್ರಮಗಳು',
      suspendAction: 'ಅಮಾನತು',
      reactivateAction: 'ಮರುಸಕ್ರಿಯಗೊಳಿಸಿ',
      closeAction: 'ಸಾಲ ಮುಕ್ತಾಯ (NOC)',
      deleteAction: 'ಅಳಿಸಿ / ಮಾಹಿತಿ',
      makerSignature: 'ಮೇಕರ್',
      checkerSignature: 'ಚೆಕ್ಕರ್',
      createModalTitle: 'ಹೊಸ ಸಾಲ ಖಾತೆ ಸಲ್ಲಿಕೆ (ಮೇಕರ್)',
      borrowerName: 'ಸಾಲಗಾರರ ಪೂರ್ಣ ಹೆಸರು (ಕೆವೈಸಿ ಪ್ರಕಾರ)',
      aadhaarField: 'ಮರೆಮಾಡಿದ ಆಧಾರ್ (XXXX-XXXX-1234)',
      phoneField: 'ಮೊಬೈಲ್ ಸಂಖ್ಯೆ (+91)',
      talukField: 'ಕಾರ್ಯಾಚರಣೆಯ ತಾಲೂಕು / ಜಿಲ್ಲೆ',
      productField: 'ಸಾಲದ ಯೋಜನೆ',
      principalField: 'ಸಾಲದ ಮೊತ್ತ (₹10,000 - ₹2,00,000)',
      rateField: 'ಬಡ್ಡಿ ದರ (% ವಾರ್ಷಿಕ)',
      tenureField: 'ಮರುಪಾವತಿ ಅವಧಿ (ತಿಂಗಳು)',
      consentNotice: 'DPDP ಕಾಯ್ದೆ 2023 ರ ಪ್ರಕಾರ ಸಾಲ ಮೌಲ್ಯಮಾಪನಕ್ಕಾಗಿ ಸ್ಪಷ್ಟ ಒಪ್ಪಿಗೆ ಪಡೆಯಲಾಗಿದೆ.',
      submitApplication: 'ಚೆಕ್ಕರ್ ಅನುಮೋದನೆಗೆ ಸಲ್ಲಿಸಿ',
      zeroBalanceRule: 'ಶೂನ್ಯ-ಬಾಕಿ ನಿಯಮ: ಸಾಲದ ಬಾಕಿ ಮೊತ್ತ ಸಂಪೂರ್ಣವಾಗಿ ₹0.00 ಇದ್ದಾಗ ಮಾತ್ರ ಖಾತೆಯನ್ನು ಮುಕ್ತಾಯಗೊಳಿಸಬಹುದು.',
      closeSuccess: 'ಸಾಲದ ಖಾತೆ ಯಶಸ್ವಿಯಾಗಿ ಮುಕ್ತಾಯಗೊಂಡಿದೆ. ಬಾಕಿ ಇಲ್ಲ ಪ್ರಮಾಣಪತ್ರ (NOC) ಸಿದ್ಧವಾಗಿದೆ.',
      suspendModalTitle: 'ಖಾತೆ ಅಮಾನತು (Dual-Control Lock)',
      suspendReasonPrompt: 'ಖಾತೆ ಅಮಾನತುಗೊಳಿಸಲು ನಿಯಂತ್ರಣಾ ಕಾರಣವನ್ನು ನಮೂದಿಸಿ:',
      confirmSuspend: 'ಅಮಾನತು ದೃಢೀಕರಿಸಿ',
      deleteModalTitle: 'DPDP ದತ್ತಾಂಶ ಸಂರಕ್ಷಣೆ ಮತ್ತು ನಿಯಮಾವಳಿ ಮಾಹಿತಿ',
      deleteExplanation: 'DPDP ಕಾಯ್ದೆ 2023 ಮತ್ತು ಲೆಕ್ಕಪರಿಶೋಧನಾ ನಿಯಮಗಳ ಪ್ರಕಾರ, ಸಾಲದ ಲೆಕ್ಕಪತ್ರ ದಾಖಲೆಗಳನ್ನು ಕನಿಷ್ಠ 8 ವರ್ಷಗಳ ಕಾಲ ಅಳಿಸಲು ಅವಕಾಶವಿಲ್ಲ. ಸಾಲ ಶೂನ್ಯ ಬಾಕಿಯೊಂದಿಗೆ ಮುಕ್ತಾಯಗೊಂಡ ನಂತರ ಕೆವೈಸಿ ವಿವರಗಳನ್ನು ನಿಯಮಾನುಸಾರ ಎನ್‌ಕ್ರಿಪ್ಟ್ ಮಾಡಲಾಗುತ್ತದೆ.',
      closeNocTitle: 'ಬಾಕಿ ಇಲ್ಲ ಪ್ರಮಾಣಪತ್ರ (No Objection Certificate - NOC)',
      nocStatement: 'ಈ ಸಾಲವು ಶೂನ್ಯ ಬಾಕಿಯೊಂದಿಗೆ ಸಂಪೂರ್ಣವಾಗಿ ಮರುಪಾವತಿಯಾಗಿದ್ದು, ಯಾವುದೇ ಬಾಕಿ ಇರುವುದಿಲ್ಲವೆಂದು ಪ್ರಮಾಣೀಕರಿಸಲಾಗಿದೆ.'
    }
  }[lang];

  // Server already filters by statusFilter & searchTerm across 100k-1M+ rows
  const filteredAccounts = accounts;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setCreateError('');

    if (!isValidLegalName(newBorrower.name)) {
      setCreateError('Borrower name must be 2-70 characters and contain only letters, spaces, dots, single quotes, or hyphens.');
      return;
    }

    if (!isValidMobile(newBorrower.phone)) {
      setCreateError('Borrower phone number must be exactly 10 digits starting with 6, 7, 8, or 9.');
      return;
    }

    if (newBorrower.aadhaarMasked && !isValidAadhaarInput(newBorrower.aadhaarMasked)) {
      setCreateError('Aadhaar must be formatted as XXXX-XXXX-1234 or 12 digits.');
      return;
    }

    if (newBorrower.taluk.trim().length < 2) {
      setCreateError('Please enter a valid Village / Taluk / District name (at least 2 characters).');
      return;
    }

    const principalNum = Number(newBorrower.principal);
    if (isNaN(principalNum) || principalNum < 10000 || principalNum > 200000) {
      setCreateError('Sanction principal must be between ₹10,000 and ₹2,00,000.');
      return;
    }

    let activeMaker = '202010';
    try {
      const rawSession = localStorage.getItem('nbfc_staff_session');
      if (rawSession) {
        const s = JSON.parse(rawSession);
        if (s.staffNumber) activeMaker = s.staffNumber;
      }
    } catch {}

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_APPLICATION',
          borrowerName: newBorrower.name.trim(),
          phone: newBorrower.phone.trim(),
          maskedAadhaar: newBorrower.aadhaarMasked ? newBorrower.aadhaarMasked.trim() : 'XXXX-XXXX-8421',
          taluk: newBorrower.taluk.trim(),
          product: newBorrower.product,
          principal: principalNum,
          interestRate: Number(newBorrower.interestRate),
          tenureMonths: Number(newBorrower.tenureMonths),
          makerId: activeMaker
        })
      });

      const data = await res.json();
      if (data.success) {
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'LOAN_APPLICATION_SUBMITTED',
          target: data.account?.accountNumber || newBorrower.name,
          details: `New credit application submitted for ${newBorrower.name} (Principal: ₹${principalNum.toLocaleString('en-IN')}) into Checker Queue`
        });
        await fetchAccounts(1);
        setPage(1);
        setShowCreateModal(false);
        setSuccessToast(`Application for ${newBorrower.name} submitted into Checker Approval Queue! Assigned CBS A/C: ${data.account?.accountNumber || 'Generated'}`);
        clearNewAccDraft();
        setNewBorrower({
          name: '',
          aadhaarMasked: '',
          phone: '',
          taluk: '',
          product: 'Dairy Development Micro-Loan',
          principal: 50000,
          interestRate: 14.5,
          tenureMonths: 12,
          dpdpConsent: true
        });
        setTimeout(() => setSuccessToast(''), 4000);
      } else {
        setCreateError(data.message || 'Failed to submit application');
      }
    } catch (err) {
      console.error(err);
      setCreateError('Network error submitting loan application');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSuspendConfirm = async () => {
    if (!selectedAccount || isUpdatingStatus) return;
    setIsUpdatingStatus(true);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_STATUS',
          accountId: selectedAccount.id,
          status: 'SUSPENDED',
          reason: suspensionReason || 'Manager audit flag'
        })
      });
      const data = await res.json();
      if (data.success) {
        await fetchAccounts();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'ACCOUNT_SUSPENDED',
          target: selectedAccount.accountNumber,
          details: `Account ${selectedAccount.accountNumber} suspended. Reason: ${suspensionReason || 'Manager audit flag'}`
        });
        setShowSuspendModal(false);
        setSuccessToast(`Account ${selectedAccount.accountNumber} has been SUSPENDED.`);
        setTimeout(() => setSuccessToast(''), 4000);
      } else { alert(data.message || 'Failed to suspend account.'); }
    } catch (err) {
      console.error(err); alert('Network error suspending account.');
    } finally { setIsUpdatingStatus(false); }
  };

  const handleReactivate = async (acc: AccountRecord) => {
    if (isUpdatingStatus) return;
    if (!window.confirm(`Reactivate suspended account ${acc.accountNumber} (${acc.borrowerName})?`)) return;
    setIsUpdatingStatus(true);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_STATUS',
          accountId: acc.id,
          status: 'ACTIVE'
        })
      });
      const data = await res.json();
      if (data.success) {
        await fetchAccounts();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'ACCOUNT_REACTIVATED',
          target: acc.accountNumber,
          details: `Account ${acc.accountNumber} reactivated to ACTIVE status`
        });
        setSuccessToast(`Account ${acc.accountNumber} has been REACTIVATED to Active status.`);
        setTimeout(() => setSuccessToast(''), 4000);
      } else { alert(data.message || 'Failed to reactivate account.'); }
    } catch (err) {
      console.error(err); alert('Network error reactivating account.');
    } finally { setIsUpdatingStatus(false); }
  };

  const handleCloseAttempt = (acc: AccountRecord) => {
    setSelectedAccount(acc);
    setCloseError('');
    if (acc.balance > 0) {
      setCloseError(
        `Cannot close account with outstanding balance of ₹${acc.balance.toLocaleString('en-IN')}. Full repayment is required before issuing NOC.`
      );
      setShowCloseModal(true);
    } else {
      setShowCloseModal(true);
    }
  };

  const handleConfirmClose = async () => {
    if (!selectedAccount || selectedAccount.balance > 0 || isUpdatingStatus) return;
    setIsUpdatingStatus(true);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_STATUS',
          accountId: selectedAccount.id,
          status: 'CLOSED'
        })
      });
      const data = await res.json();
      if (data.success) {
        await fetchAccounts();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'ACCOUNT_CLOSED',
          target: selectedAccount.accountNumber,
          details: `Zero-balance loan account ${selectedAccount.accountNumber} closed and statutory NOC issued for ${selectedAccount.borrowerName}`
        });
        setShowCloseModal(false);
        setShowNocModal(true);
      } else {
        window.alert(data.message || 'Unable to close loan account.');
      }
    } catch (err) {
      console.error(err);
      window.alert('Network error while closing loan account.');
    } finally { setIsUpdatingStatus(false); }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {successToast && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl flex items-center justify-between text-xs font-bold shadow-md animate-fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{successToast}</span>
          </div>
          <button onClick={() => setSuccessToast('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header & New Application Button */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-forest-900 tracking-tight flex items-center gap-2.5">
            <Users className="w-6 h-6 text-terracotta-600" />
            <span>{t.title}</span>
          </h2>
          <p className="text-xs text-forest-800/80 mt-1 max-w-2xl">{t.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => setShowWizardModal(true)}
            className="inline-flex items-center gap-2 bg-forest-800 hover:bg-forest-900 text-white font-bold text-xs py-3 px-4 rounded-2xl shadow-md transition-all hover:scale-[1.02]"
          >
            <UserPlus className="w-4 h-4" />
            <span>Open Standard Account (5-Step)</span>
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-2 bg-terracotta-500 hover:bg-terracotta-600 text-white font-bold text-xs py-3 px-4 rounded-2xl shadow-md transition-all hover:scale-[1.02]"
          >
            <PlusCircle className="w-4 h-4" />
            <span>{t.createBtn}</span>
          </button>
        </div>
      </div>

      {/* KPI Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-sandstone-50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold text-forest-900/85 uppercase">Total Accounts</p>
          <p className="text-2xl font-bold text-forest-900 mt-1">{(statusCounts ? statusCounts.all : accounts.length).toLocaleString('en-IN')}</p>
        </div>
        <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200">
          <p className="text-[11px] font-bold text-emerald-800 uppercase">{t.active}</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">
            {(statusCounts ? statusCounts.active : accounts.filter((a) => a.status === 'ACTIVE').length).toLocaleString('en-IN')}
          </p>
        </div>
        <div className="bg-amber-50/70 p-4 rounded-2xl border border-amber-200">
          <p className="text-[11px] font-bold text-amber-800 uppercase">{t.pending}</p>
          <p className="text-2xl font-bold text-amber-700 mt-1">
            {(statusCounts ? statusCounts.pendingApproval : accounts.filter((a) => a.status === 'PENDING_APPROVAL').length).toLocaleString('en-IN')}
          </p>
        </div>
        <div className="bg-sandstone-200/50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold text-forest-900/85 uppercase">{t.closed}</p>
          <p className="text-2xl font-bold text-forest-800 mt-1">
            {(statusCounts ? statusCounts.closed : accounts.filter((a) => a.status === 'CLOSED').length).toLocaleString('en-IN')}
          </p>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-forest-900/75" />
          <input
            type="text"
            placeholder={t.searchPlaceholder}
            value={searchTerm}
            onChange={(e) => {
              cursorStackRef.current = [];
              nextCursorRef.current = null;
              setSearchTerm(e.target.value);
              setPage(1);
            }}
            className="w-full pl-10 pr-4 py-2.5 bg-sandstone-50 border border-clay rounded-2xl text-xs text-forest-900 focus:outline-hidden focus:ring-2 focus:ring-terracotta-500"
          />
        </div>

        <div className="flex gap-1.5 overflow-x-auto w-full sm:w-auto bg-sandstone-200/60 p-1 rounded-2xl border border-clay text-xs font-bold">
          {['ALL', 'ACTIVE', 'PENDING_APPROVAL', 'SUSPENDED', 'CLOSED'].map((st) => (
            <button
              key={st}
              onClick={() => {
                cursorStackRef.current = [];
                nextCursorRef.current = null;
                setStatusFilter(st);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl transition-all whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-forest-800 text-white shadow-xs'
                  : 'text-forest-800 hover:bg-sandstone-100'
              }`}
            >
              {st === 'ALL'
                ? t.all
                : st === 'ACTIVE'
                ? t.active
                : st === 'PENDING_APPROVAL'
                ? t.pending
                : st === 'SUSPENDED'
                ? t.suspended
                : t.closed}
            </button>
          ))}
        </div>
      </div>

      {/* Accounts Data Table */}
      <div className="bg-sandstone-50 rounded-3xl border border-clay shadow-xs overflow-hidden">
        <div className={`overflow-x-auto ${openActionMenuId && filteredAccounts.length <= 2 ? 'pb-44' : ''}`}>
          <table className="w-full text-left text-xs">
            <thead className="bg-sandstone-200/70 border-b border-clay text-forest-900 font-bold">
              <tr>
                <th className="py-3.5 px-4">{t.colAcc}</th>
                <th className="py-3.5 px-4">{t.colBorrower}</th>
                <th className="py-3.5 px-4">{t.colProduct}</th>
                <th className="py-3.5 px-4">{t.colBalance}</th>
                <th className="py-3.5 px-4">{t.colStatus}</th>
                <th className="py-3.5 px-4 text-right">{t.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-clay/40 font-medium">
              {isLoading && filteredAccounts.length === 0 ? (<tr><td colSpan={6} className="py-12 text-center text-xs text-slate-500">Loading accounts from CBS...</td></tr>) : filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                    <p className="font-bold text-sm text-slate-800">No Loan Accounts Found</p>
                    <p className="text-xs text-slate-600 max-w-md mx-auto mt-1">
                      Active borrower accounts will appear here once onboarded by Field Officers and sanctioned by Authorizers under NBFC guidelines.
                    </p>
                    {(searchTerm || statusFilter !== 'ALL') && (<button type="button" onClick={() => { setSearchTerm(''); setStatusFilter('ALL'); }} className="mt-3 rounded-xl border border-clay bg-white px-3.5 py-1.5 text-xs font-bold text-forest-900 hover:bg-sandstone-100">Clear Filters</button>)}
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc, idx) => {
                  const isExpanded = expandedAccId === acc.id;
                  const openUpward = idx >= 2 && idx >= filteredAccounts.length - 2;
                  return (
                  <React.Fragment key={acc.id}>
                  <tr
                    onClick={() => setExpandedAccId(isExpanded ? null : acc.id)}
                    className="hover:bg-sandstone-100/60 transition-colors cursor-pointer"
                  >
                  <td className="py-3.5 px-4 font-mono font-bold text-forest-900 whitespace-nowrap">
                    <div className="text-xs">{acc.accountNumber}</div>
                  </td>

                  <td className="py-3.5 px-4">
                    <p className="font-bold text-forest-900">{acc.borrowerName}</p>
                  </td>

                  <td className="py-3.5 px-4">
                    <p className="font-semibold text-forest-900">{acc.product}</p>
                  </td>

                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <p className={`font-mono font-bold text-sm ${acc.balance === 0 ? 'text-emerald-700' : 'text-forest-900'}`}>
                      ₹{acc.balance.toLocaleString('en-IN')}
                    </p>
                  </td>

                  <td className="py-3.5 px-4">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                        acc.status === 'ACTIVE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : acc.status === 'PENDING_APPROVAL'
                          ? 'bg-amber-100 text-amber-800'
                          : acc.status === 'SUSPENDED'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-sandstone-200 text-forest-800'
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                      <span>{acc.status}</span>
                    </span>
                  </td>

                  <td className="py-3.5 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="inline-flex items-center justify-end gap-1.5 relative">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => {
                          setOpenActionMenuId(null);
                          setExpandedAccId(isExpanded ? null : acc.id);
                        }}
                        className="px-2 py-1 text-[11px] font-bold text-terracotta-700 hover:underline cursor-pointer"
                      >
                        {isExpanded ? 'Hide ▲' : 'Details ▼'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenActionMenuId(null);
                          setAccount360(acc);
                          setCopied360Acc(false);
                        }}
                        className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-300 rounded-lg text-[11px] font-bold transition-all cursor-pointer"
                      >
                        360° Manage
                      </button>
                      <button
                        type="button"
                        aria-haspopup="menu"
                        aria-expanded={openActionMenuId === acc.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenActionMenuId(openActionMenuId === acc.id ? null : acc.id);
                        }}
                        className="px-2.5 py-1 bg-white hover:bg-sandstone-100 text-forest-900 border border-clay rounded-lg text-[11px] font-bold transition-all cursor-pointer"
                      >
                        Actions ▾
                      </button>

                      {openActionMenuId === acc.id && (
                        <div
                          role="menu"
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute right-0 ${openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} z-30 w-44 rounded-xl border border-clay bg-white py-1 shadow-xl text-left`}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenActionMenuId(null);
                              setSelectedAccount(acc);
                              setShowGuarantorModal(true);
                            }}
                            className="w-full px-3 py-2 text-[11px] font-semibold text-slate-800 hover:bg-sandstone-50 text-left cursor-pointer"
                          >
                            Guarantors
                          </button>
                          {acc.status === 'ACTIVE' && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={isUpdatingStatus}
                              onClick={() => {
                                setOpenActionMenuId(null);
                                setSelectedAccount(acc);
                                setSuspensionReason('');
                                setShowSuspendModal(true);
                              }}
                              className="w-full px-3 py-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-50 text-left cursor-pointer disabled:opacity-50"
                            >
                              {t.suspendAction}
                            </button>
                          )}
                          {acc.status === 'SUSPENDED' && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={isUpdatingStatus}
                              onClick={() => {
                                setOpenActionMenuId(null);
                                handleReactivate(acc);
                              }}
                              className="w-full px-3 py-2 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 text-left cursor-pointer disabled:opacity-50"
                            >
                              {t.reactivateAction}
                            </button>
                          )}
                          {acc.status !== 'CLOSED' && acc.status !== 'PENDING_APPROVAL' && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={isUpdatingStatus}
                              onClick={() => {
                                setOpenActionMenuId(null);
                                handleCloseAttempt(acc);
                              }}
                              className="w-full px-3 py-2 text-[11px] font-semibold text-forest-900 hover:bg-sandstone-50 text-left cursor-pointer disabled:opacity-50"
                            >
                              {!/^(SAVINGS|FIXED|RECURRING)/i.test(acc.product) ? t.closeAction : 'Close Account'}
                            </button>
                          )}
                          {acc.status === 'CLOSED' && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenActionMenuId(null);
                                setSelectedAccount(acc);
                                setShowNocModal(true);
                              }}
                              className="w-full px-3 py-2 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 text-left cursor-pointer"
                            >
                              View NOC
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenActionMenuId(null);
                              setSelectedAccount(acc);
                              setShowDeleteModal(true);
                            }}
                            className="w-full px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-red-50 hover:text-red-700 text-left cursor-pointer border-t border-clay/30"
                          >
                            Retention / Delete Policy
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
                {isExpanded && (
                  <tr className="bg-white/90">
                    <td colSpan={6} className="px-4 py-3 text-xs border-t border-clay/30">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <div className="text-[11px] font-bold text-forest-800/70">Customer CIF &amp; Signatures</div>
                          <div className="font-mono text-[11px] text-forest-900">
                            CIF: {acc.customerId} • {t.makerSignature}: {acc.makerId}{acc.checkerId ? ` • ${t.checkerSignature}: ${acc.checkerId}` : ''}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold text-forest-800/70">KYC &amp; Taluk</div>
                          <div className="text-[11px] text-forest-900">{acc.maskedAadhaar} • {acc.taluk}</div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold text-forest-800/70">Sanction Terms</div>
                          <div className="text-[11px] text-forest-900">
                            ₹{acc.principal.toLocaleString('en-IN')} • {acc.interestRate}% p.a. • {acc.tenureMonths}m
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold text-forest-800/70">Status Notes</div>
                          <div className="text-[11px] text-forest-900">
                            {acc.suspensionReason || (acc.balance === 0 && acc.status === 'CLOSED' ? 'Zero-Balance (NOC Issued)' : 'Standard active servicing')}
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
                );
              }))}
            </tbody>
          </table>
        </div>
        <PaginationControls
          pagination={pagination}
          onPageChange={(next) => {
            if (next > page && nextCursorRef.current) {
              cursorStackRef.current = [...cursorStackRef.current.slice(0, page - 1), nextCursorRef.current];
            } else if (next < page) {
              cursorStackRef.current = cursorStackRef.current.slice(0, Math.max(0, next - 1));
            }
            setPage(next);
          }}
          isLoading={isLoading}
          itemLabel="accounts"
        />
      </div>

      {/* CREATE MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-sandstone-50 rounded-3xl border border-clay max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-clay pb-3">
              <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
                <PlusCircle className="w-5 h-5 text-terracotta-600" />
                <span>{t.createModalTitle}</span>
              </h3>
              <button onClick={() => setShowCreateModal(false)} className="text-forest-900/80 hover:text-forest-900">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-3.5 text-xs">
              {createError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
                  {createError}
                </div>
              )}
              <div>
                <label className="block font-bold text-forest-900 mb-1">{t.borrowerName}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Smt. Renukamma Siddaramaiah"
                  maxLength={70}
                  value={newBorrower.name}
                  onChange={(e) => setNewBorrower({ ...newBorrower, name: sanitizeLegalName(e.target.value) })}
                  className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-forest-900 mb-1">{t.aadhaarField}</label>
                  <input
                    type="text"
                    required
                    placeholder="XXXX-XXXX-8421"
                    maxLength={14}
                    value={newBorrower.aadhaarMasked}
                    onChange={(e) => setNewBorrower({ ...newBorrower, aadhaarMasked: e.target.value.toUpperCase().replace(/[^0-9X-]/g, '').slice(0, 14) })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl font-mono text-forest-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-forest-900 mb-1">{t.phoneField}</label>
                  <input
                    type="tel"
                    required
                    placeholder="9845012345 (10 digits)"
                    maxLength={10}
                    value={newBorrower.phone}
                    onChange={(e) => setNewBorrower({ ...newBorrower, phone: sanitizePhoneInput(e.target.value) })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-forest-900 mb-1">{t.talukField}</label>
                  <input
                    type="text"
                    required
                    list="taluk-suggestions"
                    maxLength={100}
                    placeholder="Enter Village / Taluk / District"
                    value={newBorrower.taluk}
                    onChange={(e) => setNewBorrower({ ...newBorrower, taluk: e.target.value.replace(/[<>]/g, '') })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:outline-hidden focus:ring-2 focus:ring-terracotta-500"
                  />
                  <datalist id="taluk-suggestions">
                    {placeSuggestions.map((place) => (
                      <option key={place} value={place} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-bold text-forest-900 mb-1">{t.productField}</label>
                  <select
                    value={newBorrower.product}
                    onChange={(e) => setNewBorrower({ ...newBorrower, product: e.target.value })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900"
                  >
                    <option value="Dairy Development Micro-Loan">Dairy Development Micro-Loan</option>
                    <option value="Petty Shop Working Capital">Petty Shop Working Capital</option>
                    <option value="Powerloom Artisan Working Capital">Powerloom Artisan Working Capital</option>
                    <option value="Organic Fertilizer Retail">Organic Fertilizer Retail</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-forest-900 mb-1">Sanction (₹)</label>
                  <input
                    type="number"
                    min={10000}
                    max={200000}
                    step={5000}
                    value={newBorrower.principal}
                    onChange={(e) => setNewBorrower({ ...newBorrower, principal: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-forest-900 mb-1">Rate (% p.a.)</label>
                  <input
                    type="number"
                    min={10}
                    max={24}
                    step={0.5}
                    value={newBorrower.interestRate}
                    onChange={(e) => setNewBorrower({ ...newBorrower, interestRate: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-forest-900 mb-1">Tenure (m)</label>
                  <select
                    value={newBorrower.tenureMonths}
                    onChange={(e) => setNewBorrower({ ...newBorrower, tenureMonths: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900"
                  >
                    <option value={6}>6 Months</option>
                    <option value={12}>12 Months</option>
                    <option value={18}>18 Months</option>
                    <option value={24}>24 Months</option>
                    <option value={36}>36 Months</option>
                  </select>
                </div>
              </div>

              <DraftBanner hasRestoredDraft={hasNewAccDraft} lastSavedAt={newAccSavedAt} onClear={() => { setNewBorrower(defaultNewBorrower); clearNewAccDraft(); }} />
              <div className="p-3 bg-sandstone-100 rounded-xl border border-clay flex items-start gap-2 text-[11px] text-forest-800">
                <Shield className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{t.consentNotice}</span>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setNewBorrower(defaultNewBorrower); clearNewAccDraft(); }} className="px-3.5 py-2 border border-clay text-forest-800 rounded-xl hover:bg-sandstone-100">Clear Form</button>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 border border-clay text-forest-800 rounded-xl hover:bg-sandstone-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-xs disabled:opacity-50"
                >
                  {isSubmitting ? 'Submitting...' : t.submitApplication}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SUSPEND MODAL */}
      {showSuspendModal && selectedAccount && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-sandstone-50 rounded-3xl border border-clay max-w-md w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-base text-red-700 flex items-center gap-2">
              <Ban className="w-5 h-5 text-red-600" />
              <span>{t.suspendModalTitle}</span>
            </h3>
            <p className="text-xs text-forest-800/80">
              Account: <strong>{selectedAccount.accountNumber}</strong> ({selectedAccount.borrowerName})
            </p>

            <div>
              <label className="block text-xs font-bold text-forest-900 mb-1">{t.suspendReasonPrompt}</label>
              <textarea
                rows={3}
                required
                value={suspensionReason}
                onChange={(e) => setSuspensionReason(e.target.value)}
                placeholder="e.g. Regulatory compliance audit flag / Address re-verification pending"
                className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-xs text-forest-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSuspendModal(false)}
                className="px-4 py-2 text-xs border border-clay text-forest-800 rounded-xl hover:bg-sandstone-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUpdatingStatus}
                onClick={handleSuspendConfirm}
                className="px-5 py-2 text-xs bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-xs disabled:opacity-50"
              >
                {isUpdatingStatus ? 'Suspending...' : t.confirmSuspend}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CLOSE LOAN MODAL */}
      {showCloseModal && selectedAccount && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-sandstone-50 rounded-3xl border border-clay max-w-md w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-terracotta-600" />
              <span>Close Loan Account (Dual-Control)</span>
            </h3>

            <div className="bg-sandstone-100 p-3.5 rounded-2xl border border-clay text-xs space-y-1">
              <p>Account: <strong>{selectedAccount.accountNumber}</strong></p>
              <p>Borrower: <strong>{selectedAccount.borrowerName}</strong></p>
              <p>
                Outstanding Balance:{' '}
                <strong className={selectedAccount.balance > 0 ? 'text-red-600 font-mono text-sm' : 'text-emerald-700 font-mono text-sm'}>
                  ₹{selectedAccount.balance.toLocaleString('en-IN')}
                </strong>
              </p>
            </div>

            {closeError ? (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{closeError}</span>
              </div>
            ) : (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 font-medium flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>Zero-Balance verified! Confirming closure will permanently issue a No Objection Certificate (NOC).</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCloseModal(false)}
                className="px-4 py-2 text-xs border border-clay text-forest-800 rounded-xl hover:bg-sandstone-200"
              >
                Close
              </button>
              {selectedAccount.balance === 0 && (
                <button
                  type="button"
                  disabled={isUpdatingStatus}
                  onClick={handleConfirmClose}
                  className="px-5 py-2 text-xs bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-xs disabled:opacity-50"
                >
                  {isUpdatingStatus ? 'Closing...' : 'Confirm Closure & Generate NOC'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* NOC CERTIFICATE MODAL */}
      {showNocModal && selectedAccount && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-sandstone-50 rounded-3xl border-2 border-forest-900 max-w-lg w-full p-6 sm:p-8 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="text-center border-b-2 border-forest-900/20 pb-4">
              <p className="text-xs uppercase font-bold tracking-widest text-terracotta-600">
                GGY Finance • Institutional Credit Certificate
              </p>
              <h2 className="text-xl font-bold text-forest-900 mt-1">{t.closeNocTitle}</h2>
              <p className="text-[11px] font-mono text-forest-900/85 mt-0.5">Certificate Ref: NOC-2026-{selectedAccount.id.toUpperCase()}</p>
            </div>

            <div className="text-xs space-y-3 text-forest-900 leading-relaxed">
              <p>{t.nocStatement}</p>
              <div className="bg-sandstone-100 p-4 rounded-2xl border border-clay space-y-1.5 font-mono text-[11px]">
                <p>Borrower Name: <strong>{selectedAccount.borrowerName}</strong></p>
                <p>Aadhaar Masked: <strong>{selectedAccount.maskedAadhaar}</strong></p>
                <p>Loan Facility Ref: <strong>{selectedAccount.accountNumber}</strong></p>
                <p>Sanctioned Principal: <strong>₹{selectedAccount.principal.toLocaleString('en-IN')}</strong></p>
                <p>Outstanding Balance: <strong className="text-emerald-700">₹0.00 (NIL)</strong></p>
                <p>Closure Date: <strong>{selectedAccount.closedAt || new Date().toISOString().slice(0, 10)}</strong></p>
              </div>
            </div>

            <div className="pt-2 flex justify-between items-center border-t border-clay">
              <div className="text-[11px] text-forest-900/80 font-mono">
                Digitally Sealed • SHA-256 Verified
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowNocModal(false)}
                  className="px-4 py-2 text-xs border border-clay rounded-xl text-forest-800 hover:bg-sandstone-200"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 text-xs bg-forest-800 text-white font-bold rounded-xl flex items-center gap-1.5 hover:bg-forest-900 shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download / Print</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DELETE / RETENTION NOTICE MODAL */}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-sandstone-50 rounded-3xl border border-clay max-w-md w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
              <Shield className="w-5 h-5 text-terracotta-600" />
              <span>{t.deleteModalTitle}</span>
            </h3>
            <p className="text-xs text-forest-800/90 leading-relaxed">
              {t.deleteExplanation}
            </p>
            <div className="p-3 bg-sandstone-100 rounded-xl border border-clay text-[11px] text-forest-800/80">
              <strong>Statutory Reference:</strong> NBFC Master Directions and DPDP Act 2023, Section 8(7) (8-Year Statutory Audit Retention).
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                className="px-5 py-2 text-xs bg-forest-800 text-white font-bold rounded-xl"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}
      <AccountOpeningWizardModal
        isOpen={showWizardModal}
        onClose={() => setShowWizardModal(false)}
        onSuccess={async (msg) => {
          setSuccessToast(msg);
          await fetchAccounts();
        }}
      />

      <LoanGuarantorModal
        isOpen={showGuarantorModal}
        loanAccountId={selectedAccount?.id || null}
        accountNumber={selectedAccount?.accountNumber || ''}
        borrowerName={selectedAccount?.borrowerName || ''}
        onClose={() => setShowGuarantorModal(false)}
      />

      {/* Account 360° Unified Maintenance Drawer */}
      {account360 && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-xs">
          <div className="h-full w-full max-w-md bg-white shadow-2xl border-l border-slate-200 flex flex-col overflow-y-auto">
            <div className="bg-forest-900 text-white px-6 py-4 flex items-center justify-between border-b border-forest-800">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-orange-300 font-bold">Account 360° Maintenance</p>
                <h3 className="text-base font-bold">{account360.borrowerName}</h3>
              </div>
              <button
                type="button"
                onClick={() => setAccount360(null)}
                className="p-1.5 rounded-lg bg-forest-800 hover:bg-forest-700 text-white cursor-pointer"
                aria-label="Close Account 360 Drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 flex-1 text-xs">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 font-semibold">CBS Account No</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(account360.accountNumber).catch(() => {});
                      setCopied360Acc(true);
                    }}
                    className="text-[11px] font-bold text-orange-700 hover:underline cursor-pointer"
                  >
                    {copied360Acc ? 'Copied ✓' : 'Copy Number'}
                  </button>
                </div>
                <p className="text-base font-bold font-mono text-slate-900">{account360.accountNumber}</p>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                  <div>
                    <span className="text-slate-600 block">Customer CIF</span>
                    <strong className="text-slate-900">{account360.customerId}</strong>
                  </div>
                  <div>
                    <span className="text-slate-600 block">Mobile</span>
                    <strong className="text-slate-900">{account360.phone || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-600 block">Outstanding / Balance</span>
                    <strong className="text-emerald-800 text-sm">₹{account360.balance.toLocaleString('en-IN')}</strong>
                  </div>
                  <div>
                    <span className="text-slate-600 block">Status</span>
                    <strong className="text-slate-900">{account360.status}</strong>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-[11px] uppercase tracking-wider font-bold text-slate-600">Quick Servicing Actions</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <Link
                    href={`/dashboard/transactions?account=${encodeURIComponent(account360.accountNumber)}`}
                    className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-orange-400 hover:bg-orange-50/40 font-bold text-slate-800 transition-colors"
                  >
                    <IndianRupee className="w-4 h-4 text-orange-600 shrink-0" />
                    <span>Collect / Ledger</span>
                  </Link>
                  {(productPerms.enableFixedDeposits || productPerms.enableRecurringDeposits) && (
                    <Link
                      href={`/dashboard/deposits?account=${encodeURIComponent(account360.accountNumber)}`}
                      className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 font-bold text-slate-800 transition-colors"
                    >
                      <Landmark className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>Open FD / RD</span>
                    </Link>
                  )}
                  <Link
                    href={`/dashboard/cheques?account=${encodeURIComponent(account360.accountNumber)}`}
                    className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 font-bold text-slate-800 transition-colors"
                  >
                    <BookOpen className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>Cheque Book</span>
                  </Link>
                  <Link
                    href={`/dashboard/pigmy?account=${encodeURIComponent(account360.accountNumber)}`}
                    className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-purple-400 hover:bg-purple-50/40 font-bold text-slate-800 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4 text-purple-700 shrink-0" />
                    <span>Pigmy Matrix</span>
                  </Link>
                  <Link
                    href={'/dashboard/print?accountId=' + encodeURIComponent(account360.id) + '&mode=PASSBOOK'}
                    className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-teal-400 hover:bg-teal-50/40 font-bold text-slate-800 transition-colors"
                  >
                    <BookOpen className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>Print Passbook</span>
                  </Link>
                  <Link
                    href={'/dashboard/print?accountId=' + encodeURIComponent(account360.id) + '&mode=RECEIPT'}
                    className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-rose-400 hover:bg-rose-50/40 font-bold text-slate-800 transition-colors"
                  >
                    <Landmark className="w-4 h-4 text-rose-700 shrink-0" />
                    <span>Print Receipt</span>
                  </Link>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-200">
                <p className="text-[11px] uppercase tracking-wider font-bold text-slate-600">Governance &amp; Controls</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const target = account360;
                      setAccount360(null);
                      setSelectedAccount(target);
                      setShowGuarantorModal(true);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer"
                  >
                    Manage Guarantors
                  </button>
                  {account360.status === 'ACTIVE' && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = account360;
                        setAccount360(null);
                        setSelectedAccount(target);
                        setShowSuspendModal(true);
                      }}
                      className="px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold cursor-pointer"
                    >
                      {t.suspendAction}
                    </button>
                  )}
                  {account360.status === 'SUSPENDED' && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = account360;
                        setAccount360(null);
                        handleReactivate(target);
                      }}
                      className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold cursor-pointer"
                    >
                      {t.reactivateAction}
                    </button>
                  )}
                  {account360.status !== 'CLOSED' && account360.status !== 'PENDING_APPROVAL' && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = account360;
                        setAccount360(null);
                        handleCloseAttempt(target);
                      }}
                      className="px-3 py-2 rounded-xl bg-forest-800 hover:bg-forest-900 text-white font-bold cursor-pointer"
                    >
                      {t.closeAction}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
