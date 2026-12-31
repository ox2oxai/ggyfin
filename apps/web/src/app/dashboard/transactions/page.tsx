'use client';

import React, { useState } from 'react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import { useFormDraft } from '../../../lib/use-form-draft';
import { DraftBanner } from '../../../components/DraftBanner';
import { useLanguage } from '../../../components/language-context';
import { recordAuditLog } from '../../../lib/audit';
import { parseJsonSafe } from '../../../lib/safe-fetch';
import {
  ArrowLeftRight,
  QrCode,
  Banknote,
  Send,
  CheckCircle2,
  Download,
  ShieldCheck,
  Search,
  X,
  Building2,
  RefreshCw,
  Play,
  Check,
  AlertCircle,
  Radio,
  Webhook
} from 'lucide-react';
import {
  GatewayConfig,
  DEFAULT_GATEWAY_CONFIG,
  getGatewayConfigSync,
  getGatewayConfigAsync,
  isAnyCommunicationConfigured,
  isWebhookConfigured
} from '../../../lib/gateway-config';

interface LedgerEntry {
  id: string;
  timestamp: string;
  customerId: string;
  accountNumber: string;
  borrowerName: string;
  type: 'DISBURSEMENT' | 'UPI_REPAYMENT' | 'CASH_COLLECTION' | 'INTEREST_ACCRUAL';
  debit: number;
  credit: number;
  balanceAfter: number;
  makerId: string;
  checkerId?: string;
  referenceId: string;
  status: 'SETTLED' | 'PENDING_VERIFICATION';
}

const INITIAL_LEDGER: LedgerEntry[] = [];

export default function TransactionsPage() {
  const { lang } = useLanguage();
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [liveAccounts, setLiveAccounts] = useState<Array<{ accountNumber: string; borrowerName: string; customerId: string; balance: number }>>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [hasUrlAcc, setHasUrlAcc] = useState(() => typeof window !== 'undefined' && Boolean(new URLSearchParams(window.location.search).get('account')));
  const [isSubmittingTxn, setIsSubmittingTxn] = useState(false);
  const [verifyingTxnId, setVerifyingTxnId] = useState<string | null>(null);

  React.useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const acc = sp.get('account');
    if (acc) {
      setHasUrlAcc(true);
      setSearchTerm(acc);
      setUpiForm((prev) => ({ ...prev, accountNumber: acc }));
      setCashForm((prev) => ({ ...prev, accountNumber: acc }));
    }
  }, []);

  const [activeTab, setActiveTab] = useState<'LEDGER' | 'UPI_SIM' | 'CASH_ENTRY' | 'NACH_CLEARING' | 'SUSPENSE_QUEUE'>('LEDGER');
  const [searchTerm, setSearchTerm] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [suspenseItems, setSuspenseItems] = useState<any[]>([]);
  const [matchAccMap, setMatchAccMap] = useState<Record<string, string>>({});
  const [isLoadingSuspense, setIsLoadingSuspense] = useState(false);
  const [resolvingSuspenseId, setResolvingSuspenseId] = useState<string | null>(null);
  const suspenseLockRef = React.useRef(false);

  const loadSuspenseQueue = async () => {
    setIsLoadingSuspense(true);
    try {
      const res = await fetch('/api/webhooks/bank?status=SUSPENSE_24H_SLA', { cache: 'no-store' });
      const data = await res.json();
      if (data.success && Array.isArray(data.webhooks)) {
        setSuspenseItems(data.webhooks);
      } else {
        setToastMsg(data.message || 'Failed to load VA suspense queue.');
      }
    } catch {
      setToastMsg('Network error loading VA suspense queue.');
    } finally {
      setIsLoadingSuspense(false);
    }
  };

  const handleResolveSuspense = async (webhookId: string, resolution: 'MATCH_TO_LOAN' | 'REFUND_TO_REMITTER') => {
    if (suspenseLockRef.current || resolvingSuspenseId) return;
    const targetAcc = (matchAccMap[webhookId] || '').trim();
    if (resolution === 'MATCH_TO_LOAN' && !/^\d{10,18}$/.test(targetAcc)) {
      setToastMsg('Enter a valid 16-digit Loan Account Number before matching.');
      return;
    }
    suspenseLockRef.current = true;
    setResolvingSuspenseId(webhookId);
    try {
      const res = await fetch('/api/webhooks/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RESOLVE_SUSPENSE',
          webhookId,
          resolution,
          accountNumber: targetAcc
        })
      });
      const data = await res.json();
      if (data.success) {
        setToastMsg(`Suspense item ${resolution === 'MATCH_TO_LOAN' ? 'matched to loan' : 'refunded to remitter'}.`);
        await loadSuspenseQueue();
      } else {
        setToastMsg(data.message || 'Suspense resolution failed.');
      }
    } catch {
      setToastMsg('Network error resolving suspense.');
    } finally {
      suspenseLockRef.current = false;
      setResolvingSuspenseId(null);
    }
  };

  // e-NACH Batch Clearing State
  const [isRunningNach, setIsRunningNach] = useState(false);
  const [nachBatchResult, setNachBatchResult] = useState<any | null>(null);
  const [gatewayConfig, setGatewayConfig] = useState<GatewayConfig>(DEFAULT_GATEWAY_CONFIG);
  const nachLockRef = React.useRef(false);
  const txnLockRef = React.useRef(false);

  const handleExecuteNachBatch = async () => {
    if (nachLockRef.current || isRunningNach) return;
    nachLockRef.current = true;
    setIsRunningNach(true);
    try {
      let staffId = '202012';
      try {
        const sess = localStorage.getItem('nbfc_staff_session');
        if (sess) {
          const p = JSON.parse(sess);
          if (p.staffNumber) staffId = p.staffNumber;
        }
      } catch {}

      const res = await fetch('/api/mandates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'EXECUTE_BATCH_AUTODEBIT',
          staffId
        })
      });

      const data = await parseJsonSafe(res);
      if (data.success && data.summary) {
        setNachBatchResult(data.summary);
        await fetchData();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'NACH_BATCH_CLEARED',
          target: data.summary.batchRef,
          details: `Monthly NPCI e-NACH clearing batch ${data.summary.batchRef} executed. Cleared ${data.summary.processedCount} accounts totaling ₹${data.summary.totalDebited.toLocaleString('en-IN')}`
        });
        setErrorMsg('');
        setToastMsg(`NPCI e-NACH Clearing Run Succeeded! Cleared ₹${data.summary.totalDebited.toLocaleString('en-IN')} across ${data.summary.processedCount} accounts.`);
      } else {
        setToastMsg('');
        setErrorMsg(data.message || 'NACH batch clearing failed.');
      }
    } catch (err) {
      console.error('Failed to run NACH batch:', err);
      setToastMsg('');
      setErrorMsg('Network error executing NACH batch clearing.');
    } finally {
      setIsRunningNach(false);
    }
  };

  const [txnPage, setTxnPage] = useState(1);
  const [txnPagination, setTxnPagination] = useState<PaginationMeta | null>(null);
  const [expandedTxnId, setExpandedTxnId] = useState<string | null>(null);
  const txnAbortRef = React.useRef<AbortController | null>(null);

  const formatIstShort = (raw: string) => {
    const dt = new Date(raw);
    if (Number.isNaN(dt.getTime())) return raw;
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(dt);
  };

  const fetchData = async (targetPage = txnPage) => {
    txnAbortRef.current?.abort();
    const ctrl = new AbortController();
    txnAbortRef.current = ctrl;
    try {
      setIsLoading(true);
      const qs = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());
      const [resTxn, resAcc] = await Promise.all([
        fetch(`/api/transactions?${qs.toString()}`, { signal: ctrl.signal }),
        fetch('/api/accounts?page=1&pageSize=50', { signal: ctrl.signal })
      ]);
      const dataTxn = await resTxn.json();
      const dataAcc = await resAcc.json();
      if (ctrl.signal.aborted) return;

      if (dataTxn.success && Array.isArray(dataTxn.transactions)) {
        setLedger(dataTxn.transactions);
        setTxnPagination(dataTxn.pagination || null);
      }
      if (dataAcc.success && Array.isArray(dataAcc.accounts)) {
        setLiveAccounts(dataAcc.accounts);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') { console.error('Failed to fetch transactions/accounts:', err); setErrorMsg('Unable to load ledger data. Please retry.'); }
    } finally {
      if (!ctrl.signal.aborted) setIsLoading(false);
    }
  };

  const initialTxnLoadRef = React.useRef(true);
  React.useEffect(() => {
    if (initialTxnLoadRef.current) {
      initialTxnLoadRef.current = false;
      fetchData(txnPage);
      return;
    }
    const delay = searchTerm ? 250 : 0;
    const timer = setTimeout(() => {
      fetchData(txnPage);
    }, delay);
    return () => clearTimeout(timer);
  }, [txnPage, searchTerm]);

  React.useEffect(() => {
    let mounted = true;
    const handleGatewayUpdate = () => {
      setGatewayConfig(getGatewayConfigSync());
    };
    window.addEventListener('nbfc_gateway_config_updated', handleGatewayUpdate);
    window.addEventListener('storage', handleGatewayUpdate);
    getGatewayConfigAsync().then((cfg) => { if (mounted) setGatewayConfig(cfg); }).catch(() => {});
    return () => {
      mounted = false;
      txnAbortRef.current?.abort();
      window.removeEventListener('nbfc_gateway_config_updated', handleGatewayUpdate);
      window.removeEventListener('storage', handleGatewayUpdate);
    };
  }, []);

  // UPI Simulation Form State
  const [upiForm, setUpiForm] = useState({
    accountNumber: '',
    customerId: '',
    borrowerName: '',
    amount: 5000,
    utr: '202611149814'
  });

  // Cash Entry Form State
  const [cashForm, setCashForm] = useState({
    accountNumber: '',
    customerId: '',
    borrowerName: '',
    amount: 4500,
    fieldOfficer: 'field_officer',
    receiptNumber: 'RCPT-KA-45210'
  });

  const { hasRestoredDraft: hasUpiDraft, lastSavedAt: upiSavedAt, clearDraft: clearUpiDraft } = useFormDraft({
    formKey: 'txn_upi',
    value: upiForm,
    skipRestore: hasUrlAcc,
    enabled: Boolean(upiForm.accountNumber || upiForm.borrowerName),
    onRestore: (d: any) => setUpiForm((prev) => ({ ...prev, ...d }))
  });
  const { hasRestoredDraft: hasCashDraft, lastSavedAt: cashSavedAt, clearDraft: clearCashDraft } = useFormDraft({
    formKey: 'txn_cash',
    value: cashForm,
    skipRestore: hasUrlAcc,
    enabled: Boolean(cashForm.accountNumber || cashForm.borrowerName),
    onRestore: (d: any) => setCashForm((prev) => ({ ...prev, ...d }))
  });

  // Sync session field officer
  React.useEffect(() => {
    try {
      const rawSession = localStorage.getItem('nbfc_staff_session');
      if (rawSession) {
        const s = JSON.parse(rawSession);
        if (s.username) {
          setCashForm((prev) => ({ ...prev, fieldOfficer: s.username }));
        }
      }
    } catch {}
  }, []);

  const t = {
    en: {
      title: 'Ledger & Financial Transactions',
      subtitle: 'Immutable double-entry general ledger with NPCI UPI auto-reconciliation and dual-control cash credits.',
      tabLedger: 'General Ledger View',
      tabUpi: 'Simulate Inward UPI Repayment',
      tabCash: 'Doorstep Cash Collection & Verification',
      colTxnId: 'Txn ID & Ref',
      colDateTime: 'Timestamp',
      colAccount: 'Account & Borrower',
      colType: 'Type',
      colDebit: 'Debit (Dr)',
      colCredit: 'Credit (Cr)',
      colBalance: 'Running Balance',
      colDualControl: 'Maker / Checker Signatures',
      colStatus: 'Status',
      verifyCashBtn: 'Verify Cash (Checker)',
      exportCsv: 'Export Audit CSV',
      disbursement: 'Disbursement',
      upiRepayment: 'UPI Inward Credit',
      cashRepayment: 'Doorstep Cash Credit',
      upiSimulatorTitle: 'Trigger NPCI Inward UPI Repayment Webhook',
      upiSimulatorDesc: 'Simulate an instant UPI repayment received from PhonePe / Google Pay / BHIM QR with real-time balance credit.',
      fireUpiWebhook: 'Confirm UPI Repayment Credit',
      cashEntryTitle: 'Record Field Cash Receipt (Maker)',
      cashEntryDesc: 'Field officer records cash collected at borrower doorstep. It enters Pending Verification until verified by Branch Manager.',
      submitCashEntry: 'Record Cash Receipt',
      totalDisbursed: 'Total Disbursed',
      totalCollected: 'Total Repayments Collected',
      activeLedgerCount: 'Total Transactions'
    },
    kn: {
      title: 'ಲೆಡ್ಜರ್ ಮತ್ತು ಹಣಕಾಸು ವಹಿವಾಟುಗಳು (Transactions & Ledger)',
      subtitle: 'ಆರ್.ಬಿ.ಐ ನಿಯಮಾವಳಿಗಳ ಅನ್ವಯ ಡಬಲ್-ಎಂಟ್ರಿ ಜನರಲ್ ಲೆಡ್ಜರ್ ಮತ್ತು ಯುಪಿಐ ತ್ವರಿತ ಜಮಾ ವ್ಯವಸ್ಥೆ.',
      tabLedger: 'ಲೆಡ್ಜರ್ ವೀಕ್ಷಣೆ (Ledger View)',
      tabUpi: 'ಯುಪಿಐ ಮರುಪಾವತಿ ಸಿಮ್ಯುಲೇಟರ್ (UPI Repayment)',
      tabCash: 'ನಗದು ಸಂಗ್ರಹ ಮತ್ತು ಪರಿಶೀಲನೆ (Cash Collection)',
      colTxnId: 'ವಹಿವಾಟು ಸಂಖ್ಯೆ & ಉಲ್ಲೇಖ',
      colDateTime: 'ದಿನಾಂಕ & ಸಮಯ',
      colAccount: 'ಖಾತೆ & ಸಾಲಗಾರರು',
      colType: 'ವಿಧ (Type)',
      colDebit: 'ಡೆಬಿಟ್ (ಖರ್ಚು)',
      colCredit: 'ಕ್ರೆಡಿಟ್ (ಜಮಾ)',
      colBalance: 'ಪ್ರಸ್ತುತ ಬಾಕಿ',
      colDualControl: 'ಮೇಕರ್ / ಚೆಕ್ಕರ್ ಸಹಿ',
      colStatus: 'ಸ್ಥಿತಿ',
      verifyCashBtn: 'ನಗದು ಪರಿಶೀಲಿಸಿ (ಚೆಕ್ಕರ್)',
      exportCsv: 'ಆಡಿಟ್ CSV ಡೌನ್‌ಲೋಡ್',
      disbursement: 'ಸಾಲ ವಿತರಣೆ (Disbursement)',
      upiRepayment: 'ಯುಪಿಐ ಜಮಾ (UPI Credit)',
      cashRepayment: 'ಮನೆಬಾಗಿಲಿನ ನಗದು ಜಮಾ',
      upiSimulatorTitle: 'NPCI ಯುಪಿಐ ಮರುಪಾವತಿ ವೆಬ್‌ಹುಕ್ ಪ್ರಕ್ರಿಯೆ',
      upiSimulatorDesc: 'PhonePe / GPay ಮೂಲಕ ಬಂದ ಯುಪಿಐ ಪಾವತಿಯನ್ನು ತಕ್ಷಣವೇ ಖಾತೆಗೆ ಜಮಾ ಮಾಡಿ ಬಾಕಿ ಮೊತ್ತವನ್ನು ಕಡಿಮೆ ಮಾಡುತ್ತದೆ.',
      fireUpiWebhook: 'ಯುಪಿಐ ಪಾವತಿ ದೃಢೀಕರಿಸಿ',
      cashEntryTitle: 'ಕ್ಷೇತ್ರ ನಗದು ರಶೀದಿ ದಾಖಲಿಸಿ (ಮೇಕರ್)',
      cashEntryDesc: 'ಫೀಲ್ಡ್ ಆಫೀಸರ್ ಸಂಗ್ರಹಿಸಿದ ನಗದನ್ನು ನಮೂದಿಸುತ್ತಾರೆ. ಶಾಖಾ ವ್ಯವಸ್ಥಾಪಕರು ಪರಿಶೀಲಿಸಿದ ನಂತರವೇ ಖಾತೆಗೆ ಜಮೆಯಾಗುತ್ತದೆ.',
      submitCashEntry: 'ನಗದು ದಾಖಲಿಸಿ',
      totalDisbursed: 'ಒಟ್ಟು ಸಾಲ ವಿತರಣೆ',
      totalCollected: 'ಒಟ್ಟು ಮರುಪಾವತಿ ಸಂಗ್ರಹ',
      activeLedgerCount: 'ಒಟ್ಟು ವಹಿವಾಟುಗಳು'
    }
  }[lang];

  // Calculated Stats
  const totalDebit = ledger.reduce((sum, item) => sum + item.debit, 0);
  const totalCredit = ledger.reduce((sum, item) => (item.status === 'SETTLED' ? sum + item.credit : sum), 0);

  // Filtered Ledger
  const filteredLedger = ledger.filter(
    (item) =>
      item.accountNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.borrowerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.referenceId.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const handleSimulateUpi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txnLockRef.current || isSubmittingTxn) return;
    if (!upiForm.accountNumber || !upiForm.borrowerName) {
      setToastMsg('');
      setErrorMsg('Please specify a valid borrower account and name.');
      return;
    }

    const upiAmount = Number(upiForm.amount);
    if (isNaN(upiAmount) || upiAmount <= 0 || upiAmount > 100000) {
      setToastMsg('');
      setErrorMsg('UPI repayment amount must be a positive number up to ₹1,00,000.');
      return;
    }

    txnLockRef.current = true;
    setErrorMsg('');
    setIsSubmittingTxn(true);
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountNumber: upiForm.accountNumber,
          amount: upiAmount,
          mode: 'UPI',
          utrNumber: `UTR:${upiForm.utr}`,
          remarks: `Repayment received via UPI (UTR: ${upiForm.utr}) for ${upiForm.borrowerName}`
        })
      });

      const data = await parseJsonSafe(res);
      if (data.success) {
        await fetchData();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'UPI_PAYMENT_CONFIRMED',
          target: upiForm.accountNumber,
          details: `Repayment credit of ₹${upiAmount.toLocaleString('en-IN')} settled via UPI UTR ${upiForm.utr} for ${upiForm.borrowerName}`
        });
        setActiveTab('LEDGER');
        setToastMsg(`₹${upiAmount.toLocaleString('en-IN')} successfully credited via UPI UTR ${upiForm.utr}!`);
        clearUpiDraft();
        setUpiForm({
          ...upiForm,
          utr: '2026111498' + Math.floor(1000 + Math.random() * 9000)
        });
        setTimeout(() => setToastMsg(''), 5000);
      } else {
        setToastMsg('');
        setErrorMsg(data.message || 'Payment processing failed');
      }
    } catch (err) {
      console.error(err);
      setToastMsg('');
      setErrorMsg('Network error processing UPI payment');
    } finally {
      txnLockRef.current = false;
      setIsSubmittingTxn(false);
    }
  };

  const handleRecordCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txnLockRef.current || isSubmittingTxn) return;
    if (!cashForm.accountNumber || !cashForm.borrowerName) {
      setToastMsg('');
      setErrorMsg('Please specify a valid borrower account and name.');
      return;
    }

    const cashAmount = Number(cashForm.amount);
    if (isNaN(cashAmount) || cashAmount <= 0 || cashAmount > 200000) {
      setToastMsg('');
      setErrorMsg('Cash collection amount must be between ₹1 and ₹2,00,000 (Statutory Income Tax Act Sec 269ST limit).');
      return;
    }

    txnLockRef.current = true;
    txnLockRef.current = true;
    setErrorMsg('');
    setIsSubmittingTxn(true);
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountNumber: cashForm.accountNumber,
          amount: cashAmount,
          mode: 'CASH',
          isPendingCash: true,
          makerId: cashForm.fieldOfficer,
          utrNumber: cashForm.receiptNumber,
          remarks: `Doorstep cash collection by ${cashForm.fieldOfficer}. Receipt: ${cashForm.receiptNumber}`
        })
      });

      const data = await parseJsonSafe(res);
      if (data.success) {
        await fetchData();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'CASH_RECEIPT_RECORDED',
          target: cashForm.accountNumber,
          details: `Field Officer recorded doorstep cash receipt ${cashForm.receiptNumber} for ₹${cashAmount.toLocaleString('en-IN')}`
        });
        setActiveTab('LEDGER');
        setToastMsg(`Cash entry of ₹${cashAmount.toLocaleString('en-IN')} recorded for ${cashForm.borrowerName} (Pending Counter Verification)!`);
        clearCashDraft();
        setCashForm({
          ...cashForm,
          receiptNumber: 'RCPT-KA-' + Math.floor(10000 + Math.random() * 90000)
        });
        setTimeout(() => setToastMsg(''), 5000);
      } else {
        setToastMsg('');
        setErrorMsg(data.message || 'Cash entry recording failed');
      }
    } catch (err) {
      console.error(err);
      setToastMsg('');
      setErrorMsg('Network error recording cash entry');
    } finally {
      setIsSubmittingTxn(false);
    }
  };

  const handleVerifyCash = async (item: LedgerEntry) => {
    if (verifyingTxnId) return;
    setVerifyingTxnId(item.id);
    let activeChecker = '202012';
    try {
      const rawSession = localStorage.getItem('nbfc_staff_session');
      if (rawSession) {
        const s = JSON.parse(rawSession);
        if (s.staffNumber) activeChecker = s.staffNumber;
      }
    } catch {}

    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'VERIFY_CASH',
          transactionId: item.id,
          accountNumber: item.accountNumber,
          receiptNumber: item.referenceId,
          checkerId: activeChecker
        })
      });
      const data = await res.json();
      if (data.success) {
        await fetchData();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'CASH_RECEIPT_VERIFIED',
          target: item.accountNumber,
          details: `Branch Manager (${activeChecker}) verified and deposited field cash ${item.referenceId}. ₹${item.credit.toLocaleString('en-IN')} confirmed into branch SOL cash vault for ${item.borrowerName}`
        });
        setToastMsg(`Manager verified cash collection ${item.referenceId}. ₹${item.credit} confirmed into branch SOL cash vault!`);
        setTimeout(() => setToastMsg(''), 5000);
      } else {
        setToastMsg('');
        setErrorMsg(data.message || 'Failed to verify cash collection');
      }
    } catch (err) {
      console.error(err);
      setToastMsg('');
      setErrorMsg('Network error during cash verification');
    } finally {
      setVerifyingTxnId(null);
    }
  };

  const handleExportCsv = () => {
    const headers = 'TxnID,Timestamp,AccountNumber,Borrower,Type,Debit,Credit,BalanceAfter,Maker,Checker,Reference,Status\n';
    const rows = ledger
      .map(
        (l) =>
          `"${l.id}","${l.timestamp}","${l.accountNumber}","${l.borrowerName}","${l.type}",${l.debit},${l.credit},${l.balanceAfter},"${l.makerId}","${l.checkerId || ''}","${l.referenceId}","${l.status}"`
      )
      .join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `GGY_Audit_Ledger_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Toast */}
      {errorMsg && (<div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-2xl flex items-center justify-between text-xs font-bold shadow-xs"><div className="flex items-center gap-2"><AlertCircle className="w-4 h-4 text-red-600" /><span>{errorMsg}</span></div><button type="button" onClick={() => setErrorMsg('')} aria-label="Dismiss error"><X className="w-4 h-4" /></button></div>)}
      {toastMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl flex items-center justify-between text-xs font-bold shadow-md animate-fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{toastMsg}</span>
          </div>
          <button onClick={() => setToastMsg('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-forest-900 tracking-tight flex items-center gap-2.5">
            <ArrowLeftRight className="w-6 h-6 text-terracotta-600" />
            <span>{t.title}</span>
          </h2>
          <p className="text-xs text-forest-800/80 mt-1 max-w-2xl">{t.subtitle}</p>
        </div>

        <button
          onClick={handleExportCsv}
          className="inline-flex items-center gap-2 bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 font-bold text-xs py-2.5 px-4 rounded-xl border border-clay transition-all shrink-0"
        >
          <Download className="w-4 h-4 text-forest-800" />
          <span>{t.exportCsv}</span>
        </button>
      </div>

      {/* Financial KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-sandstone-50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold text-forest-900/85 uppercase">{t.totalDisbursed} (Debits)</p>
          <p className="text-2xl font-bold text-forest-900 mt-1">
            ₹{totalDebit.toLocaleString('en-IN')}
          </p>
        </div>

        <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200">
          <p className="text-[11px] font-bold text-emerald-800 uppercase">{t.totalCollected} (Credits)</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">
            ₹{totalCredit.toLocaleString('en-IN')}
          </p>
        </div>

        <div className="bg-sandstone-200/50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold text-forest-900/85 uppercase">{t.activeLedgerCount}</p>
          <p className="text-2xl font-bold text-forest-900 mt-1">{ledger.length}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-clay pb-2">
        <button
          onClick={() => setActiveTab('LEDGER')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'LEDGER'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          {t.tabLedger}
        </button>
        <button
          onClick={() => setActiveTab('UPI_SIM')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 ${
            activeTab === 'UPI_SIM'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          <QrCode className="w-3.5 h-3.5 text-terracotta-400" />
          <span>{t.tabUpi}</span>
        </button>
        <button
          onClick={() => setActiveTab('CASH_ENTRY')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 ${
            activeTab === 'CASH_ENTRY'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          <Banknote className="w-3.5 h-3.5 text-emerald-600" />
          <span>{t.tabCash}</span>
        </button>
        <button
          onClick={() => setActiveTab('NACH_CLEARING')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 ${
            activeTab === 'NACH_CLEARING'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          <Building2 className="w-3.5 h-3.5 text-terracotta-400" />
          <span>NPCI e-NACH Clearing Run</span>
        </button>
        <button
          onClick={() => { setActiveTab('SUSPENSE_QUEUE'); loadSuspenseQueue(); }}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 ${
            activeTab === 'SUSPENSE_QUEUE'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          <Webhook className="w-3.5 h-3.5 text-amber-500" />
          <span>VA Suspense (24h SLA)</span>
        </button>
      </div>

      {/* TAB 1: LEDGER VIEW */}
      {activeTab === 'LEDGER' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-forest-900/75" />
              <input
                type="text"
                placeholder="Search transaction, account or UTR..."
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setTxnPage(1);
                }}
                className="w-full pl-9 pr-3 py-2 bg-sandstone-50 border border-clay rounded-xl text-xs text-forest-900"
              />
            </div>
          </div>

          <div className="bg-sandstone-50 rounded-3xl border border-clay shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-sandstone-200/70 border-b border-clay text-forest-900 font-bold">
                  <tr>
                    <th className="py-3 px-4">Date &amp; Ref</th>
                    <th className="py-3 px-4">{t.colAccount}</th>
                    <th className="py-3 px-4">{t.colType}</th>
                    <th className="py-3 px-4 text-right">Amount &amp; Balance</th>
                    <th className="py-3 px-4 text-right">{t.colStatus}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-clay/40 font-medium">
                  {isLoading && filteredLedger.length === 0 ? (<tr><td colSpan={5} className="py-16 text-center text-xs text-forest-800">Loading ledger transactions...</td></tr>) : filteredLedger.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-forest-900/80">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <ArrowLeftRight className="w-8 h-8 text-forest-800/30" />
                          <p className="font-bold text-forest-900 text-sm">No Transactions Recorded</p>
                          <p className="text-xs text-forest-900/80 max-w-sm">
                            Cash collections, UPI settlements, and loan disbursements will appear here in real-time as operations occur.
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredLedger.map((item) => {
                      const isExpanded = expandedTxnId === item.id;
                      return (
                        <React.Fragment key={item.id}>
                          <tr
                            onClick={() => setExpandedTxnId(isExpanded ? null : item.id)}
                            className="hover:bg-sandstone-100/60 transition-colors cursor-pointer"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-semibold text-forest-900">{formatIstShort(item.timestamp)}</div>
                              <div className="text-[11px] font-mono text-forest-800/80">{item.referenceId}</div>
                            </td>

                            <td className="py-3 px-4">
                              <div className="font-bold text-forest-900">{item.borrowerName}</div>
                              <div className="text-[11px] font-mono text-forest-800/80">
                                {item.accountNumber ? `A/C ••${String(item.accountNumber).slice(-4)}` : 'A/C —'}
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                  item.type === 'DISBURSEMENT'
                                    ? 'bg-amber-100 text-amber-900'
                                    : item.type === 'UPI_REPAYMENT'
                                    ? 'bg-emerald-100 text-emerald-900'
                                    : item.type === 'CASH_COLLECTION'
                                    ? 'bg-blue-100 text-blue-900'
                                    : 'bg-sandstone-200 text-forest-900'
                                }`}
                              >
                                {item.type}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-right font-mono whitespace-nowrap">
                              <div className={`font-bold ${item.debit > 0 ? 'text-terracotta-600' : item.credit > 0 ? 'text-emerald-700' : 'text-forest-900'}`}>
                                {item.debit > 0 ? `-₹${item.debit.toLocaleString('en-IN')}` : item.credit > 0 ? `+₹${item.credit.toLocaleString('en-IN')}` : '₹0'}
                              </div>
                              <div className="text-[11px] text-forest-800/80">
                                Bal: ₹{item.balanceAfter.toLocaleString('en-IN')}
                              </div>
                            </td>

                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2">
                                {item.status === 'SETTLED' ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px]">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Settled</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={verifyingTxnId === item.id}
                                    onClick={(e) => { e.stopPropagation(); handleVerifyCash(item); }}
                                    className="disabled:opacity-50 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold shadow-xs transition-all"
                                  >
                                    {t.verifyCashBtn}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={(e) => { e.stopPropagation(); setExpandedTxnId(isExpanded ? null : item.id); }}
                                  className="text-[11px] font-bold text-terracotta-700 hover:underline cursor-pointer"
                                >
                                  {isExpanded ? 'Hide ▲' : 'Details ▼'}
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-white/90">
                              <td colSpan={5} className="px-4 py-3 text-xs border-t border-clay/30">
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                  <div>
                                    <div className="text-[11px] font-bold text-forest-800/70">Transaction ID</div>
                                    <div className="font-mono text-[11px] text-forest-900 break-all">{item.id}</div>
                                  </div>
                                  <div>
                                    <div className="text-[11px] font-bold text-forest-800/70">Full CBS A/C &amp; CIF</div>
                                    <div className="font-mono text-[11px] text-forest-900">{item.accountNumber} • CIF {item.customerId}</div>
                                  </div>
                                  <div>
                                    <div className="text-[11px] font-bold text-forest-800/70">Dual-Control Signatures</div>
                                    <div className="font-mono text-[11px] text-forest-900">
                                      Maker: {item.makerId} • Checker: {item.checkerId || 'Pending'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[11px] font-bold text-forest-800/70">Exact Timestamp</div>
                                    <div className="font-mono text-[11px] text-forest-900">{item.timestamp}</div>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <PaginationControls
              pagination={txnPagination}
              onPageChange={(next) => setTxnPage(next)}
              isLoading={isLoading}
              itemLabel="transactions"
            />
          </div>
        </div>
      )}

      {/* TAB 2: SIMULATE INWARD UPI */}
      {activeTab === 'UPI_SIM' && (
        <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay max-w-xl mx-auto space-y-4 shadow-sm">
          <div className="flex items-center gap-2 border-b border-clay pb-3">
            <QrCode className="w-5 h-5 text-terracotta-600" />
            <div>
              <h3 className="font-bold text-sm text-forest-900">{t.upiSimulatorTitle}</h3>
              <p className="text-[11px] text-forest-900/85">{t.upiSimulatorDesc}</p>
            </div>
          </div>

          <form onSubmit={handleSimulateUpi} className="space-y-3.5 text-xs">
            <DraftBanner hasRestoredDraft={hasUpiDraft} lastSavedAt={upiSavedAt} onClear={() => { setUpiForm((prev) => ({ ...prev, accountNumber: '', borrowerName: '', customerId: '', amount: 4607 })); clearUpiDraft(); }} />
            <div>
              <label className="block font-bold text-forest-900 mb-1">Target Loan Account</label>
              {liveAccounts.length > 0 ? (
                <select
                  value={upiForm.accountNumber}
                  onChange={(e) => {
                    const acc = liveAccounts.find((a) => a.accountNumber === e.target.value);
                    if (acc) {
                      setUpiForm({
                        ...upiForm,
                        accountNumber: acc.accountNumber,
                        borrowerName: acc.borrowerName,
                        customerId: acc.customerId
                      });
                    } else {
                      setUpiForm({ ...upiForm, accountNumber: e.target.value });
                    }
                  }}
                  className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                  required
                >
                  <option value="">-- Select Active Loan Account --</option>
                  {liveAccounts.map((acc) => (
                    <option key={acc.accountNumber} value={acc.accountNumber}>
                      {acc.accountNumber} ({acc.borrowerName} • Balance: ₹{acc.balance.toLocaleString('en-IN')})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="space-y-2">
                  <input
                    type="text"
                    placeholder="Enter Loan Account Number (e.g. GGY-2026-001)"
                    value={upiForm.accountNumber}
                    onChange={(e) => setUpiForm({ ...upiForm, accountNumber: e.target.value })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                    required
                  />
                  <input
                    type="text"
                    placeholder="Borrower Full Name"
                    value={upiForm.borrowerName}
                    onChange={(e) => setUpiForm({ ...upiForm, borrowerName: e.target.value })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900"
                    required
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-forest-900 mb-1">Repayment Credit Amount (₹)</label>
                <input
                  type="number"
                  min={100}
                  max={100000}
                  step={100}
                  value={upiForm.amount}
                  onChange={(e) => setUpiForm({ ...upiForm, amount: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-forest-900 mb-1">12-Digit NPCI UTR Reference</label>
                <input
                  type="text"
                  required
                  value={upiForm.utr}
                  onChange={(e) => setUpiForm({ ...upiForm, utr: e.target.value })}
                  className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                />
              </div>
            </div>

            <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-[11px] text-emerald-800 space-y-1">
              <p className="font-bold flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Instant Atomic Credit Protocol</span>
              </p>
              <p>Simulates the bank's UPI webhook payload (`POST /api/v1/collections/upi/confirm`). Outstanding balance is automatically reduced with zero cashier intervention.</p>
            </div>

            <button
              type="submit"
              disabled={isSubmittingTxn}
              className="w-full py-3 bg-forest-800 disabled:opacity-50 hover:bg-forest-900 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4 text-terracotta-400" />
              <span>{t.fireUpiWebhook}</span>
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: RECORD DOORSTEP CASH */}
      {activeTab === 'CASH_ENTRY' && (
        <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay max-w-xl mx-auto space-y-4 shadow-sm">
          <div className="flex items-center gap-2 border-b border-clay pb-3">
            <Banknote className="w-5 h-5 text-emerald-600" />
            <div>
              <h3 className="font-bold text-sm text-forest-900">{t.cashEntryTitle}</h3>
              <p className="text-[11px] text-forest-900/85">{t.cashEntryDesc}</p>
            </div>
          </div>

          <form onSubmit={handleRecordCash} className="space-y-3.5 text-xs">
            <DraftBanner hasRestoredDraft={hasCashDraft} lastSavedAt={cashSavedAt} onClear={() => { setCashForm((prev) => ({ ...prev, accountNumber: '', borrowerName: '', customerId: '', amount: 4607 })); clearCashDraft(); }} />
            <div>
              <label className="block font-bold text-forest-900 mb-1">Borrower Account</label>
              {liveAccounts.length > 0 ? (
                <select
                  value={cashForm.accountNumber}
                  onChange={(e) => {
                    const acc = liveAccounts.find((a) => a.accountNumber === e.target.value);
                    if (acc) {
                      setCashForm({
                        ...cashForm,
                        accountNumber: acc.accountNumber,
                        borrowerName: acc.borrowerName,
                        customerId: acc.customerId
                      });
                    } else {
                      setCashForm({ ...cashForm, accountNumber: e.target.value });
                    }
                  }}
                  className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                  required
                >
                  <option value="">-- Select Active Loan Account --</option>
                  {liveAccounts.map((acc) => (
                    <option key={acc.accountNumber} value={acc.accountNumber}>
                      {acc.accountNumber} ({acc.borrowerName} • Balance: ₹{acc.balance.toLocaleString('en-IN')})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="space-y-2">
                  <input
                    type="text"
                    placeholder="Enter Loan Account Number (e.g. GGY-2026-001)"
                    value={cashForm.accountNumber}
                    onChange={(e) => setCashForm({ ...cashForm, accountNumber: e.target.value })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                    required
                  />
                  <input
                    type="text"
                    placeholder="Borrower Full Name"
                    value={cashForm.borrowerName}
                    onChange={(e) => setCashForm({ ...cashForm, borrowerName: e.target.value })}
                    className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900"
                    required
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-forest-900 mb-1">Cash Collected Amount (₹)</label>
                <input
                  type="number"
                  min={1} max={200000}
                  value={cashForm.amount}
                  onChange={(e) => setCashForm({ ...cashForm, amount: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-forest-900 mb-1">Physical Receipt Serial Number</label>
                <input
                  type="text"
                  required
                  value={cashForm.receiptNumber}
                  onChange={(e) => setCashForm({ ...cashForm, receiptNumber: e.target.value })}
                  className="w-full px-3 py-2 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono"
                />
              </div>
            </div>

            <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-800 space-y-1">
              <p className="font-bold flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                <span>Dual-Control Cash Rule</span>
              </p>
              <p>Under microfinance operating guidelines, a field officer who collects cash CANNOT self-verify the credit. Cash must be surrendered at the branch and authorized by the Branch Manager before the borrower balance is credited.</p>
            </div>

            <button
              type="submit"
              disabled={isSubmittingTxn}
              className="w-full py-3 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Send className="w-4 h-4 text-terracotta-400" />
              <span>{isSubmittingTxn ? 'Submitting...' : t.submitCashEntry}</span>
            </button>
            <button type="button" onClick={() => { setCashForm((prev) => ({ ...prev, accountNumber: '', borrowerName: '', customerId: '', amount: 4607 })); clearCashDraft(); }} className="w-full py-2 border border-clay bg-white hover:bg-sandstone-100 text-forest-900 font-bold rounded-xl text-xs">Clear Cash Form</button>
          </form>
        </div>
      )}

      {/* TAB 4: NPCI e-NACH CLEARING CONSOLE */}
      {activeTab === 'NACH_CLEARING' && (
        <div className="space-y-6">
          <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-terracotta-600 bg-terracotta-50 px-2.5 py-1 rounded-full border border-terracotta-100 w-fit">
              <Building2 className="w-3.5 h-3.5" />
              <span>National Automated Clearing House (NACH) • Recurring Direct Debit</span>
            </div>
            <h3 className="text-xl font-bold text-forest-900 tracking-tight">
              NPCI e-NACH Auto-Debit Batch Clearing Run
            </h3>
            <p className="text-xs text-forest-800/80 max-w-3xl leading-relaxed">
              Executes the scheduled electronic clearing cycle for active micro-lending facilities. 
              The clearing engine checks borrower mandates registered under <strong>Unique Mandate Reference Numbers (UMRN)</strong>, 
              simulates the inter-bank NACH presentation file, records double-entry ledger credits{isAnyCommunicationConfigured(gatewayConfig) ? ', and dispatches statutory TRAI DLT alerts.' : '.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-sandstone-50 p-5 rounded-2xl border border-clay">
              <span className="text-[11px] font-bold text-forest-900/80 uppercase">Active Accounts with Balance</span>
              <p className="text-2xl font-bold text-forest-900 mt-1">
                {liveAccounts.filter((a) => a.balance > 0).length} Loans
              </p>
              <p className="text-[11px] text-forest-900/80 mt-1">Eligible for monthly recurring clearing.</p>
            </div>

            <div className="bg-emerald-50/70 p-5 rounded-2xl border border-emerald-200">
              <span className="text-[11px] font-bold text-emerald-800 uppercase">Estimated Monthly Clearing Volume</span>
              <p className="text-2xl font-bold text-emerald-700 mt-1">
                ₹{liveAccounts.reduce((sum, a) => sum + (a.balance > 0 ? Math.min(5000, a.balance) : 0), 0).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-emerald-800/70 mt-1">Aggregated installment demand across live accounts.</p>
            </div>

            <div className="bg-sandstone-200/50 p-5 rounded-2xl border border-clay">
              <span className="text-[11px] font-bold text-forest-900/80 uppercase">Clearing Frequency &amp; Protocol</span>
              <p className="text-sm font-bold text-forest-900 mt-1">NPCI ACH-DR / ISO 20022</p>
              <p className="text-[11px] text-forest-900/80 mt-1">
                {isAnyCommunicationConfigured(gatewayConfig)
                  ? 'Automated retry logic & TRAI DLT confirmation.'
                  : 'Automated retry logic & core ledger posting.'}
              </p>
            </div>
          </div>

          <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div>
                <h4 className="font-bold text-sm text-forest-900">Trigger Scheduled Clearing Cycle</h4>
                <p className="text-xs text-forest-900/85 mt-0.5">
                  Click below to execute the live clearing run across all eligible accounts.
                </p>
              </div>

              <button
                type="button"
                onClick={handleExecuteNachBatch}
                disabled={isRunningNach}
                className="px-5 py-3 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl text-xs shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isRunningNach ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-terracotta-400" />
                ) : (
                  <Play className="w-4 h-4 text-terracotta-400" />
                )}
                <span>{isRunningNach ? 'Processing Inter-Bank Clearing...' : 'Execute Monthly e-NACH Clearing Run'}</span>
              </button>
            </div>

            {nachBatchResult && (
              <div className="mt-4 p-5 bg-emerald-50 rounded-2xl border border-emerald-200 space-y-4 animate-in fade-in">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-emerald-200 pb-3">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div>
                      <p className="font-bold text-sm text-emerald-950">
                        Clearing Batch Complete: {nachBatchResult.batchRef}
                      </p>
                      <p className="text-xs text-emerald-800">
                        Successfully debited <strong>{nachBatchResult.processedCount}</strong> accounts totaling <strong>₹{nachBatchResult.totalDebited.toLocaleString('en-IN')}</strong>.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {isAnyCommunicationConfigured(gatewayConfig) && (
                      <span className="text-[11px] font-mono font-bold bg-blue-200/80 text-blue-900 px-2.5 py-1 rounded-full flex items-center gap-1">
                        <Radio className="w-3 h-3 text-blue-700" />
                        <span>TRAI DLT DISPATCHED</span>
                      </span>
                    )}
                    {isWebhookConfigured(gatewayConfig) && (
                      <span className="text-[11px] font-mono font-bold bg-indigo-200/80 text-indigo-900 px-2.5 py-1 rounded-full flex items-center gap-1">
                        <Webhook className="w-3 h-3 text-indigo-700" />
                        <span>WEBHOOK BROADCAST</span>
                      </span>
                    )}
                    <span className="text-[11px] font-mono font-bold bg-emerald-200/80 text-emerald-900 px-2.5 py-1 rounded-full">
                      STATUS: SETTLED IN CORE LEDGER
                    </span>
                  </div>
                </div>

                {Array.isArray(nachBatchResult.settlements) && nachBatchResult.settlements.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[11px] uppercase font-bold text-emerald-900/70 border-b border-emerald-200">
                        <tr>
                          <th className="py-2 px-3">Account Number</th>
                          <th className="py-2 px-3">Borrower</th>
                          <th className="py-2 px-3">UMRN</th>
                          <th className="py-2 px-3 text-right">Cleared Amount</th>
                          <th className="py-2 px-3 text-right">Remaining Balance</th>
                          <th className="py-2 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-emerald-200/60 font-mono text-[11px] text-emerald-950">
                        {nachBatchResult.settlements.map((s: any, idx: number) => (
                          <tr key={idx} className="hover:bg-emerald-100/50">
                            <td className="py-2 px-3 font-bold">{s.accountNumber}</td>
                            <td className="py-2 px-3 font-sans font-semibold">{s.borrowerName}</td>
                            <td className="py-2 px-3 text-[11px] text-emerald-800">{s.umrn}</td>
                            <td className="py-2 px-3 text-right font-bold text-emerald-800">₹{s.amount.toLocaleString('en-IN')}</td>
                            <td className="py-2 px-3 text-right">₹{s.balanceAfter.toLocaleString('en-IN')}</td>
                            <td className="py-2 px-3">
                              <span className="bg-emerald-200 text-emerald-900 font-sans font-bold text-[11px] px-2 py-0.5 rounded-full">
                                {s.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: VA SUSPENSE (1090_UNRECONCILED_SUSPENSE 24h SLA) */}
      {activeTab === 'SUSPENSE_QUEUE' && (
        <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-bold text-forest-900">1090 Unreconciled Bank Suspense (24h SLA)</h3>
              <p className="text-xs text-forest-800/80">Unmatched inbound NEFT/IMPS/UPI credits awaiting manual loan match or remitter refund.</p>
            </div>
            <button type="button" onClick={loadSuspenseQueue} className="px-3 py-1.5 rounded-xl border border-clay bg-white text-xs font-bold text-forest-900 cursor-pointer">
              {isLoadingSuspense ? 'Loading...' : 'Refresh'}
            </button>
          </div>
          {suspenseItems.length === 0 ? (
            <p className="text-xs text-forest-800/70 py-6 text-center">No pending suspense credits in 1090_UNRECONCILED_SUSPENSE.</p>
          ) : (
            <div className="space-y-3">
              {suspenseItems.map((item) => (
                <div key={item.id} className="p-4 rounded-2xl border border-clay bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-mono font-bold text-forest-900">UTR: {item.utr_number} • ₹{Number(item.amount_inr).toLocaleString('en-IN')}</p>
                    <p className="text-[11px] text-slate-600">VA: {item.virtual_account_no || 'N/A'} • Rail: {item.payment_rail} • SLA Due: {new Date(item.sla_due_at).toLocaleString('en-IN')}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="16-digit Loan A/C"
                      value={matchAccMap[item.id] || ''}
                      onChange={(e) => setMatchAccMap((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      className="px-2.5 py-1.5 rounded-lg border border-clay text-xs font-mono"
                    />
                    <button type="button" disabled={resolvingSuspenseId === item.id} onClick={() => handleResolveSuspense(item.id, 'MATCH_TO_LOAN')} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50">
                      {resolvingSuspenseId === item.id ? 'Processing...' : 'Match'}
                    </button>
                    <button type="button" disabled={resolvingSuspenseId === item.id} onClick={() => handleResolveSuspense(item.id, 'REFUND_TO_REMITTER')} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50">
                      Refund
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
