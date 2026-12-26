'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Printer, Search, FileText, BookOpen, CheckCircle2, Layers, X } from 'lucide-react';
import { useFormDraft } from '../../../lib/use-form-draft';
import { parseJsonSafe } from '../../../lib/safe-fetch';
import { InvestmentReceiptPrint } from '../../../components/print/InvestmentReceiptPrint';
import { PassbookPrint, PassbookEntryRow } from '../../../components/print/PassbookPrint';

type PrintMode = 'RECEIPT' | 'PASSBOOK';

interface MatchSummary {
  id: string;
  accountNumber: string;
  legacyAccountNumber?: string | null;
  accountType: string;
  schemeCode: string;
  status: string;
  currentBalance: number;
  customerName: string;
  cifNumber: string;
  phone: string;
}

export default function PrintCenterPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [mode, setMode] = useState<PrintMode>('RECEIPT');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [institution, setInstitution] = useState<any>(null);
  const [branch, setBranch] = useState<any>(null);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<any>(null);
  const [fixedDeposits, setFixedDeposits] = useState<any[]>([]);
  const [recurringDeposits, setRecurringDeposits] = useState<any[]>([]);
  const [productPerms, setProductPerms] = useState({ enableFixedDeposits: false, enableRecurringDeposits: false });

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/config', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => parseJsonSafe(r))
      .then((d) => {
        if (!ctrl.signal.aborted && d.success && d.config) {
          const perms = {
            enableFixedDeposits: d.config.enableFixedDeposits === true,
            enableRecurringDeposits: d.config.enableRecurringDeposits === true
          };
          setProductPerms(perms);
          setSelectedInstrumentKey((cur) => {
            if (cur && !cur.startsWith('ACC:')) return cur;
            if (perms.enableFixedDeposits && fixedDeposits.length > 0) return `FD:${fixedDeposits[0].id}`;
            if (perms.enableRecurringDeposits && recurringDeposits.length > 0) return `RD:${recurringDeposits[0].id}`;
            return cur;
          });
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [fixedDeposits, recurringDeposits]);
  const [pigmyAccount, setPigmyAccount] = useState<any>(null);
  const [nominee, setNominee] = useState<any>(null);
  const [ledgerEntries, setLedgerEntries] = useState<PassbookEntryRow[]>([]);

  // Receipt options
  const [selectedInstrumentKey, setSelectedInstrumentKey] = useState<string>('');
  const [prePrintedOverlay, setPrePrintedOverlay] = useState(false);
  const [isDuplicateCopy, setIsDuplicateCopy] = useState(false);

  // Passbook options
  const [showCover, setShowCover] = useState(true);
  const [hideHeadersForContinuation, setHideHeadersForContinuation] = useState(false);
  const [fromLine, setFromLine] = useState<number>(1);
  const [toLine, setToLine] = useState<number>(50);
  const [startDate, setStartDate] = useState<string>('');
  const printPrefs = useMemo(() => ({ prePrintedOverlay, showCover, hideHeadersForContinuation }), [prePrintedOverlay, showCover, hideHeadersForContinuation]);
  useFormDraft({ formKey: 'print_prefs', value: printPrefs, onRestore: (d: any) => { if (typeof d.prePrintedOverlay === 'boolean') setPrePrintedOverlay(d.prePrintedOverlay); if (typeof d.showCover === 'boolean') setShowCover(d.showCover); if (typeof d.hideHeadersForContinuation === 'boolean') setHideHeadersForContinuation(d.hideHeadersForContinuation); } });
  const [endDate, setEndDate] = useState<string>('');

  const printAbortRef = React.useRef<AbortController | null>(null);

  async function fetchPrintData(opts?: { q?: string; accountId?: string }) {
    printAbortRef.current?.abort();
    const ctrl = new AbortController();
    printAbortRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (opts?.accountId) params.set('accountId', opts.accountId);
      else if (opts?.q !== undefined) params.set('q', opts.q);
      else if (searchQuery.trim()) params.set('q', searchQuery.trim());

      const res = await fetch(`/api/print?${params.toString()}`, { cache: 'no-store', signal: ctrl.signal });
      const data = await parseJsonSafe(res);
      if (ctrl.signal.aborted) return;
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to load print records');
      }

      setInstitution(data.institution);
      setBranch(data.branch);
      setMatches(data.matches || []);
      setSelectedAccount(data.selectedAccount || null);
      setFixedDeposits(data.fixedDeposits || []);
      setRecurringDeposits(data.recurringDeposits || []);
      setPigmyAccount(data.pigmyAccount || null);
      setNominee(data.nominee || null);

      const entries: PassbookEntryRow[] = data.ledgerEntries || [];
      setLedgerEntries(entries);
      setFromLine(1);
      setToLine(Math.max(entries.length, 25));

      // Auto-select first permitted deposit instrument
      if (productPerms.enableFixedDeposits && (data.fixedDeposits || []).length > 0) {
        setSelectedInstrumentKey(`FD:${data.fixedDeposits[0].id}`);
      } else if (productPerms.enableRecurringDeposits && (data.recurringDeposits || []).length > 0) {
        setSelectedInstrumentKey(`RD:${data.recurringDeposits[0].id}`);
      } else if (data.pigmyAccount) {
        setSelectedInstrumentKey(`PIGMY:${data.pigmyAccount.id}`);
      } else if (data.selectedAccount) {
        setSelectedInstrumentKey(`ACC:${data.selectedAccount.id}`);
      } else {
        setSelectedInstrumentKey('');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setError(err.message || 'Unable to load print data');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const qParam = sp.get('q') || sp.get('account') || '';
    const accountIdParam = sp.get('accountId') || '';
    const modeParam = (sp.get('mode') || '').toUpperCase();
    if (modeParam === 'PASSBOOK' || modeParam === 'RECEIPT') {
      setMode(modeParam);
    }
    if (qParam) setSearchQuery(qParam);
    fetchPrintData({ q: qParam, accountId: accountIdParam || undefined });
    return () => {
      printAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const instrumentOptions = useMemo(() => {
    const opts: Array<{
      key: string;
      label: string;
      receiptTitle: string;
      receiptNumber: string;
      depositType: string;
      depositDate: string;
      principalAmount: number;
      tenureMonths: number;
      roiPercent: number;
      maturityDate: string;
      maturityAmount: number;
      nomineeName?: string;
      nomineeRelation?: string;
    }> = [];

    if (productPerms.enableFixedDeposits) {
      for (const fd of fixedDeposits) {
      opts.push({
        key: `FD:${fd.id}`,
        label: `FD ${fd.fd_receipt_number} — ₹${Number(fd.principal_amount || 0).toLocaleString('en-IN')}`,
        receiptTitle: 'FIXED DEPOSIT RECEIPT',
        receiptNumber: fd.fd_receipt_number,
        depositType: 'FIXED DEPOSIT (FD)',
        depositDate: fd.deposit_date,
        principalAmount: Number(fd.principal_amount || 0),
        tenureMonths: Number(fd.tenure_months || 0),
        roiPercent: Number(fd.roi_percent || 0),
        maturityDate: fd.maturity_date,
        maturityAmount: Number(fd.total_payable || fd.principal_amount || 0),
        nomineeName: fd.nominee_name,
        nomineeRelation: fd.nominee_relationship
      });
    }

    }
    if (productPerms.enableRecurringDeposits) {
      for (const rd of recurringDeposits) {
      opts.push({
        key: `RD:${rd.id}`,
        label: `RD ${rd.rd_certificate_number} — ₹${Number(rd.monthly_installment || 0).toLocaleString('en-IN')}/mo`,
        receiptTitle: 'RECURRING DEPOSIT RECEIPT',
        receiptNumber: rd.rd_certificate_number,
        depositType: 'RECURRING DEPOSIT (RD)',
        depositDate: rd.opening_date,
        principalAmount: Number(rd.monthly_installment || 0),
        tenureMonths: Number(rd.tenure_months || 0),
        roiPercent: Number(rd.roi_percent || 0),
        maturityDate: rd.maturity_date,
        maturityAmount: Number(rd.maturity_value || 0),
        nomineeName: rd.nominee_name,
        nomineeRelation: rd.nominee_relationship
      });
    }

    }
    if (pigmyAccount) {
      opts.push({
        key: `PIGMY:${pigmyAccount.id}`,
        label: `Pigmy Account — Bal ₹${Number(selectedAccount?.current_balance || 0).toLocaleString('en-IN')}`,
        receiptTitle: 'PIGMY DEPOSIT RECEIPT',
        receiptNumber: `PGM-${selectedAccount?.account_number?.slice(-6) || '000000'}`,
        depositType: 'DAILY PIGMY DEPOSIT',
        depositDate: pigmyAccount.opening_date || selectedAccount?.opening_date || new Date().toISOString().slice(0, 10),
        principalAmount: Number(selectedAccount?.current_balance || pigmyAccount.expected_daily_amount || 0),
        tenureMonths: Number(pigmyAccount.tenure_months || 12),
        roiPercent: Number(pigmyAccount.roi_percent || 6),
        maturityDate: pigmyAccount.maturity_date || '',
        maturityAmount: Number(selectedAccount?.current_balance || 0)
      });
    }

    if (selectedAccount) {
      opts.push({
        key: `ACC:${selectedAccount.id}`,
        label: `Account Balance Receipt (${selectedAccount.account_number})`,
        receiptTitle: 'DEPOSIT ACKNOWLEDGEMENT',
        receiptNumber: `RCP-${selectedAccount.account_number?.slice(-8) || '00000000'}`,
        depositType: `${selectedAccount.account_type || 'DEPOSIT'} (${selectedAccount.scheme_code || 'GEN'})`,
        depositDate: selectedAccount.opening_date || new Date().toISOString().slice(0, 10),
        principalAmount: Number(selectedAccount.current_balance || 0),
        tenureMonths: 0,
        roiPercent: 0,
        maturityDate: '',
        maturityAmount: Number(selectedAccount.current_balance || 0)
      });
    }

    return opts;
  }, [fixedDeposits, recurringDeposits, pigmyAccount, selectedAccount]);

  const activeInstrument = useMemo(() => {
    return instrumentOptions.find((o) => o.key === selectedInstrumentKey) || instrumentOptions[0] || null;
  }, [instrumentOptions, selectedInstrumentKey]);

  const filteredPassbookEntries = useMemo(() => {
    return ledgerEntries.filter((row) => {
      if (row.lineNumber < fromLine || row.lineNumber > toLine) return false;
      if (startDate && row.date < startDate) return false;
      if (endDate && row.date > endDate) return false;
      return true;
    });
  }, [ledgerEntries, fromLine, toLine, startDate, endDate]);

  async function handlePrint() {
    if (!selectedAccount) return;

    const entityId =
      mode === 'RECEIPT'
        ? activeInstrument?.receiptNumber || selectedAccount.account_number
        : selectedAccount.account_number;

    // Fire-and-forget audit log before invoking browser print dialog
    fetch('/api/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        printType: mode,
        entityId,
        accountNumber: selectedAccount.account_number,
        printMode: mode === 'RECEIPT' ? (prePrintedOverlay ? 'PRE_PRINTED_OVERLAY' : 'FULL') : showCover ? 'COVER_AND_LEDGER' : 'INCREMENTAL_LEDGER',
        lineRange: mode === 'PASSBOOK' ? `${fromLine}-${toLine}` : null
      })
    }).catch(() => {});

    setToast(`Print job dispatched & audited for ${entityId}`);
    setTimeout(() => setToast(null), 4000);
    window.print();
  }

  const customer = selectedAccount?.customers || {};
  const memberAddress = [customer.address_line, customer.village_taluk, customer.district, customer.pincode]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="space-y-6">
      {/* Top Toolbar (Hidden on Print) */}
      <div className="no-print rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Printer className="h-5 w-5 text-emerald-700" />
              Print Center — Physical Receipts &amp; Passbooks
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Print classic physical deposit certificates (Full or Pre-Printed Stationery Overlay) and line-numbered member passbooks.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMode('RECEIPT')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                mode === 'RECEIPT'
                  ? 'bg-[#8B1E24] text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <FileText className="h-4 w-4" />
              Deposit Receipt
            </button>
            <button
              type="button"
              onClick={() => setMode('PASSBOOK')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                mode === 'PASSBOOK'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <BookOpen className="h-4 w-4" />
              Modern Passbook
            </button>
            <button
              type="button"
              disabled={!selectedAccount || loading}
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" />
              Print Now
            </button>
          </div>
        </div>

        {/* Search & Account Selector */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            fetchPrintData({ q: searchQuery.trim() });
          }}
          className="mt-4 flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by Account No, Member Name, CIF, Mobile, FD Receipt # or RD Cert #..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50 pl-9 pr-8 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
            {searchQuery && <button type="button" aria-label="Clear search" onClick={() => { setSearchQuery(''); fetchPrintData({ q: '' }); }} className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>}
          </div>
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {loading ? 'Searching...' : 'Find Account'}
          </button>
        </form>

        {/* Matched Accounts Quick Switcher */}
        {matches.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Matched Accounts:</span>
            {matches.slice(0, 8).map((m) => {
              const isSelected = selectedAccount?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => fetchPrintData({ accountId: m.id })}
                  className={`rounded-full border px-3 py-1 text-xs transition ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {m.customerName} ({m.accountNumber})
                </button>
              );
            })}
          </div>
        )}

        {/* Mode-Specific Controls */}
        {selectedAccount && mode === 'RECEIPT' && (
          <div className="mt-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 sm:gap-4 border-t border-slate-200 pt-4 text-xs min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0 w-full sm:w-auto">
              <div className="flex items-center gap-1.5 shrink-0">
                <Layers className="h-4 w-4 text-slate-500" />
                <span className="font-semibold text-slate-700">Deposit Instrument:</span>
              </div>
              <select
                value={selectedInstrumentKey}
                onChange={(e) => setSelectedInstrumentKey(e.target.value)}
                className="w-full sm:w-auto min-w-0 max-w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 sm:py-1.5 text-xs font-medium text-slate-800"
              >
                {instrumentOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={prePrintedOverlay}
                onChange={(e) => setPrePrintedOverlay(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span className="font-medium text-slate-700">Pre-Printed Stationery Overlay (Hide Static Frame)</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isDuplicateCopy}
                onChange={(e) => setIsDuplicateCopy(e.target.checked)}
                className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
              />
              <span className="font-medium text-slate-700">Duplicate Copy Watermark</span>
            </label>
          </div>
        )}

        {selectedAccount && mode === 'PASSBOOK' && (
          <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-200 pt-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showCover}
                onChange={(e) => setShowCover(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span className="font-medium text-slate-700">Include Cover Header</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideHeadersForContinuation}
                onChange={(e) => setHideHeadersForContinuation(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span className="font-medium text-slate-700">Continuation Mode (Hide Table Headers)</span>
            </label>

            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-600">Lines:</span>
              <input
                type="number"
                min={1}
                value={fromLine}
                onChange={(e) => setFromLine(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 rounded border border-slate-300 px-2 py-1 text-center font-mono"
              />
              <span>to</span>
              <input
                type="number"
                min={1}
                value={toLine}
                onChange={(e) => setToLine(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 rounded border border-slate-300 px-2 py-1 text-center font-mono"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-600">Dates:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1 font-mono"
              />
              <span>to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1 font-mono"
              />
            </div>
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
        {toast && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {toast}
          </div>
        )}
      </div>

      {/* Printable Sheet Area */}
      <div id="print-sheet" className="pb-10">
        {loading && !selectedAccount ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">Loading printable account &amp; deposit records...</div>
        ) : !selectedAccount && !loading ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500 space-y-2">
            <p>{searchQuery ? `No accounts matched "${searchQuery}".` : 'Search for a member account, FD receipt, or RD certificate above to preview and print.'}</p>
            {searchQuery && <button type="button" onClick={() => { setSearchQuery(''); fetchPrintData({ q: '' }); }} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Clear Search</button>}
          </div>
        ) : selectedAccount && mode === 'RECEIPT' && activeInstrument ? (
          <InvestmentReceiptPrint
            organizationName={institution?.organization_name || 'GGY FINANCE'}
            branchSubtitle={branch?.name || 'DHAVALESHWAR - 587312'}
            receiptTitle={activeInstrument.receiptTitle}
            receiptNumber={activeInstrument.receiptNumber}
            branchCode={selectedAccount.branch_code || branch?.sol_id || '2020'}
            depositType={activeInstrument.depositType}
            accountNumber={selectedAccount.account_number}
            cifNumber={customer.cif_number || '-'}
            depositDate={activeInstrument.depositDate}
            memberName={customer.full_name || 'Member'}
            memberAddress={memberAddress}
            memberPhone={customer.phone || ''}
            principalAmount={activeInstrument.principalAmount}
            tenureMonths={activeInstrument.tenureMonths}
            roiPercent={activeInstrument.roiPercent}
            maturityDate={activeInstrument.maturityDate}
            maturityAmount={activeInstrument.maturityAmount}
            nomineeName={activeInstrument.nomineeName}
            nomineeRelation={activeInstrument.nomineeRelation}
            prePrintedOverlay={prePrintedOverlay}
            isDuplicateCopy={isDuplicateCopy}
          />
        ) : selectedAccount && mode === 'PASSBOOK' ? (
          <PassbookPrint
            organizationName={institution?.organization_name || 'GGY FINANCE'}
            branchName={branch?.name || 'DHAVALESHWAR - 587312'}
            branchCode={selectedAccount.branch_code || branch?.sol_id || '2020'}
            branchAddress={branch?.address || 'Dhavaleshwar, Karnataka'}
            accountNumber={selectedAccount.account_number}
            legacyAccountNumber={selectedAccount.legacy_account_number}
            cifNumber={customer.cif_number || '-'}
            accountType={selectedAccount.account_type || 'DEPOSIT'}
            schemeCode={selectedAccount.scheme_code || 'GEN'}
            openingDate={selectedAccount.opening_date || ''}
            status={selectedAccount.status || 'ACTIVE'}
            memberName={customer.full_name || 'Member'}
            memberAddress={memberAddress}
            memberPhone={customer.phone || ''}
            nomineeName={nominee?.nominee_name || fixedDeposits[0]?.nominee_name || recurringDeposits[0]?.nominee_name}
            currentBalance={Number(selectedAccount.current_balance || 0)}
            entries={filteredPassbookEntries}
            showCover={showCover}
            hideHeadersForContinuation={hideHeadersForContinuation}
          />
        ) : null}
      </div>
    </div>
  );
}
