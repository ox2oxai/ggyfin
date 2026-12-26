'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '../../components/language-context';
import { GGYBrandMark } from '../../components/brand-mark';
import { parseJsonSafe } from '../../lib/safe-fetch';
import {
  User,
  KeyRound,
  Shield,
  CreditCard,
  QrCode,
  FileCheck2,
  Download,
  ArrowLeft,
  LogOut,
  CheckCircle2,
  Calendar,
  AlertCircle,
  HelpCircle,
  Phone,
  Copy,
  Check,
  Bell,
  MessageSquare,
  Radio,
  Clock,
  Building2,
  Sliders
} from 'lucide-react';
import { generateUpiUri } from '@nbfc/shared';
import {
  InstitutionConfig,
  getInstitutionConfigSync,
  getInstitutionConfigAsync,
  DEFAULT_INSTITUTION_CONFIG
} from '../../lib/institution';
import {
  GatewayConfig,
  DEFAULT_GATEWAY_CONFIG,
  getGatewayConfigSync,
  getGatewayConfigAsync,
  isAnyCommunicationConfigured
} from '../../lib/gateway-config';

interface BorrowerAccountSummary {
  id?: string;
  accountNumber: string;
  product: string;
  sanctionAmount: number;
  balance: number;
  monthlyEmi: number;
  nextDueDate: string;
  status: 'ACTIVE' | 'CLOSED';
}

interface BorrowerTransaction {
  id: string;
  date: string;
  type: string;
  mode: string;
  amount: number;
  balanceAfter: number;
  utr: string;
  remarks: string;
}

export default function BorrowerPortalPage() {
  const { lang } = useLanguage();
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isTogglingMandate, setIsTogglingMandate] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [borrowerData, setBorrowerData] = useState<{
    customerId: string;
    fullName: string;
    maskedAadhaar: string;
    phone: string;
    taluk: string;
    dpdpConsentDate: string;
    accounts: BorrowerAccountSummary[];
    transactions: BorrowerTransaction[];
    notifications?: Array<{
      id: string;
      messageId: string;
      eventType: string;
      messageText: string;
      dltHeader: string;
      status: string;
      dispatchedAt: string;
      channels: string[];
    }>;
  } | null>(null);
  const [selectedAcc, setSelectedAcc] = useState<BorrowerAccountSummary | null>(null);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showNocModal, setShowNocModal] = useState(false);
  const [instConfig, setInstConfig] = useState<InstitutionConfig>(DEFAULT_INSTITUTION_CONFIG);
  const [gatewayConfig, setGatewayConfig] = useState<GatewayConfig>(DEFAULT_GATEWAY_CONFIG);
  const [copiedPortalUpi, setCopiedPortalUpi] = useState(false);

  // Self-Service Repayment State
  const [repayAmount, setRepayAmount] = useState<number>(0);
  const [repayUtr, setRepayUtr] = useState<string>('');
  const [isSubmittingRepay, setIsSubmittingRepay] = useState(false);
  const [repaySuccessMsg, setRepaySuccessMsg] = useState('');
  const [repayErrorMsg, setRepayErrorMsg] = useState('');

  // e-NACH Mandate State
  const [mandates, setMandates] = useState<any[]>([]);
  const [showMandateModal, setShowMandateModal] = useState(false);
  const [mandateForm, setMandateForm] = useState({
    bankName: 'State Bank of India',
    accountNumberRaw: '',
    ifsc: 'SBIN0002020',
    maxCeiling: 25000
  });
  const [isSavingMandate, setIsSavingMandate] = useState(false);
  const [mandateFeedback, setMandateFeedback] = useState<{ type: 'SUCCESS' | 'ERROR'; message: string } | null>(null);
  const [mandateError, setMandateError] = useState('');
  const mandateAbortRef = React.useRef<AbortController | null>(null);
  const repayLockRef = React.useRef(false);
  const mandateLockRef = React.useRef(false);
  const toggleMandateLockRef = React.useRef(false);

  const fetchMandates = async (cif: string, accNo: string) => {
    mandateAbortRef.current?.abort();
    const ctrl = new AbortController();
    mandateAbortRef.current = ctrl;
    setMandateError('');
    try {
      const res = await fetch(`/api/mandates?customerId=${encodeURIComponent(cif)}&accountNumber=${encodeURIComponent(accNo)}`, { signal: ctrl.signal });
      const data = await parseJsonSafe(res);
      if (ctrl.signal.aborted) return;
      if (res.ok && data.success && Array.isArray(data.mandates)) {
        setMandates(data.mandates);
      } else if (!res.ok || !data.success) {
        setMandateError(data.message || 'Unable to load e-NACH mandates.');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setMandateError('Network error loading e-NACH mandates.');
      }
    }
  };

  React.useEffect(() => {
    let mounted = true;
    const handleConfigUpdate = () => {
      setInstConfig(getInstitutionConfigSync());
    };
    const handleGatewayUpdate = () => {
      setGatewayConfig(getGatewayConfigSync());
    };
    window.addEventListener('nbfc_config_updated', handleConfigUpdate);
    window.addEventListener('nbfc_gateway_config_updated', handleGatewayUpdate);
    window.addEventListener('storage', handleGatewayUpdate);
    getInstitutionConfigAsync().then((c) => { if (mounted) setInstConfig(c); }).catch(() => {});
    getGatewayConfigAsync().then((g) => { if (mounted) setGatewayConfig(g); }).catch(() => {});
    return () => {
      mounted = false;
      mandateAbortRef.current?.abort();
      window.removeEventListener('nbfc_config_updated', handleConfigUpdate);
      window.removeEventListener('nbfc_gateway_config_updated', handleGatewayUpdate);
      window.removeEventListener('storage', handleGatewayUpdate);
    };
  }, []);

  const t = {
    en: {
      portalTitle: 'Borrower Self-Service Portal',
      portalSubtitle: 'Secure digital access for micro-enterprise, dairy, and rural borrowers using your Customer ID (CIF).',
      cifLabel: 'Customer ID (CIF) or Account Number',
      cifHelp: 'Enter your 10-digit Customer ID (CIF) or 16-digit CBS Account Number.',
      passwordLabel: 'Password / MPIN',
      signInBtn: 'Sign In to Borrower Portal',
      welcome: 'Welcome,',
      profileTitle: 'Customer Identity & DPDP Rights Profile',
      aadhaar: 'Masked Aadhaar',
      phone: 'Mobile',
      district: 'Location',
      dpdpConsent: 'DPDP Act Consent',
      myFacilities: 'My Loan Facilities',
      accNum: 'CBS Account Number',
      principal: 'Sanction',
      balance: 'Outstanding Balance',
      emi: 'Monthly Installment',
      dueDate: 'Due Date',
      status: 'Status',
      payUpi: 'Pay via UPI QR',
      viewNoc: 'Download NOC',
      signOut: 'Sign Out',
      activeStatus: 'Active',
      closedStatus: 'Fully Repaid (Closed)'
    },
    kn: {
      portalTitle: 'ಗ್ರಾಹಕರ ಸ್ವಯಂ-ಸೇವಾ ಪೋರ್ಟಲ್ (Borrower Portal)',
      portalSubtitle: 'ನಿಮ್ಮ ಗ್ರಾಹಕ ಸಂಖ್ಯೆ (Customer ID / CIF) ಬಳಸಿ ನಿಮ್ಮ ಸಾಲದ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ.',
      cifLabel: 'ಗ್ರಾಹಕ ಸಂಖ್ಯೆ (Customer ID / CIF) ಅಥವಾ ಖಾತೆ ಸಂಖ್ಯೆ',
      cifHelp: 'ನಿಮ್ಮ 10-ಅಂಕಿಯ ಗ್ರಾಹಕ ಸಂಖ್ಯೆ ಅಥವಾ 16-ಅಂಕಿಯ ಖಾತೆ ಸಂಖ್ಯೆಯನ್ನು ನಮೂದಿಸಿ.',
      passwordLabel: 'ಪಾಸ್‌ವರ್ಡ್ / ಎಂ-ಪಿನ್ (MPIN)',
      signInBtn: 'ಪೋರ್ಟಲ್ ಪ್ರವೇಶಿಸಿ',
      welcome: 'ಸುಸ್ವಾಗತ,',
      profileTitle: 'ಗ್ರಾಹಕ ವಿವರ ಮತ್ತು DPDP ಹಕ್ಕುಗಳು',
      aadhaar: 'ಮರೆಮಾಡಿದ ಆಧಾರ್',
      phone: 'ಮೊಬೈಲ್',
      district: 'ಸ್ಥಳ',
      dpdpConsent: 'DPDP ಒಪ್ಪಿಗೆ',
      myFacilities: 'ನನ್ನ ಸಾಲದ ಖಾತೆಗಳು',
      accNum: 'ಖಾತೆ ಸಂಖ್ಯೆ',
      principal: 'ಸಾಲದ ಮೊತ್ತ',
      balance: 'ಬಾಕಿ ಮೊತ್ತ',
      emi: 'ಮಾಸಿಕ ಕಂತು',
      dueDate: 'ಕೊನೆಯ ದಿನಾಂಕ',
      status: 'ಸ್ಥಿತಿ',
      payUpi: 'ಯುಪಿಐ ಮೂಲಕ ಪಾವತಿಸಿ',
      viewNoc: 'NOC ಡೌನ್‌ಲೋಡ್',
      signOut: 'ಲಾಗ್ ಔಟ್',
      activeStatus: 'ಸಕ್ರಿಯ',
      closedStatus: 'ಸಂಪೂರ್ಣ ಮರುಪಾವತಿಯಾಗಿದೆ'
    }
  }[lang];

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoggingIn) return;
    setLoginError('');
    setIsLoggingIn(true);

    try {
      const res = await fetch('/api/portal/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: customerId.trim(), password: password.trim() })
      });

      const data = await res.json();
      if (data.success && data.profile) {
        const p = data.profile;
        setBorrowerData({
          customerId: p.cifNumber,
          fullName: p.fullName,
          maskedAadhaar: p.maskedAadhaar || 'XXXX-XXXX-8421',
          phone: p.phone,
          taluk: p.taluk || p.address || 'Karnataka Operational Cluster',
          dpdpConsentDate: p.joinedAt ? new Date(p.joinedAt).toISOString().slice(0, 10) : '2026-04-10',
          accounts: p.accounts && p.accounts.length > 0 ? p.accounts : (p.activeAccount ? [{
            id: p.activeAccount.id,
            accountNumber: p.activeAccount.accountNumber,
            product: p.activeAccount.loanPurpose,
            sanctionAmount: p.activeAccount.principal,
            balance: p.activeAccount.currentBalance,
            monthlyEmi: p.activeAccount.emiAmount,
            nextDueDate: '2026-12-05',
            status: p.activeAccount.status === 'CLOSED' ? 'CLOSED' : 'ACTIVE'
          }] : []),
          transactions: p.recentTransactions || [],
          notifications: p.notifications || []
        });
        fetchMandates(p.cifNumber, p.activeAccount?.accountNumber || (p.accounts?.[0]?.accountNumber || ''));
        setIsLoggedIn(true);
        return;
      } else {
        setLoginError(data.message || 'No borrower record found for this Customer ID (CIF) or Account Number. Please verify your details or contact your branch.');
      }
    } catch {
      setLoginError('Unable to connect to verification server. Please verify your network and retry.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleOpenUpi = (acc: BorrowerAccountSummary) => {
    setSelectedAcc(acc);
    setRepayAmount(acc.monthlyEmi || Math.min(5000, acc.balance));
    setRepayUtr('');
    setRepaySuccessMsg('');
    setRepayErrorMsg('');
    setShowQrModal(true);
  };

  const handleConfirmRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLoan || repayLockRef.current || isSubmittingRepay) return;

    setRepayErrorMsg('');
    setRepaySuccessMsg('');

    const cleanUtr = repayUtr.trim();
    if (!/^[A-Za-z0-9]{10,22}$/.test(cleanUtr)) {
      setRepayErrorMsg('Please enter a valid 12-digit UPI Transaction Reference Number (UTR).');
      return;
    }

    const amt = Number(repayAmount);
    if (!Number.isFinite(amt) || amt < 1 || amt > 100000) {
      setRepayErrorMsg('Repayment amount must be between ₹1 and ₹1,00,000 (Statutory UPI Cap).');
      return;
    }

    repayLockRef.current = true;
    setIsSubmittingRepay(true);
    try {
      // Find UUID for active loan account
      const accountId = activeLoan.id;
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId,
          accountNumber: activeLoan.accountNumber,
          amount: amt,
          mode: 'UPI',
          notes: `Borrower Self-Repayment via UPI. UTR: ${cleanUtr}`
        })
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data.success) {
        const newBal = data.transaction?.balance_after !== undefined
          ? Number(data.transaction.balance_after)
          : Math.max(0, activeLoan.balance - amt);

        // Update state across accounts and transactions
        setBorrowerData((prev) => {
          if (!prev) return null;
          const updatedAccounts: BorrowerAccountSummary[] = prev.accounts.map((a) => {
            if (a.accountNumber === activeLoan.accountNumber) {
              return {
                ...a,
                balance: newBal,
                status: newBal === 0 ? 'CLOSED' : a.status
              };
            }
            return a;
          });

          const newTxn: BorrowerTransaction = {
            id: data.transaction?.id || `TXN-${Date.now()}`,
            date: new Date().toISOString(),
            type: 'REPAYMENT',
            mode: 'UPI',
            amount: amt,
            balanceAfter: newBal,
            utr: cleanUtr,
            remarks: `Borrower Self-Repayment via UPI. UTR: ${cleanUtr}`
          };

          return {
            ...prev,
            accounts: updatedAccounts,
            transactions: [newTxn, ...(prev.transactions || [])]
          };
        });

        setSelectedAcc((prev) => prev ? {
          ...prev,
          balance: newBal,
          status: newBal === 0 ? 'CLOSED' : prev.status
        } : null);

        setRepaySuccessMsg(`Repayment of ₹${amt.toLocaleString('en-IN')} recorded successfully! Clearance Ref: ${data.transaction?.txn_ref_number || cleanUtr}. Updated balance: ₹${newBal.toLocaleString('en-IN')}`);
        setRepayUtr('');
      } else {
        setRepayErrorMsg(data.message || 'Failed to record repayment. Please contact branch.');
      }
    } catch {
      setRepayErrorMsg('Network error confirming payment. Please retry.');
    } finally {
      repayLockRef.current = false;
      setIsSubmittingRepay(false);
    }
  };

  const currentBorrower = borrowerData || {
    customerId: '',
    fullName: '',
    maskedAadhaar: '',
    phone: '',
    taluk: '',
    dpdpConsentDate: '',
    accounts: [] as BorrowerAccountSummary[],
    transactions: [] as BorrowerTransaction[],
    notifications: [] as Array<{
      id: string;
      messageId: string;
      eventType: string;
      messageText: string;
      dltHeader: string;
      status: string;
      dispatchedAt: string;
      channels: string[];
    }>
  };

  const activeLoan = selectedAcc || (currentBorrower.accounts.length > 0 ? currentBorrower.accounts[0] : null);
  const upiUri = activeLoan ? generateUpiUri({
    vpa: instConfig.upiVpa || 'ggycollect@icici',
    payeeName: instConfig.upiPayeeName || instConfig.organizationName || 'GGY Finance Ltd',
    amount: activeLoan.monthlyEmi || 5000,
    transactionRef: `EMI-${activeLoan.accountNumber.slice(-6)}`,
    accountNumber: activeLoan.accountNumber
  }) : '';

  const activeMandate = mandates.find((m) => m.accountNumber === activeLoan?.accountNumber) || (mandates.length > 0 ? mandates[0] : null);

  const handleRegisterMandate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLoan || mandateLockRef.current || isSavingMandate) return;

    const rawAcc = mandateForm.accountNumberRaw.replace(/\D/g, '');
    if (!rawAcc || rawAcc.length < 9) {
      setMandateFeedback({ type: 'ERROR', message: 'Please enter a valid bank account number (at least 9 digits).' });
      return;
    }

    const cleanIfsc = mandateForm.ifsc.trim().toUpperCase();
    if (!cleanIfsc || cleanIfsc.length !== 11) {
      setMandateFeedback({ type: 'ERROR', message: 'IFSC code must be exactly 11 characters (e.g. SBIN0002020).' });
      return;
    }

    const ceilingNum = Number(mandateForm.maxCeiling);
    if (!Number.isFinite(ceilingNum) || ceilingNum < 5000) {
      setMandateFeedback({ type: 'ERROR', message: 'Maximum mandate ceiling must be at least ₹5,000.' });
      return;
    }

    mandateLockRef.current = true;
    try {
      setIsSavingMandate(true);
      setMandateFeedback(null);
      const res = await fetch('/api/mandates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REGISTER_MANDATE',
          customerId: currentBorrower.customerId,
          accountNumber: activeLoan.accountNumber,
          bankName: mandateForm.bankName,
          accountNumberRaw: rawAcc,
          ifsc: cleanIfsc,
          maxCeiling: ceilingNum
        })
      });

      const data = await parseJsonSafe(res);
      if (res.ok && data.success) {
        setMandateFeedback({ type: 'SUCCESS', message: data.message });
        await fetchMandates(currentBorrower.customerId, activeLoan.accountNumber);
        setTimeout(() => {
          setShowMandateModal(false);
          setMandateFeedback(null);
        }, 1800);
      } else {
        setMandateFeedback({ type: 'ERROR', message: data.message || 'Failed to register mandate' });
      }
    } catch {
      setMandateFeedback({ type: 'ERROR', message: 'Network error registering mandate. Please retry.' });
    } finally {
      mandateLockRef.current = false;
      setIsSavingMandate(false);
    }
  };

  const handleToggleMandate = async (mandate: any) => {
    if (toggleMandateLockRef.current || isTogglingMandate) return;
    toggleMandateLockRef.current = true;
    setIsTogglingMandate(true);
    setMandateError('');
    try {
      const nextStatus = mandate.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
      const res = await fetch('/api/mandates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TOGGLE_MANDATE',
          umrn: mandate.umrn,
          accountNumber: mandate.accountNumber,
          status: nextStatus
        })
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data.success && activeLoan) {
        await fetchMandates(currentBorrower.customerId, activeLoan.accountNumber);
      } else if (!res.ok || !data.success) {
        setMandateError(data.message || 'Failed to update mandate status.');
      }
    } catch {
      setMandateError('Network error updating mandate status.');
    } finally {
      toggleMandateLockRef.current = false;
      setIsTogglingMandate(false);
    }
  };

  const handlePortalSignOut = () => {
    setIsLoggedIn(false);
    setBorrowerData(null);
    setSelectedAcc(null);
    setMandates([]);
    setCustomerId('');
    setPassword('');
    setLoginError('');
    setRepayUtr('');
    setRepaySuccessMsg('');
    setShowQrModal(false);
    setShowNocModal(false);
    setShowMandateModal(false);
  };

  return (
    <div className="min-h-screen bg-sandstone-100 flex flex-col justify-between">
      {/* Top Bar */}
      <header className="bg-forest-900 text-sandstone-100 py-3.5 px-4 sm:px-8 border-b border-forest-800">
        <div className="max-w-6xl mx-auto flex justify-between items-center">
          <Link href="/" className="flex items-center gap-2.5">
            <GGYBrandMark size="sm" />
            <div>
              <span className="font-bold text-sm sm:text-base tracking-tight text-white block leading-tight">
                GGY Finance
              </span>
              <span className="text-[11px] text-terracotta-400 font-bold tracking-wider uppercase block">
                {t.portalTitle}
              </span>
            </div>
          </Link>

          {isLoggedIn ? (
            <button
              onClick={handlePortalSignOut}
              className="inline-flex items-center gap-1.5 text-xs bg-forest-800 hover:bg-forest-700 text-sandstone-200 py-1.5 px-3 rounded-lg border border-forest-700 transition-all"
            >
              <LogOut className="w-3.5 h-3.5 text-terracotta-400" />
              <span>{t.signOut}</span>
            </button>
          ) : (
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs text-sandstone-300 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Home</span>
            </Link>
          )}
        </div>
      </header>

      {/* Main Body */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 lg:p-8">
        {!isLoggedIn ? (
          /* LOGIN SCREEN */
          <div className="max-w-md mx-auto my-8">
            <div className="bg-sandstone-50 p-6 sm:p-8 rounded-3xl border border-clay shadow-md space-y-5">
              <div className="text-center space-y-1">
                <div className="w-12 h-12 rounded-2xl bg-terracotta-50 text-terracotta-600 flex items-center justify-center mx-auto border border-terracotta-200">
                  <User className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-bold text-forest-900">{t.portalTitle}</h2>
                <p className="text-xs text-forest-900/85">{t.portalSubtitle}</p>
              </div>

              {loginError && (
                <div className="p-3 bg-red-50 border border-red-200 text-xs text-red-800 rounded-xl font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleLogin} className="space-y-4 text-xs">
                <div>
                  <label className="block font-bold text-forest-900 mb-1">{t.cifLabel}</label>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      value={customerId}
                      onChange={(e) => setCustomerId(e.target.value)}
                      placeholder="e.g. 1084000039"
                      className="w-full px-3 py-2.5 bg-sandstone-100 border border-clay rounded-xl font-mono text-forest-900 font-bold focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                    />
                  </div>
                  <p className="text-[11px] text-forest-900/80 mt-1">{t.cifHelp}</p>
                </div>

                <div>
                  <label className="block font-bold text-forest-900 mb-1">{t.passwordLabel}</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                  />
                </div>

                <div className="p-3 bg-sandstone-100 rounded-xl border border-clay text-[11px] text-forest-800/80 flex items-start gap-2">
                  <Shield className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>Protected by 256-bit encryption. Conforms to UIDAI Aadhaar masking and DPDP Act 2023.</span>
                </div>

                <button
                  type="submit"
                  className="w-full py-3 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-md transition-all text-xs"
                >
                  {t.signInBtn}
                </button>
              </form>
            </div>
          </div>
        ) : (
          /* AUTHENTICATED BORROWER DASHBOARD */
          <div className="space-y-6">
            {/* Welcome & Profile Card */}
            <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-clay pb-4">
                <div>
                  <p className="text-xs text-forest-900/85 font-semibold">{t.welcome}</p>
                  <h2 className="text-xl sm:text-2xl font-bold text-forest-900">
                    {currentBorrower.fullName}
                  </h2>
                </div>

                <div className="bg-forest-900 text-sandstone-100 px-3.5 py-1.5 rounded-xl text-xs font-mono">
                  CIF: <strong>{currentBorrower.customerId}</strong>
                </div>
              </div>

              {/* Profile KYC Details */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-sandstone-100 p-3 rounded-xl border border-clay">
                  <p className="text-[11px] text-forest-900/80 uppercase font-bold">{t.aadhaar}</p>
                  <p className="font-mono font-bold text-forest-900 mt-0.5">{currentBorrower.maskedAadhaar}</p>
                </div>
                <div className="bg-sandstone-100 p-3 rounded-xl border border-clay">
                  <p className="text-[11px] text-forest-900/80 uppercase font-bold">{t.phone}</p>
                  <p className="font-mono font-bold text-forest-900 mt-0.5">+91 {currentBorrower.phone}</p>
                </div>
                <div className="bg-sandstone-100 p-3 rounded-xl border border-clay">
                  <p className="text-[11px] text-forest-900/80 uppercase font-bold">{t.district}</p>
                  <p className="font-bold text-forest-900 mt-0.5">{currentBorrower.taluk}</p>
                </div>
                <div className="bg-sandstone-100 p-3 rounded-xl border border-clay">
                  <p className="text-[11px] text-forest-900/80 uppercase font-bold">{t.dpdpConsent}</p>
                  <p className="font-bold text-emerald-700 mt-0.5">Active ({currentBorrower.dpdpConsentDate})</p>
                </div>
              </div>
            </div>

            {/* Linked Loan Facilities */}
            <div className="space-y-4">
              <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-terracotta-600" />
                <span>{t.myFacilities} (Linked to CIF: {currentBorrower.customerId})</span>
              </h3>

              {currentBorrower.accounts.length === 0 ? (
                <div className="bg-sandstone-50 p-8 rounded-3xl border border-clay text-center text-xs text-forest-900/80">
                  <CreditCard className="w-8 h-8 text-forest-800/30 mx-auto mb-2" />
                  <p className="font-bold text-forest-900 text-sm">No Active Loan Facilities</p>
                  <p className="mt-1">All loan facilities linked to this Customer ID have been completed or are in processing.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {currentBorrower.accounts.map((acc) => (
                    <div
                      key={acc.accountNumber}
                      className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-4 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex justify-between items-start gap-2">
                          <div>
                            <p className="text-[11px] font-mono text-forest-900/80 uppercase font-bold">16-Digit CBS Account</p>
                            <p className="font-mono font-bold text-forest-900 text-sm">{acc.accountNumber}</p>
                          </div>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              acc.status === 'ACTIVE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-sandstone-200 text-forest-800'
                            }`}
                          >
                            {acc.status === 'ACTIVE' ? t.activeStatus : t.closedStatus}
                          </span>
                        </div>

                        <h4 className="font-bold text-sm text-forest-900 mt-2">{acc.product}</h4>

                        <div className="grid grid-cols-2 gap-2 text-xs pt-3 font-medium">
                          <div>
                            <p className="text-[11px] text-forest-900/80">{t.principal}:</p>
                            <p className="font-mono font-bold text-forest-900">₹{acc.sanctionAmount.toLocaleString('en-IN')}</p>
                          </div>
                          <div>
                            <p className="text-[11px] text-forest-900/80">{t.balance}:</p>
                            <p className={`font-mono font-bold ${acc.balance === 0 ? 'text-emerald-700' : 'text-forest-900'}`}>
                              ₹{acc.balance.toLocaleString('en-IN')}
                            </p>
                          </div>
                          {acc.status === 'ACTIVE' && (
                            <>
                              <div>
                                <p className="text-[11px] text-forest-900/80">{t.emi}:</p>
                                <p className="font-mono font-bold text-terracotta-600">₹{acc.monthlyEmi.toLocaleString('en-IN')}</p>
                              </div>
                              <div>
                                <p className="text-[11px] text-forest-900/80">{t.dueDate}:</p>
                                <p className="font-bold text-forest-900">{acc.nextDueDate}</p>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-clay flex justify-end gap-2">
                        {acc.status === 'ACTIVE' ? (
                          <button
                            onClick={() => handleOpenUpi(acc)}
                            className="w-full py-2.5 bg-forest-800 hover:bg-forest-900 text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5 text-terracotta-400" />
                            <span>{t.payUpi}</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => setShowNocModal(true)}
                            className="w-full py-2.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{t.viewNoc}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* NPCI e-NACH Auto-Debit Mandate Card */}
            <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-terracotta-600" />
                    <h3 className="font-bold text-base text-forest-900">NPCI e-NACH Auto-Debit Mandate</h3>
                  </div>
                  <p className="text-xs text-forest-900/85 mt-0.5">
                    Automated monthly EMI auto-clearance from your bank account via the NPCI Clearing Network.
                  </p>
                </div>
                {activeLoan && activeLoan.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMandateFeedback(null);
                      setShowMandateModal(true);
                    }}
                    className="px-3.5 py-1.5 bg-forest-800 hover:bg-forest-900 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
                  >
                    <Sliders className="w-3.5 h-3.5 text-terracotta-400" />
                    <span>{activeMandate ? 'Update Mandate' : 'Setup e-Mandate'}</span>
                  </button>
                )}
              </div>

              {activeMandate ? (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-white p-4 rounded-2xl border border-clay/60 text-xs font-medium">
                  <div>
                    <p className="text-[11px] text-forest-900/80 uppercase font-bold">Bank &amp; Destination</p>
                    <p className="font-bold text-forest-900">{activeMandate.bankName}</p>
                    <p className="text-[11px] font-mono text-forest-900/85">{activeMandate.maskedAccountNumber}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-forest-900/80 uppercase font-bold">IFSC Code</p>
                    <p className="font-mono font-bold text-forest-900">{activeMandate.ifsc}</p>
                    <p className="text-[11px] text-emerald-700 font-bold">RTGS/NEFT/NACH</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-forest-900/80 uppercase font-bold">Mandate UMRN</p>
                    <p className="font-mono font-bold text-forest-900">{activeMandate.umrn}</p>
                    <p className="text-[11px] text-forest-900/80">Max Ceiling: ₹{activeMandate.maxCeiling.toLocaleString('en-IN')}</p>
                  </div>
                  <div className="flex flex-col justify-between items-start sm:items-end">
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
                      activeMandate.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {activeMandate.status === 'ACTIVE' ? '● Auto-Debit Active' : '⏸ Auto-Debit Paused'}
                    </span>
                    <button
                      type="button"
                      disabled={isTogglingMandate}
                      onClick={() => handleToggleMandate(activeMandate)}
                      className="text-[11px] font-bold text-forest-800 hover:text-forest-900 underline mt-2 cursor-pointer disabled:opacity-50"
                    >
                      {isTogglingMandate ? 'Updating...' : activeMandate.status === 'ACTIVE' ? 'Pause Auto-Debit' : 'Resume Auto-Debit'}
                    </button>
                  </div>
                </div>
              ) : mandateError ? (
                <div className="p-4 bg-red-50 rounded-2xl border border-red-200 text-xs text-red-900 flex items-center justify-between gap-3">
                  <span>{mandateError}</span>
                  {activeLoan && (
                    <button
                      type="button"
                      onClick={() => fetchMandates(currentBorrower.customerId, activeLoan.accountNumber)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-800 font-bold text-[11px] cursor-pointer"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ) : (
                <div className="p-4 bg-amber-50 rounded-2xl border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  <div>
                    <p className="font-bold">No Active e-NACH Mandate Registered</p>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      Setup an e-Mandate to ensure hassle-free, on-time repayments without manual UPI transfers or cash collections.
                    </p>
                  </div>
                  {activeLoan && activeLoan.status === 'ACTIVE' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMandateFeedback(null);
                        setShowMandateModal(true);
                      }}
                      className="px-3.5 py-1.5 bg-amber-800 hover:bg-amber-900 text-white rounded-xl text-xs font-bold shrink-0 cursor-pointer shadow-xs"
                    >
                      Register e-Mandate
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Live Passbook & Transaction Ledger */}
            <div className="space-y-4 pt-2">
              <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
                <FileCheck2 className="w-5 h-5 text-emerald-700" />
                <span>Repayment Passbook &amp; Transaction Statements</span>
              </h3>

              {currentBorrower.transactions.length === 0 ? (
                <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay text-center text-xs text-forest-900/80">
                  <p className="font-bold text-forest-900">No Transactions Yet</p>
                  <p className="mt-0.5">Repayments made via UPI QR or branch collections will reflect immediately in this live ledger.</p>
                </div>
              ) : (
                <div className="bg-sandstone-50 rounded-3xl border border-clay overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-sandstone-100 border-b border-clay text-forest-900/85 uppercase text-[11px] font-bold tracking-wider">
                        <tr>
                          <th className="py-3 px-4">Date &amp; Time</th>
                          <th className="py-3 px-4">Type</th>
                          <th className="py-3 px-4">Mode</th>
                          <th className="py-3 px-4">Transaction Ref (UTR)</th>
                          <th className="py-3 px-4 text-right">Amount</th>
                          <th className="py-3 px-4 text-right">Balance After</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-clay text-forest-900">
                        {currentBorrower.transactions.map((tx) => (
                          <tr key={tx.id} className="hover:bg-sandstone-100/50 transition-colors">
                            <td className="py-3 px-4 font-mono text-[11px] text-forest-800/80">
                              {tx.date ? new Date(tx.date).toISOString().replace('T', ' ').slice(0, 16) : 'Recent'}
                            </td>
                            <td className="py-3 px-4">
                              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                tx.type === 'REPAYMENT' ? 'bg-emerald-100 text-emerald-800' : 'bg-sandstone-200 text-forest-800'
                              }`}>
                                {tx.type}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px] font-bold text-forest-800">{tx.mode}</td>
                            <td className="py-3 px-4 font-mono text-[11px] font-bold text-forest-900">{tx.utr}</td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                              ₹{tx.amount.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-forest-900">
                              ₹{tx.balanceAfter.toLocaleString('en-IN')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Statutory Communications & TRAI DLT Alert Log (Conditionally Visible if Gateways Active) */}
            {isAnyCommunicationConfigured(gatewayConfig) && (
              <div className="space-y-4 pt-2">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                  <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
                    <Bell className="w-5 h-5 text-terracotta-600" />
                    <span>Official Statutory Notices &amp; TRAI DLT Alerts</span>
                  </h3>
                  <span className="text-[11px] font-bold text-forest-800 bg-sandstone-200 px-2.5 py-1 rounded-full border border-clay flex items-center gap-1.5 font-mono">
                    <Radio className="w-3 h-3 text-emerald-600 animate-pulse" />
                    <span>DLT Registered: {gatewayConfig.sms.senderHeader || 'GGYFIN'}</span>
                  </span>
                </div>

                {!currentBorrower.notifications || currentBorrower.notifications.length === 0 ? (
                  <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay text-center text-xs text-forest-900/80 space-y-1">
                    <MessageSquare className="w-7 h-7 text-forest-800/30 mx-auto mb-1" />
                    <p className="font-bold text-forest-900">No Notifications on Record</p>
                    <p className="text-[11px]">Statutory sanction, repayment, and closure SMS alerts sent to +91-{currentBorrower.phone || 'registered mobile'} will reflect here in real time.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {currentBorrower.notifications.map((notif) => (
                      <div
                        key={notif.id}
                        className="bg-sandstone-50 p-4 sm:p-5 rounded-2xl border border-clay shadow-xs space-y-2 hover:bg-sandstone-100/60 transition-colors"
                      >
                        <div className="flex flex-wrap justify-between items-center gap-2">
                          <div className="flex items-center gap-2">
                            <span className="bg-forest-900 text-amber-400 font-mono text-[11px] font-bold px-2 py-0.5 rounded-md tracking-wider">
                              {notif.dltHeader || gatewayConfig.sms.senderHeader || 'GGYFIN'}
                            </span>
                            <span className="text-xs font-bold text-forest-900">
                              {notif.eventType.replace(/_/g, ' ')}
                            </span>
                            <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                              {notif.status}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-forest-900/80 font-mono">
                            <Clock className="w-3 h-3" />
                            <span>{notif.dispatchedAt ? new Date(notif.dispatchedAt).toISOString().replace('T', ' ').slice(0, 16) : 'Just now'}</span>
                          </div>
                        </div>

                        <div className="p-3 bg-white/90 rounded-xl border border-clay/60 font-mono text-xs text-forest-900 leading-relaxed shadow-2xs">
                          {notif.messageText}
                        </div>

                        <div className="flex justify-between items-center text-[11px] text-forest-900/80 pt-1">
                          <span className="flex items-center gap-1.5 font-sans">
                            Delivered to: <strong>+91-{currentBorrower.phone}</strong> via {Array.isArray(notif.channels) ? notif.channels.join(' & ') : 'SMS & WhatsApp'}
                          </span>
                          <span className="font-mono text-emerald-700 font-bold">TRAI TCCCPR Compliant</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* QR REPAYMENT & UTR SUBMISSION MODAL */}
      {showQrModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-sandstone-50 max-w-sm w-full rounded-3xl p-6 border border-clay shadow-2xl space-y-4 text-center max-h-[90vh] overflow-y-auto">
            <h4 className="font-bold text-base text-forest-900">Instant UPI Repayment</h4>
            <p className="text-xs text-forest-900/85">
              Scan with PhonePe, Google Pay, Paytm, or BHIM, then enter your UTR to credit your loan account.
            </p>

            <div className="p-4 bg-white rounded-2xl border-2 border-forest-900 flex flex-col items-center space-y-3">
              <div className="w-36 h-36 flex items-center justify-center p-1 border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                {instConfig.qrImageUrl ? (
                  <img src={instConfig.qrImageUrl} alt="Merchant Collection QR" className="w-full h-full object-contain" />
                ) : (
                  <QrCode className="w-32 h-32 text-forest-900" />
                )}
              </div>
              <div className="text-center space-y-1">
                <p className="text-xs font-bold text-forest-900">
                  {instConfig.upiPayeeName || instConfig.organizationName || 'GGY Finance Ltd'}
                </p>
                <div className="flex items-center justify-center gap-1.5">
                  <span className="text-xs font-mono font-bold text-forest-800 bg-sandstone-100 px-2 py-0.5 rounded-md border border-clay">
                    {instConfig.upiVpa || 'ggycollect@icici'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                        navigator.clipboard.writeText(instConfig.upiVpa || 'ggycollect@icici');
                        setCopiedPortalUpi(true);
                        setTimeout(() => setCopiedPortalUpi(false), 2000);
                      }
                    }}
                    className="p-1 rounded-md bg-forest-100 text-forest-800 hover:bg-forest-200 cursor-pointer"
                    title="Copy UPI ID"
                  >
                    {copiedPortalUpi ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            {repaySuccessMsg ? (
              <div className="p-3 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-xl text-xs font-bold space-y-2 text-left">
                <div className="flex items-center gap-1.5 text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Payment Successfully Recorded!</span>
                </div>
                <p className="text-[11px] font-normal leading-relaxed">{repaySuccessMsg}</p>
                <button
                  type="button"
                  onClick={() => setShowQrModal(false)}
                  className="w-full py-2 mt-1 bg-emerald-700 text-white rounded-lg text-xs font-bold"
                >
                  Close Receipt
                </button>
              </div>
            ) : (
              <form onSubmit={handleConfirmRepayment} className="space-y-3 text-left pt-2 border-t border-clay">
                {repayErrorMsg && (
                  <div className="p-2.5 bg-red-50 border border-red-200 text-red-800 rounded-xl text-[11px] font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    <span>{repayErrorMsg}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-forest-900 mb-1">
                    Installment Amount (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="100000"
                    required
                    value={repayAmount}
                    onChange={(e) => setRepayAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-clay rounded-xl font-mono font-bold text-forest-900 text-xs outline-hidden focus:ring-2 focus:ring-terracotta-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-forest-900 mb-1">
                    12-Digit UPI Reference (UTR)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={22}
                    placeholder="e.g. 202611281234"
                    value={repayUtr}
                    onChange={(e) => setRepayUtr(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-clay rounded-xl font-mono text-forest-900 text-xs outline-hidden focus:ring-2 focus:ring-terracotta-500"
                  />
                  <p className="text-[11px] text-forest-900/80 mt-0.5">Found on your PhonePe/GPay payment success receipt</p>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowQrModal(false)}
                    className="flex-1 py-2.5 bg-sandstone-200 text-forest-900 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingRepay}
                    className="flex-1 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>{isSubmittingRepay ? 'Recording...' : 'Confirm Repayment'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* NOC MODAL */}
      {showNocModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-sandstone-50 max-w-lg w-full rounded-3xl p-6 sm:p-8 border-2 border-forest-900 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="text-center border-b-2 border-forest-900 pb-3">
              <span className="text-[11px] uppercase font-mono tracking-widest text-terracotta-600 block">
                GGY FINANCE LIMITED • RURAL CORE BANKING
              </span>
              <h3 className="font-bold text-lg text-forest-900 tracking-tight">
                No Objection Certificate (NOC) &amp; Loan Clearance
              </h3>
              <p className="text-[11px] text-forest-900/80 font-mono mt-0.5">
                Ref: NOC-{activeLoan?.accountNumber?.replace(/\D/g, '').slice(-8) || '20261128'}-NIL
              </p>
            </div>

            <div className="p-4 bg-sandstone-100 rounded-2xl border border-clay space-y-2 text-xs font-mono text-forest-900">
              <div className="flex justify-between border-b border-clay/60 pb-1.5">
                <span className="text-forest-900/85">Borrower Full Name:</span>
                <strong>{currentBorrower.fullName}</strong>
              </div>
              <div className="flex justify-between border-b border-clay/60 pb-1.5">
                <span className="text-forest-900/85">Customer ID (CIF):</span>
                <strong>{currentBorrower.customerId}</strong>
              </div>
              <div className="flex justify-between border-b border-clay/60 pb-1.5">
                <span className="text-forest-900/85">CBS Account Number:</span>
                <strong>{activeLoan?.accountNumber || 'N/A'}</strong>
              </div>
              <div className="flex justify-between border-b border-clay/60 pb-1.5">
                <span className="text-forest-900/85">Credit Facility Purpose:</span>
                <strong>{activeLoan?.product || 'Micro-Enterprise Facility'}</strong>
              </div>
              <div className="flex justify-between border-b border-clay/60 pb-1.5">
                <span className="text-forest-900/85">Original Sanction:</span>
                <strong>₹{activeLoan?.sanctionAmount?.toLocaleString('en-IN') || '0'}</strong>
              </div>
              <div className="flex justify-between pt-0.5">
                <span className="text-forest-900/85">Total Outstanding Liability:</span>
                <strong className="text-emerald-700 font-bold">₹0.00 (NIL / ZERO LIABILITY)</strong>
              </div>
            </div>

            <p className="text-[11px] text-forest-800/80 leading-relaxed">
              This document certifies that the loan facility referenced above has been fully repaid and liquidated with zero residual balance. The institution holds no further lien, charge, or encumbrance on the borrower in respect of this account.
            </p>

            <div className="flex justify-between items-center text-[11px] text-forest-900/80 pt-2 border-t border-clay">
              <span>SOL: Karnataka Rural Operational Center (2020)</span>
              <span>Issued Under RBI Digital NBFC Guidelines</span>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowNocModal(false)}
                className="px-4 py-2 text-xs border border-clay rounded-xl text-forest-800 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-5 py-2 text-xs bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Print Official Certificate</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* e-NACH REGISTRATION MODAL */}
      {showMandateModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-sandstone-50 max-w-md w-full rounded-3xl p-6 sm:p-8 border-2 border-forest-900 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-clay pb-3">
              <div>
                <h4 className="font-bold text-base text-forest-900 flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-terracotta-600" />
                  <span>Setup e-NACH Auto-Debit Mandate</span>
                </h4>
                <p className="text-[11px] text-forest-900/85 mt-0.5">
                  Link your savings bank account for automated monthly recurring clearing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMandateModal(false)}
                className="p-1 hover:bg-sandstone-200 rounded-lg text-forest-800"
              >
                ✕
              </button>
            </div>

            {mandateFeedback && (
              <div
                className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 ${
                  mandateFeedback.type === 'SUCCESS'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-red-50 text-red-800 border border-red-200'
                }`}
              >
                {mandateFeedback.type === 'SUCCESS' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                )}
                <span>{mandateFeedback.message}</span>
              </div>
            )}

            <form onSubmit={handleRegisterMandate} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-forest-900 mb-1">Destination Bank Name</label>
                <select
                  value={mandateForm.bankName}
                  onChange={(e) => setMandateForm({ ...mandateForm, bankName: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-clay rounded-xl text-forest-900 font-semibold outline-hidden focus:ring-2 focus:ring-terracotta-500"
                >
                  <option value="State Bank of India">State Bank of India (SBI)</option>
                  <option value="Canara Bank">Canara Bank</option>
                  <option value="HDFC Bank">HDFC Bank</option>
                  <option value="ICICI Bank">ICICI Bank</option>
                  <option value="Karnataka Bank">Karnataka Bank</option>
                  <option value="Bank of Baroda">Bank of Baroda</option>
                  <option value="Union Bank of India">Union Bank of India</option>
                  <option value="Punjab National Bank">Punjab National Bank</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-forest-900 mb-1">Savings Account Number</label>
                <input
                  type="text"
                  required
                  placeholder="Enter 9 to 18-digit account number"
                  value={mandateForm.accountNumberRaw}
                  onChange={(e) => setMandateForm({ ...mandateForm, accountNumberRaw: e.target.value.replace(/\D/g, '') })}
                  className="w-full px-3 py-2 bg-white border border-clay rounded-xl font-mono text-forest-900 outline-hidden focus:ring-2 focus:ring-terracotta-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-forest-900 mb-1">IFSC Code (11 Chars)</label>
                  <input
                    type="text"
                    required
                    maxLength={11}
                    placeholder="e.g. SBIN0002020"
                    value={mandateForm.ifsc}
                    onChange={(e) => setMandateForm({ ...mandateForm, ifsc: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 bg-white border border-clay rounded-xl font-mono text-forest-900 uppercase font-bold outline-hidden focus:ring-2 focus:ring-terracotta-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-forest-900 mb-1">Max Ceiling (₹)</label>
                  <input
                    type="number"
                    min={5000}
                    max={100000}
                    step={1000}
                    value={mandateForm.maxCeiling}
                    onChange={(e) => setMandateForm({ ...mandateForm, maxCeiling: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-white border border-clay rounded-xl font-mono text-forest-900 font-bold outline-hidden focus:ring-2 focus:ring-terracotta-500"
                  />
                </div>
              </div>

              <div className="p-3 bg-sandstone-100 rounded-xl border border-clay/60 text-[11px] text-forest-800/80 leading-relaxed">
                <p>
                  <strong>Statutory NPCI Disclosure:</strong> By registering this e-Mandate, you authorize GGY Finance Limited to initiate monthly recurring debit requests up to ₹{Number(mandateForm.maxCeiling).toLocaleString('en-IN')} towards your loan installment.
                </p>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowMandateModal(false)}
                  className="flex-1 py-2.5 bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 font-bold rounded-xl text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingMandate}
                  className="flex-1 py-2.5 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl text-xs transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Building2 className="w-3.5 h-3.5 text-terracotta-400" />
                  <span>{isSavingMandate ? 'Registering with NPCI...' : 'Register e-Mandate'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="bg-forest-900 text-sandstone-300 text-[11px] py-4 px-4 text-center border-t border-forest-800">
        <p>
          GGY Finance Borrower Self-Service Portal • National Micro-Lending Platform • DPDP Act 2023 Compliant • Powered by{' '}
          <a
            href="https://oxtoox.com"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-amber-300 hover:text-white underline underline-offset-2 transition-colors"
          >
            oxtoox.com
          </a>
        </p>
      </footer>
    </div>
  );
}
