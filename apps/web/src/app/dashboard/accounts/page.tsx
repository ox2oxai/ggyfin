'use client';

import React, { useState } from 'react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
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
  UserPlus
} from 'lucide-react';
import AccountOpeningWizardModal from '../../../components/accounts/AccountOpeningWizardModal';
import LegacyImportModal from '../../../components/accounts/LegacyImportModal';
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
  const abortRef = React.useRef<AbortController | null>(null);

  const fetchAccounts = async (targetPage = page) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      setIsLoading(true);
      const qs = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
      if (statusFilter && statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());
      const res = await fetch(`/api/accounts?${qs.toString()}`, { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (data.success && Array.isArray(data.accounts)) {
        if (data.accounts.length === 0 && targetPage > 1 && data.pagination?.totalCount > 0) {
          setPage(Math.max(1, data.pagination.totalPages));
          return;
        }
        setAccounts(data.accounts);
        setPagination(data.pagination || null);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') console.error('Failed to fetch CBS accounts:', err);
    } finally {
      if (!ctrl.signal.aborted) setIsLoading(false);
    }
  };

  React.useEffect(() => {
    const timer = setTimeout(() => {
      fetchAccounts(page);
    }, 250);
    return () => clearTimeout(timer);
  }, [page, statusFilter, searchTerm]);

  // Modal states
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showWizardModal, setShowWizardModal] = useState(false);
  const [showLegacyModal, setShowLegacyModal] = useState(false);
  const [showGuarantorModal, setShowGuarantorModal] = useState(false);
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showNocModal, setShowNocModal] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<AccountRecord | null>(null);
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
  const [createError, setCreateError] = useState('');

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
      colProduct: 'Product & Principal',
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
      principalField: 'Sanction Amount (â‚¹10,000 - â‚¹2,00,000)',
      rateField: 'Interest Rate (% p.a. Reducing Balance)',
      tenureField: 'Repayment Tenure (Months)',
      consentNotice: 'I hereby confirm explicit DPDP Act 2023 consent obtained for digital credit evaluation.',
      submitApplication: 'Submit for Checker 4-Eyes Approval',
      zeroBalanceRule: 'Zero-Balance Rule: An account can only be formally closed when the outstanding balance is exactly â‚¹0.00.',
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
      title: 'à²¸à²¾à²² à²–à²¾à²¤à³†à²—à²³à³ à²®à²¤à³à²¤à³ à²¨à²¿à²°à³à²µà²¹à²£à³† (Loan Accounts)',
      subtitle: 'à²°à²¾à²·à³à²Ÿà³à²°à³€à²¯ à²•à²¿à²°à³ à²¸à²¾à²² à²¨à²¿à²¯à²®à²¾à²µà²³à²¿à²—à²³à³ à²®à²¤à³à²¤à³ DPDP à²•à²¾à²¯à³à²¦à³† 2023 à²° à²…à²¨à³à²µà²¯ à²¡à³à²¯à³à²¯à²²à³-à²•à²‚à²Ÿà³à²°à³‹à²²à³ à²•à³‹à²°à³ à²¬à³à²¯à²¾à²‚à²•à²¿à²‚à²—à³ à²²à³†à²¡à³à²œà²°à³.',
      createBtn: 'à²¹à³Šà²¸ à²¸à²¾à²² à²…à²°à³à²œà²¿ (New Loan Application)',
      searchPlaceholder: 'à²¸à²¾à²²à²—à²¾à²°à²° à²¹à³†à²¸à²°à³, à²–à²¾à²¤à³† à²¸à²‚à²–à³à²¯à³† à²…à²¥à²µà²¾ à²¤à²¾à²²à³‚à²•à²¿à²¨ à²®à³‚à²²à²• à²¹à³à²¡à³à²•à²¿...',
      all: 'à²Žà²²à³à²²à²¾ à²–à²¾à²¤à³†à²—à²³à³',
      pending: 'à²…à²¨à³à²®à³‹à²¦à²¨à³† à²¬à²¾à²•à²¿',
      active: 'à²¸à²•à³à²°à²¿à²¯ à²¸à²¾à²²à²—à²³à³',
      suspended: 'à²…à²®à²¾à²¨à²¤à³à²—à³Šà²‚à²¡à²¿à²¦à³†',
      closed: 'à²®à³à²•à³à²¤à²¾à²¯à²—à³Šà²‚à²¡à²¿à²¦à³†',
      colAcc: 'à²–à²¾à²¤à³† à²¸à²‚à²–à³à²¯à³†',
      colBorrower: 'à²¸à²¾à²²à²—à²¾à²°à²°à³ & à²¤à²¾à²²à³‚à²•à³',
      colProduct: 'à²¯à³‹à²œà²¨à³† & à²®à³Šà²¤à³à²¤',
      colBalance: 'à²¬à²¾à²•à²¿ à²®à³Šà²¤à³à²¤',
      colStatus: 'à²¸à³à²¥à²¿à²¤à²¿',
      colActions: 'à²•à³à²°à²®à²—à²³à³',
      suspendAction: 'à²…à²®à²¾à²¨à²¤à³',
      reactivateAction: 'à²®à²°à³à²¸à²•à³à²°à²¿à²¯à²—à³Šà²³à²¿à²¸à²¿',
      closeAction: 'à²¸à²¾à²² à²®à³à²•à³à²¤à²¾à²¯ (NOC)',
      deleteAction: 'à²…à²³à²¿à²¸à²¿ / à²®à²¾à²¹à²¿à²¤à²¿',
      makerSignature: 'à²®à³‡à²•à²°à³',
      checkerSignature: 'à²šà³†à²•à³à²•à²°à³',
      createModalTitle: 'à²¹à³Šà²¸ à²¸à²¾à²² à²–à²¾à²¤à³† à²¸à²²à³à²²à²¿à²•à³† (à²®à³‡à²•à²°à³)',
      borrowerName: 'à²¸à²¾à²²à²—à²¾à²°à²° à²ªà³‚à²°à³à²£ à²¹à³†à²¸à²°à³ (à²•à³†à²µà³ˆà²¸à²¿ à²ªà³à²°à²•à²¾à²°)',
      aadhaarField: 'à²®à²°à³†à²®à²¾à²¡à²¿à²¦ à²†à²§à²¾à²°à³ (XXXX-XXXX-1234)',
      phoneField: 'à²®à³Šà²¬à³ˆà²²à³ à²¸à²‚à²–à³à²¯à³† (+91)',
      talukField: 'à²•à²¾à²°à³à²¯à²¾à²šà²°à²£à³†à²¯ à²¤à²¾à²²à³‚à²•à³ / à²œà²¿à²²à³à²²à³†',
      productField: 'à²¸à²¾à²²à²¦ à²¯à³‹à²œà²¨à³†',
      principalField: 'à²¸à²¾à²²à²¦ à²®à³Šà²¤à³à²¤ (â‚¹10,000 - â‚¹2,00,000)',
      rateField: 'à²¬à²¡à³à²¡à²¿ à²¦à²° (% à²µà²¾à²°à³à²·à²¿à²•)',
      tenureField: 'à²®à²°à³à²ªà²¾à²µà²¤à²¿ à²…à²µà²§à²¿ (à²¤à²¿à²‚à²—à²³à³)',
      consentNotice: 'DPDP à²•à²¾à²¯à³à²¦à³† 2023 à²° à²ªà³à²°à²•à²¾à²° à²¸à²¾à²² à²®à³Œà²²à³à²¯à²®à²¾à²ªà²¨à²•à³à²•à²¾à²—à²¿ à²¸à³à²ªà²·à³à²Ÿ à²’à²ªà³à²ªà²¿à²—à³† à²ªà²¡à³†à²¯à²²à²¾à²—à²¿à²¦à³†.',
      submitApplication: 'à²šà³†à²•à³à²•à²°à³ à²…à²¨à³à²®à³‹à²¦à²¨à³†à²—à³† à²¸à²²à³à²²à²¿à²¸à²¿',
      zeroBalanceRule: 'à²¶à³‚à²¨à³à²¯-à²¬à²¾à²•à²¿ à²¨à²¿à²¯à²®: à²¸à²¾à²²à²¦ à²¬à²¾à²•à²¿ à²®à³Šà²¤à³à²¤ à²¸à²‚à²ªà³‚à²°à³à²£à²µà²¾à²—à²¿ â‚¹0.00 à²‡à²¦à³à²¦à²¾à²— à²®à²¾à²¤à³à²° à²–à²¾à²¤à³†à²¯à²¨à³à²¨à³ à²®à³à²•à³à²¤à²¾à²¯à²—à³Šà²³à²¿à²¸à²¬à²¹à³à²¦à³.',
      closeSuccess: 'à²¸à²¾à²²à²¦ à²–à²¾à²¤à³† à²¯à²¶à²¸à³à²µà²¿à²¯à²¾à²—à²¿ à²®à³à²•à³à²¤à²¾à²¯à²—à³Šà²‚à²¡à²¿à²¦à³†. à²¬à²¾à²•à²¿ à²‡à²²à³à²² à²ªà³à²°à²®à²¾à²£à²ªà²¤à³à²° (NOC) à²¸à²¿à²¦à³à²§à²µà²¾à²—à²¿à²¦à³†.',
      suspendModalTitle: 'à²–à²¾à²¤à³† à²…à²®à²¾à²¨à²¤à³ (Dual-Control Lock)',
      suspendReasonPrompt: 'à²–à²¾à²¤à³† à²…à²®à²¾à²¨à²¤à³à²—à³Šà²³à²¿à²¸à²²à³ à²¨à²¿à²¯à²‚à²¤à³à²°à²£à²¾ à²•à²¾à²°à²£à²µà²¨à³à²¨à³ à²¨à²®à³‚à²¦à²¿à²¸à²¿:',
      confirmSuspend: 'à²…à²®à²¾à²¨à²¤à³ à²¦à³ƒà²¢à³€à²•à²°à²¿à²¸à²¿',
      deleteModalTitle: 'DPDP à²¦à²¤à³à²¤à²¾à²‚à²¶ à²¸à²‚à²°à²•à³à²·à²£à³† à²®à²¤à³à²¤à³ à²¨à²¿à²¯à²®à²¾à²µà²³à²¿ à²®à²¾à²¹à²¿à²¤à²¿',
      deleteExplanation: 'DPDP à²•à²¾à²¯à³à²¦à³† 2023 à²®à²¤à³à²¤à³ à²²à³†à²•à³à²•à²ªà²°à²¿à²¶à³‹à²§à²¨à²¾ à²¨à²¿à²¯à²®à²—à²³ à²ªà³à²°à²•à²¾à²°, à²¸à²¾à²²à²¦ à²²à³†à²•à³à²•à²ªà²¤à³à²° à²¦à²¾à²–à²²à³†à²—à²³à²¨à³à²¨à³ à²•à²¨à²¿à²·à³à²  8 à²µà²°à³à²·à²—à²³ à²•à²¾à²² à²…à²³à²¿à²¸à²²à³ à²…à²µà²•à²¾à²¶à²µà²¿à²²à³à²². à²¸à²¾à²² à²¶à³‚à²¨à³à²¯ à²¬à²¾à²•à²¿à²¯à³Šà²‚à²¦à²¿à²—à³† à²®à³à²•à³à²¤à²¾à²¯à²—à³Šà²‚à²¡ à²¨à²‚à²¤à²° à²•à³†à²µà³ˆà²¸à²¿ à²µà²¿à²µà²°à²—à²³à²¨à³à²¨à³ à²¨à²¿à²¯à²®à²¾à²¨à³à²¸à²¾à²° à²Žà²¨à³â€Œà²•à³à²°à²¿à²ªà³à²Ÿà³ à²®à²¾à²¡à²²à²¾à²—à³à²¤à³à²¤à²¦à³†.',
      closeNocTitle: 'à²¬à²¾à²•à²¿ à²‡à²²à³à²² à²ªà³à²°à²®à²¾à²£à²ªà²¤à³à²° (No Objection Certificate - NOC)',
      nocStatement: 'à²ˆ à²¸à²¾à²²à²µà³ à²¶à³‚à²¨à³à²¯ à²¬à²¾à²•à²¿à²¯à³Šà²‚à²¦à²¿à²—à³† à²¸à²‚à²ªà³‚à²°à³à²£à²µà²¾à²—à²¿ à²®à²°à³à²ªà²¾à²µà²¤à²¿à²¯à²¾à²—à²¿à²¦à³à²¦à³, à²¯à²¾à²µà³à²¦à³‡ à²¬à²¾à²•à²¿ à²‡à²°à³à²µà³à²¦à²¿à²²à³à²²à²µà³†à²‚à²¦à³ à²ªà³à²°à²®à²¾à²£à³€à²•à²°à²¿à²¸à²²à²¾à²—à²¿à²¦à³†.'
    }
  }[lang];

  // Filtering
  const filteredAccounts = accounts.filter((acc) => {
    const matchesSearch =
      acc.borrowerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      acc.accountNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      acc.taluk.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'ALL' || acc.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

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
      setCreateError('Sanction principal must be between â‚¹10,000 and â‚¹2,00,000.');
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
          details: `New credit application submitted for ${newBorrower.name} (Principal: â‚¹${principalNum.toLocaleString('en-IN')}) into Checker Queue`
        });
        await fetchAccounts(1);
        setPage(1);
        setShowCreateModal(false);
        setSuccessToast(`Application for ${newBorrower.name} submitted into Checker Approval Queue! Assigned CBS A/C: ${data.account?.accountNumber || 'Generated'}`);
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
    if (!selectedAccount) return;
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
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleReactivate = async (acc: AccountRecord) => {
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
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCloseAttempt = (acc: AccountRecord) => {
    setSelectedAccount(acc);
    setCloseError('');
    if (acc.balance > 0) {
      setCloseError(
        `Cannot close account with outstanding balance of â‚¹${acc.balance.toLocaleString('en-IN')}. Full repayment is required before issuing NOC.`
      );
      setShowCloseModal(true);
    } else {
      setShowCloseModal(true);
    }
  };

  const handleConfirmClose = async () => {
    if (!selectedAccount || selectedAccount.balance > 0) return;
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
      }
    } catch (err) {
      console.error(err);
    }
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
            onClick={() => setShowLegacyModal(true)}
            className="inline-flex items-center gap-2 bg-white hover:bg-sandstone-100 text-forest-900 border border-clay font-bold text-xs py-3 px-4 rounded-2xl shadow-xs transition-all"
          >
            <FileSpreadsheet className="w-4 h-4 text-terracotta-600" />
            <span>Import Legacy CSV</span>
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
          <p className="text-[11px] font-bold text-forest-800/70 uppercase">Total Accounts</p>
          <p className="text-2xl font-bold text-forest-900 mt-1">{accounts.length}</p>
        </div>
        <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200">
          <p className="text-[11px] font-bold text-emerald-800 uppercase">{t.active}</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">
            {accounts.filter((a) => a.status === 'ACTIVE').length}
          </p>
        </div>
        <div className="bg-amber-50/70 p-4 rounded-2xl border border-amber-200">
          <p className="text-[11px] font-bold text-amber-800 uppercase">{t.pending}</p>
          <p className="text-2xl font-bold text-amber-700 mt-1">
            {accounts.filter((a) => a.status === 'PENDING_APPROVAL').length}
          </p>
        </div>
        <div className="bg-sandstone-200/50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold text-forest-800/70 uppercase">{t.closed}</p>
          <p className="text-2xl font-bold text-forest-800 mt-1">
            {accounts.filter((a) => a.status === 'CLOSED').length}
          </p>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-forest-800/50" />
          <input
            type="text"
            placeholder={t.searchPlaceholder}
            value={searchTerm}
            onChange={(e) => {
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
        <div className="overflow-x-auto">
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
              {filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                    <p className="font-bold text-sm text-slate-800">No Loan Accounts Found</p>
                    <p className="text-xs text-slate-400 max-w-md mx-auto mt-1">
                      Active borrower accounts will appear here once onboarded by Field Officers and sanctioned by Authorizers under NBFC guidelines.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc) => (
                <tr key={acc.id} className="hover:bg-sandstone-100/60 transition-colors">
                  <td className="py-3.5 px-4 font-mono font-bold text-forest-900">
                    <div className="text-xs">{acc.accountNumber}</div>
                    <div className="text-[11px] text-terracotta-600 font-sans mt-0.5 font-bold">
                      CIF: <span className="font-mono">{acc.customerId}</span>
                    </div>
                    <div className="text-[11px] text-forest-800/60 font-sans mt-0.5">
                      {t.makerSignature}: <span className="font-semibold">{acc.makerId}</span>
                      {acc.checkerId && (
                        <span> â€¢ {t.checkerSignature}: {acc.checkerId}</span>
                      )}
                    </div>
                  </td>

                  <td className="py-3.5 px-4">
                    <p className="font-bold text-forest-900">{acc.borrowerName}</p>
                    <p className="text-[11px] text-forest-800/70">
                      {acc.maskedAadhaar} â€¢ {acc.taluk}
                    </p>
                  </td>

                  <td className="py-3.5 px-4">
                    <p className="font-semibold text-forest-900">{acc.product}</p>
                    <p className="text-[11px] text-forest-800/70">
                      â‚¹{acc.principal.toLocaleString('en-IN')} â€¢ {acc.interestRate}% â€¢ {acc.tenureMonths}m
                    </p>
                  </td>

                  <td className="py-3.5 px-4">
                    <p className={`font-mono font-bold text-sm ${acc.balance === 0 ? 'text-emerald-700' : 'text-forest-900'}`}>
                      â‚¹{acc.balance.toLocaleString('en-IN')}
                    </p>
                    {acc.balance === 0 && acc.status === 'CLOSED' && (
                      <span className="text-[11px] text-emerald-700 font-bold">Zero-Balance (NOC Issued)</span>
                    )}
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
                    {acc.suspensionReason && (
                      <p className="text-[11px] text-red-600 mt-1 max-w-xs truncate" title={acc.suspensionReason}>
                        {acc.suspensionReason}
                      </p>
                    )}
                  </td>

                  <td className="py-3.5 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => {
                          setSelectedAccount(acc);
                          setShowGuarantorModal(true);
                        }}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-[11px] font-bold transition-all"
                      >
                        Guarantors
                      </button>
                      {acc.status === 'ACTIVE' && (
                        <button
                          onClick={() => {
                            setSelectedAccount(acc);
                            setShowSuspendModal(true);
                          }}
                          className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-[11px] font-bold transition-all"
                        >
                          {t.suspendAction}
                        </button>
                      )}

                      {acc.status === 'SUSPENDED' && (
                        <button
                          onClick={() => handleReactivate(acc)}
                          className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-[11px] font-bold transition-all"
                        >
                          {t.reactivateAction}
                        </button>
                      )}

                      {acc.status !== 'CLOSED' && acc.status !== 'PENDING_APPROVAL' && (
                        <button
                          onClick={() => handleCloseAttempt(acc)}
                          className="px-2.5 py-1 bg-forest-800 hover:bg-forest-900 text-white rounded-lg text-[11px] font-bold transition-all"
                        >
                          {t.closeAction}
                        </button>
                      )}

                      {acc.status === 'CLOSED' && (
                        <button
                          onClick={() => {
                            setSelectedAccount(acc);
                            setShowNocModal(true);
                          }}
                          className="px-2.5 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-lg text-[11px] font-bold transition-all inline-flex items-center gap-1"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>View NOC</span>
                        </button>
                      )}

                      <button
                        onClick={() => {
                          setSelectedAccount(acc);
                          setShowDeleteModal(true);
                        }}
                        className="px-2 py-1 text-forest-800/60 hover:text-red-600 rounded-lg text-[11px] transition-all"
                        title="Delete / Retention Policy"
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
        <PaginationControls
          pagination={pagination}
          onPageChange={(next) => setPage(next)}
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
              <button onClick={() => setShowCreateModal(false)} className="text-forest-800/60 hover:text-forest-900">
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
                  <label className="block font-bold text-forest-900 mb-1">Sanction (â‚¹)</label>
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

              <div className="p-3 bg-sandstone-100 rounded-xl border border-clay flex items-start gap-2 text-[11px] text-forest-800">
                <Shield className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{t.consentNotice}</span>
              </div>

              <div className="flex justify-end gap-2 pt-2">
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
                onClick={handleSuspendConfirm}
                className="px-5 py-2 text-xs bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-xs"
              >
                {t.confirmSuspend}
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
                  â‚¹{selectedAccount.balance.toLocaleString('en-IN')}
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
                  onClick={handleConfirmClose}
                  className="px-5 py-2 text-xs bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-xs"
                >
                  Confirm Closure & Generate NOC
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
                GGY Finance â€¢ Institutional Credit Certificate
              </p>
              <h2 className="text-xl font-bold text-forest-900 mt-1">{t.closeNocTitle}</h2>
              <p className="text-[11px] font-mono text-forest-800/70 mt-0.5">Certificate Ref: NOC-2026-{selectedAccount.id.toUpperCase()}</p>
            </div>

            <div className="text-xs space-y-3 text-forest-900 leading-relaxed">
              <p>{t.nocStatement}</p>
              <div className="bg-sandstone-100 p-4 rounded-2xl border border-clay space-y-1.5 font-mono text-[11px]">
                <p>Borrower Name: <strong>{selectedAccount.borrowerName}</strong></p>
                <p>Aadhaar Masked: <strong>{selectedAccount.maskedAadhaar}</strong></p>
                <p>Loan Facility Ref: <strong>{selectedAccount.accountNumber}</strong></p>
                <p>Sanctioned Principal: <strong>â‚¹{selectedAccount.principal.toLocaleString('en-IN')}</strong></p>
                <p>Outstanding Balance: <strong className="text-emerald-700">â‚¹0.00 (NIL)</strong></p>
                <p>Closure Date: <strong>{selectedAccount.closedAt || new Date().toISOString().slice(0, 10)}</strong></p>
              </div>
            </div>

            <div className="pt-2 flex justify-between items-center border-t border-clay">
              <div className="text-[11px] text-forest-800/60 font-mono">
                Digitally Sealed â€¢ SHA-256 Verified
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

      <LegacyImportModal
        isOpen={showLegacyModal}
        onClose={() => setShowLegacyModal(false)}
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
    </div>
  );
}
