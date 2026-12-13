'use client';

import React, { useState } from 'react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import { useLanguage } from '../../../components/language-context';
import { recordAuditLog } from '../../../lib/audit';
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

  const [activeTab, setActiveTab] = useState<'LEDGER' | 'UPI_SIM' | 'CASH_ENTRY' | 'NACH_CLEARING'>('LEDGER');
  const [searchTerm, setSearchTerm] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // e-NACH Batch Clearing State
  const [isRunningNach, setIsRunningNach] = useState(false);
  const [nachBatchResult, setNachBatchResult] = useState<any | null>(null);
  const [gatewayConfig, setGatewayConfig] = useState<GatewayConfig>(DEFAULT_GATEWAY_CONFIG);

  const handleExecuteNachBatch = async () => {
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

      const data = await res.json();
      if (data.success && data.summary) {
        setNachBatchResult(data.summary);
        await fetchData();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'NACH_BATCH_CLEARED',
          target: data.summary.batchRef,
          details: `Monthly NPCI e-NACH clearing batch ${data.summary.batchRef} executed. Cleared ${data.summary.processedCount} accounts totaling â‚¹${data.summary.totalDebited.toLocaleString('en-IN')}`
        });
        setToastMsg(`NPCI e-NACH Clearing Run Succeeded! Cleared â‚¹${data.summary.totalDebited.toLocaleString('en-IN')} across ${data.summary.processedCount} accounts.`);
      } else {
        setToastMsg(data.message || 'NACH batch clearing failed.');
      }
    } catch (err) {
      console.error('Failed to run NACH batch:', err);
      setToastMsg('Network error executing NACH batch clearing.');
    } finally {
      setIsRunningNach(false);
    }
  };

  const [txnPage, setTxnPage] = useState(1);
  const [txnPagination, setTxnPagination] = useState<PaginationMeta | null>(null);
  const txnAbortRef = React.useRef<AbortController | null>(null);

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
      if (err?.name !== 'AbortError') console.error('Failed to fetch transactions/accounts:', err);
    } finally {
      if (!ctrl.signal.aborted) setIsLoading(false);
    }
  };

  React.useEffect(() => {
    const timer = setTimeout(() => {
      fetchData(txnPage);
    }, 250);
    return () => clearTimeout(timer);
  }, [txnPage, searchTerm]);

  React.useEffect(() => {
    const handleGatewayUpdate = () => {
      setGatewayConfig(getGatewayConfigSync());
    };
    window.addEventListener('nbfc_gateway_config_updated', handleGatewayUpdate);
    window.addEventListener('storage', handleGatewayUpdate);
    getGatewayConfigAsync().then(setGatewayConfig).catch(() => {});
    return () => {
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
      title: 'à²²à³†à²¡à³à²œà²°à³ à²®à²¤à³à²¤à³ à²¹à²£à²•à²¾à²¸à³ à²µà²¹à²¿à²µà²¾à²Ÿà³à²—à²³à³ (Transactions & Ledger)',
      subtitle: 'à²†à²°à³.à²¬à²¿.à² à²¨à²¿à²¯à²®à²¾à²µà²³à²¿à²—à²³ à²…à²¨à³à²µà²¯ à²¡à²¬à²²à³-à²Žà²‚à²Ÿà³à²°à²¿ à²œà²¨à²°à²²à³ à²²à³†à²¡à³à²œà²°à³ à²®à²¤à³à²¤à³ à²¯à³à²ªà²¿à² à²¤à³à²µà²°à²¿à²¤ à²œà²®à²¾ à²µà³à²¯à²µà²¸à³à²¥à³†.',
      tabLedger: 'à²²à³†à²¡à³à²œà²°à³ à²µà³€à²•à³à²·à²£à³† (Ledger View)',
      tabUpi: 'à²¯à³à²ªà²¿à² à²®à²°à³à²ªà²¾à²µà²¤à²¿ à²¸à²¿à²®à³à²¯à³à²²à³‡à²Ÿà²°à³ (UPI Repayment)',
      tabCash: 'à²¨à²—à²¦à³ à²¸à²‚à²—à³à²°à²¹ à²®à²¤à³à²¤à³ à²ªà²°à²¿à²¶à³€à²²à²¨à³† (Cash Collection)',
      colTxnId: 'à²µà²¹à²¿à²µà²¾à²Ÿà³ à²¸à²‚à²–à³à²¯à³† & à²‰à²²à³à²²à³‡à²–',
      colDateTime: 'à²¦à²¿à²¨à²¾à²‚à²• & à²¸à²®à²¯',
      colAccount: 'à²–à²¾à²¤à³† & à²¸à²¾à²²à²—à²¾à²°à²°à³',
      colType: 'à²µà²¿à²§ (Type)',
      colDebit: 'à²¡à³†à²¬à²¿à²Ÿà³ (à²–à²°à³à²šà³)',
      colCredit: 'à²•à³à²°à³†à²¡à²¿à²Ÿà³ (à²œà²®à²¾)',
      colBalance: 'à²ªà³à²°à²¸à³à²¤à³à²¤ à²¬à²¾à²•à²¿',
      colDualControl: 'à²®à³‡à²•à²°à³ / à²šà³†à²•à³à²•à²°à³ à²¸à²¹à²¿',
      colStatus: 'à²¸à³à²¥à²¿à²¤à²¿',
      verifyCashBtn: 'à²¨à²—à²¦à³ à²ªà²°à²¿à²¶à³€à²²à²¿à²¸à²¿ (à²šà³†à²•à³à²•à²°à³)',
      exportCsv: 'à²†à²¡à²¿à²Ÿà³ CSV à²¡à³Œà²¨à³â€Œà²²à³‹à²¡à³',
      disbursement: 'à²¸à²¾à²² à²µà²¿à²¤à²°à²£à³† (Disbursement)',
      upiRepayment: 'à²¯à³à²ªà²¿à² à²œà²®à²¾ (UPI Credit)',
      cashRepayment: 'à²®à²¨à³†à²¬à²¾à²—à²¿à²²à²¿à²¨ à²¨à²—à²¦à³ à²œà²®à²¾',
      upiSimulatorTitle: 'NPCI à²¯à³à²ªà²¿à² à²®à²°à³à²ªà²¾à²µà²¤à²¿ à²µà³†à²¬à³â€Œà²¹à³à²•à³ à²ªà³à²°à²•à³à²°à²¿à²¯à³†',
      upiSimulatorDesc: 'PhonePe / GPay à²®à³‚à²²à²• à²¬à²‚à²¦ à²¯à³à²ªà²¿à² à²ªà²¾à²µà²¤à²¿à²¯à²¨à³à²¨à³ à²¤à²•à³à²·à²£à²µà³‡ à²–à²¾à²¤à³†à²—à³† à²œà²®à²¾ à²®à²¾à²¡à²¿ à²¬à²¾à²•à²¿ à²®à³Šà²¤à³à²¤à²µà²¨à³à²¨à³ à²•à²¡à²¿à²®à³† à²®à²¾à²¡à³à²¤à³à²¤à²¦à³†.',
      fireUpiWebhook: 'à²¯à³à²ªà²¿à² à²ªà²¾à²µà²¤à²¿ à²¦à³ƒà²¢à³€à²•à²°à²¿à²¸à²¿',
      cashEntryTitle: 'à²•à³à²·à³‡à²¤à³à²° à²¨à²—à²¦à³ à²°à²¶à³€à²¦à²¿ à²¦à²¾à²–à²²à²¿à²¸à²¿ (à²®à³‡à²•à²°à³)',
      cashEntryDesc: 'à²«à³€à²²à³à²¡à³ à²†à²«à³€à²¸à²°à³ à²¸à²‚à²—à³à²°à²¹à²¿à²¸à²¿à²¦ à²¨à²—à²¦à²¨à³à²¨à³ à²¨à²®à³‚à²¦à²¿à²¸à³à²¤à³à²¤à²¾à²°à³†. à²¶à²¾à²–à²¾ à²µà³à²¯à²µà²¸à³à²¥à²¾à²ªà²•à²°à³ à²ªà²°à²¿à²¶à³€à²²à²¿à²¸à²¿à²¦ à²¨à²‚à²¤à²°à²µà³‡ à²–à²¾à²¤à³†à²—à³† à²œà²®à³†à²¯à²¾à²—à³à²¤à³à²¤à²¦à³†.',
      submitCashEntry: 'à²¨à²—à²¦à³ à²¦à²¾à²–à²²à²¿à²¸à²¿',
      totalDisbursed: 'à²’à²Ÿà³à²Ÿà³ à²¸à²¾à²² à²µà²¿à²¤à²°à²£à³†',
      totalCollected: 'à²’à²Ÿà³à²Ÿà³ à²®à²°à³à²ªà²¾à²µà²¤à²¿ à²¸à²‚à²—à³à²°à²¹',
      activeLedgerCount: 'à²’à²Ÿà³à²Ÿà³ à²µà²¹à²¿à²µà²¾à²Ÿà³à²—à²³à³'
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
    if (!upiForm.accountNumber || !upiForm.borrowerName) {
      setToastMsg('Please specify a valid borrower account and name.');
      setTimeout(() => setToastMsg(''), 4000);
      return;
    }

    const upiAmount = Number(upiForm.amount);
    if (isNaN(upiAmount) || upiAmount <= 0 || upiAmount > 100000) {
      setToastMsg('UPI repayment amount must be a positive number up to â‚¹1,00,000.');
      setTimeout(() => setToastMsg(''), 4000);
      return;
    }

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

      const data = await res.json();
      if (data.success) {
        await fetchData();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'UPI_PAYMENT_CONFIRMED',
          target: upiForm.accountNumber,
          details: `Repayment credit of â‚¹${upiAmount.toLocaleString('en-IN')} settled via UPI UTR ${upiForm.utr} for ${upiForm.borrowerName}`
        });
        setActiveTab('LEDGER');
        setToastMsg(`â‚¹${upiAmount.toLocaleString('en-IN')} successfully credited via UPI UTR ${upiForm.utr}!`);
        setUpiForm({
          ...upiForm,
          utr: '2026111498' + Math.floor(1000 + Math.random() * 9000)
        });
        setTimeout(() => setToastMsg(''), 5000);
      } else {
        setToastMsg(data.message || 'Payment processing failed');
      }
    } catch (err) {
      console.error(err);
      setToastMsg('Network error processing UPI payment');
    }
  };

  const handleRecordCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashForm.accountNumber || !cashForm.borrowerName) {
      setToastMsg('Please specify a valid borrower account and name.');
      setTimeout(() => setToastMsg(''), 4000);
      return;
    }

    const cashAmount = Number(cashForm.amount);
    if (isNaN(cashAmount) || cashAmount <= 0 || cashAmount > 200000) {
      setToastMsg('Cash collection amount must be between â‚¹1 and â‚¹2,00,000 (Statutory Income Tax Act Sec 269ST limit).');
      setTimeout(() => setToastMsg(''), 4000);
      return;
    }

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

      const data = await res.json();
      if (data.success) {
        await fetchData();
        recordAuditLog({
          category: 'OPERATIONAL_BANKING_EVENT',
          action: 'CASH_RECEIPT_RECORDED',
          target: cashForm.accountNumber,
          details: `Field Officer recorded doorstep cash receipt ${cashForm.receiptNumber} for â‚¹${cashAmount.toLocaleString('en-IN')}`
        });
        setActiveTab('LEDGER');
        setToastMsg(`Cash entry of â‚¹${cashAmount.toLocaleString('en-IN')} recorded for ${cashForm.borrowerName} (Pending Counter Verification)!`);
        setCashForm({
          ...cashForm,
          receiptNumber: 'RCPT-KA-' + Math.floor(10000 + Math.random() * 90000)
        });
        setTimeout(() => setToastMsg(''), 5000);
      } else {
        setToastMsg(data.message || 'Cash entry recording failed');
      }
    } catch (err) {
      console.error(err);
      setToastMsg('Network error recording cash entry');
    }
  };

  const handleVerifyCash = async (item: LedgerEntry) => {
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
          details: `Branch Manager (${activeChecker}) verified and deposited field cash ${item.referenceId}. â‚¹${item.credit.toLocaleString('en-IN')} confirmed into branch SOL cash vault for ${item.borrowerName}`
        });
        setToastMsg(`Manager verified cash collection ${item.referenceId}. â‚¹${item.credit} confirmed into branch SOL cash vault!`);
        setTimeout(() => setToastMsg(''), 5000);
      } else {
        setToastMsg(data.message || 'Failed to verify cash collection');
      }
    } catch (err) {
      console.error(err);
      setToastMsg('Network error during cash verification');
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
          <p className="text-[11px] font-bold text-forest-800/70 uppercase">{t.totalDisbursed} (Debits)</p>
          <p className="text-2xl font-bold text-forest-900 mt-1">
            â‚¹{totalDebit.toLocaleString('en-IN')}
          </p>
        </div>

        <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200">
          <p className="text-[11px] font-bold text-emerald-800 uppercase">{t.totalCollected} (Credits)</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">
            â‚¹{totalCredit.toLocaleString('en-IN')}
          </p>
        </div>

        <div className="bg-sandstone-200/50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold text-forest-800/70 uppercase">{t.activeLedgerCount}</p>
          <p className="text-2xl font-bold text-forest-900 mt-1">{ledger.length}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-clay pb-2">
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
      </div>

      {/* TAB 1: LEDGER VIEW */}
      {activeTab === 'LEDGER' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-forest-800/50" />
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
                    <th className="py-3 px-4">{t.colTxnId}</th>
                    <th className="py-3 px-4">{t.colDateTime}</th>
                    <th className="py-3 px-4">{t.colAccount}</th>
                    <th className="py-3 px-4">{t.colType}</th>
                    <th className="py-3 px-4 text-right">{t.colDebit}</th>
                    <th className="py-3 px-4 text-right">{t.colCredit}</th>
                    <th className="py-3 px-4 text-right">{t.colBalance}</th>
                    <th className="py-3 px-4">{t.colDualControl}</th>
                    <th className="py-3 px-4 text-center">{t.colStatus}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-clay/40 font-medium">
                  {filteredLedger.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-16 text-center text-forest-800/60">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <ArrowLeftRight className="w-8 h-8 text-forest-800/30" />
                          <p className="font-bold text-forest-900 text-sm">No Transactions Recorded</p>
                          <p className="text-xs text-forest-800/60 max-w-sm">
                            Cash collections, UPI settlements, and loan disbursements will appear here in real-time as operations occur.
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredLedger.map((item) => (
                      <tr key={item.id} className="hover:bg-sandstone-100/60 transition-colors">
                        <td className="py-3 px-4 font-mono font-bold text-forest-900">
                          <div>{item.id}</div>
                          <div className="text-[11px] text-forest-800/60 font-sans">{item.referenceId}</div>
                        </td>

                        <td className="py-3 px-4 text-forest-800/80 whitespace-nowrap">
                          {item.timestamp}
                        </td>

                        <td className="py-3 px-4">
                          <p className="font-bold text-forest-900">{item.borrowerName}</p>
                          <p className="text-[11px] font-mono text-forest-800/80">{item.accountNumber}</p>
                          <p className="text-[11px] font-mono text-terracotta-600 font-semibold">CIF: {item.customerId}</p>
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

                        <td className="py-3 px-4 text-right font-mono font-bold text-terracotta-600">
                          {item.debit > 0 ? `â‚¹${item.debit.toLocaleString('en-IN')}` : '-'}
                        </td>

                        <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                          {item.credit > 0 ? `â‚¹${item.credit.toLocaleString('en-IN')}` : '-'}
                        </td>

                        <td className="py-3 px-4 text-right font-mono font-bold text-forest-900">
                          â‚¹{item.balanceAfter.toLocaleString('en-IN')}
                        </td>

                        <td className="py-3 px-4 text-[11px]">
                          <div>Maker: <strong className="font-mono">{item.makerId}</strong></div>
                          {item.checkerId ? (
                            <div>Checker: <strong className="font-mono text-emerald-700">{item.checkerId}</strong></div>
                          ) : (
                            <div className="text-amber-700 font-semibold">Checker Verification Pending</div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-center">
                          {item.status === 'SETTLED' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Settled</span>
                            </span>
                          ) : (
                            <div className="flex flex-col items-center gap-1">
                              <span className="text-[11px] text-amber-700 font-bold">Unverified</span>
                              <button
                                onClick={() => handleVerifyCash(item)}
                                className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold shadow-xs transition-all"
                              >
                                {t.verifyCashBtn}
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <PaginationControls
              pagination={txnPagination}
              onPageChange={(next) => {
                setTxnPage(next);
                fetchData(next);
              }}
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
              <p className="text-[11px] text-forest-800/70">{t.upiSimulatorDesc}</p>
            </div>
          </div>

          <form onSubmit={handleSimulateUpi} className="space-y-3.5 text-xs">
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
                      {acc.accountNumber} ({acc.borrowerName} â€¢ Balance: â‚¹{acc.balance.toLocaleString('en-IN')})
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
                <label className="block font-bold text-forest-900 mb-1">Repayment Credit Amount (â‚¹)</label>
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
              className="w-full py-3 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2"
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
              <p className="text-[11px] text-forest-800/70">{t.cashEntryDesc}</p>
            </div>
          </div>

          <form onSubmit={handleRecordCash} className="space-y-3.5 text-xs">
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
                      {acc.accountNumber} ({acc.borrowerName} â€¢ Balance: â‚¹{acc.balance.toLocaleString('en-IN')})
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
                <label className="block font-bold text-forest-900 mb-1">Cash Collected Amount (â‚¹)</label>
                <input
                  type="number"
                  min={100}
                  max={50000}
                  step={100}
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
              className="w-full py-3 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4 text-terracotta-400" />
              <span>{t.submitCashEntry}</span>
            </button>
          </form>
        </div>
      )}

      {/* TAB 4: NPCI e-NACH CLEARING CONSOLE */}
      {activeTab === 'NACH_CLEARING' && (
        <div className="space-y-6">
          <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-terracotta-600 bg-terracotta-50 px-2.5 py-1 rounded-full border border-terracotta-100 w-fit">
              <Building2 className="w-3.5 h-3.5" />
              <span>National Automated Clearing House (NACH) â€¢ Recurring Direct Debit</span>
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
              <span className="text-[11px] font-bold text-forest-800/60 uppercase">Active Accounts with Balance</span>
              <p className="text-2xl font-bold text-forest-900 mt-1">
                {liveAccounts.filter((a) => a.balance > 0).length} Loans
              </p>
              <p className="text-[11px] text-forest-800/60 mt-1">Eligible for monthly recurring clearing.</p>
            </div>

            <div className="bg-emerald-50/70 p-5 rounded-2xl border border-emerald-200">
              <span className="text-[11px] font-bold text-emerald-800 uppercase">Estimated Monthly Clearing Volume</span>
              <p className="text-2xl font-bold text-emerald-700 mt-1">
                â‚¹{liveAccounts.reduce((sum, a) => sum + (a.balance > 0 ? Math.min(5000, a.balance) : 0), 0).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-emerald-800/70 mt-1">Aggregated installment demand across live accounts.</p>
            </div>

            <div className="bg-sandstone-200/50 p-5 rounded-2xl border border-clay">
              <span className="text-[11px] font-bold text-forest-800/60 uppercase">Clearing Frequency &amp; Protocol</span>
              <p className="text-sm font-bold text-forest-900 mt-1">NPCI ACH-DR / ISO 20022</p>
              <p className="text-[11px] text-forest-800/60 mt-1">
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
                <p className="text-xs text-forest-800/70 mt-0.5">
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
                        Successfully debited <strong>{nachBatchResult.processedCount}</strong> accounts totaling <strong>â‚¹{nachBatchResult.totalDebited.toLocaleString('en-IN')}</strong>.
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
                            <td className="py-2 px-3 text-right font-bold text-emerald-800">â‚¹{s.amount.toLocaleString('en-IN')}</td>
                            <td className="py-2 px-3 text-right">â‚¹{s.balanceAfter.toLocaleString('en-IN')}</td>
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
    </div>
  );
}
