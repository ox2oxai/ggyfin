'use client';

import React, { useEffect, useState } from 'react';
import { calculateFdMaturity, calculateRdMaturity, type PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import { useFormDraft } from '../../../lib/use-form-draft';
import { DraftBanner } from '../../../components/DraftBanner';
import { parseJsonSafe } from '../../../lib/safe-fetch';
import {
  PiggyBank,
  Calculator,
  Lock,
  CheckCircle2,
  AlertTriangle,
  X
} from 'lucide-react';

export default function DepositsPage() {
  const [tab, setTab] = useState<'FD' | 'RD'>('FD');
  const [fds, setFds] = useState<any[]>([]);
  const [rds, setRds] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [productPerms, setProductPerms] = useState({ enableFixedDeposits: false, enableRecurringDeposits: false });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [accountsList, setAccountsList] = useState<any[]>([]);
  const [newDeposit, setNewDeposit] = useState({
    kind: 'FD' as 'FD' | 'RD',
    accountId: '',
    amount: 50000,
    roiPercent: 8.5,
    tenureMonths: 12,
    depositDate: new Date().toISOString().slice(0, 10),
    isSeniorCitizen: false
  });

  const defaultNewDeposit = { kind: 'FD' as 'FD' | 'RD', accountId: '', amount: 50000, roiPercent: 8.5, tenureMonths: 12, depositDate: new Date().toISOString().slice(0, 10), isSeniorCitizen: false };
  const { hasRestoredDraft: hasDepDraft, lastSavedAt: depSavedAt, clearDraft: clearDepDraft } = useFormDraft({
    formKey: 'deposits_new',
    value: newDeposit,
    enabled: Boolean(newDeposit.accountId || newDeposit.amount !== 50000),
    onRestore: (d: any) => setNewDeposit((prev) => ({ ...prev, ...d }))
  });
  const modalMaturityPreview = newDeposit.kind === 'FD' ? calculateFdMaturity(Number(newDeposit.amount || 0), Number(newDeposit.roiPercent || 0) + (newDeposit.isSeniorCitizen ? 0.5 : 0), Number(newDeposit.tenureMonths || 12), 'QUARTERLY').totalPayable : calculateRdMaturity(Number(newDeposit.amount || 0), Number(newDeposit.roiPercent || 0), Number(newDeposit.tenureMonths || 12)).maturityValue;

  useEffect(() => {
    const ctrl = new AbortController();
    const loadPerms = () => {
      fetch('/api/config', { cache: 'no-store', signal: ctrl.signal })
        .then((r) => parseJsonSafe(r))
        .then((d) => {
          if (ctrl.signal.aborted) return;
          if (d.success && d.config) {
            const perms = {
              enableFixedDeposits: d.config.enableFixedDeposits === true,
              enableRecurringDeposits: d.config.enableRecurringDeposits === true
            };
            setProductPerms(perms);
            if (!perms.enableFixedDeposits && perms.enableRecurringDeposits) {
              setTab('RD');
              setNewDeposit((p) => ({ ...p, kind: 'RD' }));
            } else if (perms.enableFixedDeposits && !perms.enableRecurringDeposits) {
              setTab('FD');
              setNewDeposit((p) => ({ ...p, kind: 'FD' }));
            }
          }
          setConfigLoaded(true);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setConfigLoaded(true);
        });
    };
    loadPerms();
    window.addEventListener('nbfc_config_updated', loadPerms);
    const sp = new URLSearchParams(window.location.search);
    const acc = sp.get('account');
    fetch('/api/accounts?page=1&pageSize=50', { signal: ctrl.signal })
      .then((r) => parseJsonSafe(r))
      .then((d) => {
        if (ctrl.signal.aborted) return;
        if (d.success && Array.isArray(d.accounts)) {
          setAccountsList(d.accounts);
          if (acc) {
            const found = d.accounts.find((a: any) => a.accountNumber === acc);
            if (found) setNewDeposit((p) => ({ ...p, accountId: found.id }));
          }
        }
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      window.removeEventListener('nbfc_config_updated', loadPerms);
    };
  }, []);

  // Live Calculator State
  const [calcPrincipal, setCalcPrincipal] = useState(50000);
  const [calcRoi, setCalcRoi] = useState(8.5);
  const [calcTenure, setCalcTenure] = useState(12);
  const [calcMonthlyRd, setCalcMonthlyRd] = useState(1000);

  const fdPreview = calculateFdMaturity(calcPrincipal, calcRoi, calcTenure, 'QUARTERLY');
  const rdPreview = calculateRdMaturity(calcMonthlyRd, calcRoi, calcTenure);

  const [fdPage, setFdPage] = useState(1);
  const [rdPage, setRdPage] = useState(1);
  const [fdPagination, setFdPagination] = useState<PaginationMeta | null>(null);
  const [rdPagination, setRdPagination] = useState<PaginationMeta | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const loadDeposits = async (targetFdPage = fdPage, targetRdPage = rdPage) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const targetPage = tab === 'FD' ? targetFdPage : targetRdPage;
      const res = await fetch(`/api/deposits?page=${targetPage}&pageSize=15`, {
        signal: ctrl.signal,
        cache: 'no-store'
      });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (res.ok && data.success) {
        setFds(data.fixedDeposits || []);
        setRds(data.recurringDeposits || []);
        setFdPagination(data.fdPagination || null);
        setRdPagination(data.rdPagination || null);
      } else {
        setErrorMsg(data.message || 'Failed to load deposits.');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Failed to load Fixed & Recurring Deposits.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    loadDeposits(fdPage, rdPage);
    return () => abortRef.current?.abort();
  }, [tab, fdPage, rdPage]);

  const handleCreateDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreateError('');
    if (!newDeposit.accountId) { setCreateError('Please select a member account.'); return; }
    setCreating(true);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const isFd = newDeposit.kind === 'FD';
      const res = await fetch('/api/deposits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          action: isFd ? 'CREATE_FD' : 'CREATE_RD',
          payload: isFd ? {
            accountId: newDeposit.accountId,
            principalAmount: Number(newDeposit.amount),
            depositDate: newDeposit.depositDate,
            tenureMonths: Number(newDeposit.tenureMonths),
            roiPercent: Number(newDeposit.roiPercent),
            isSeniorCitizen: newDeposit.isSeniorCitizen,
            compoundingFrequency: 'QUARTERLY',
            payoutMode: 'CUMULATIVE',
            maturityInstruction: 'PAYOUT',
            form15g15hSubmitted: false
          } : {
            accountId: newDeposit.accountId,
            monthlyInstallment: Number(newDeposit.amount),
            openingDate: newDeposit.depositDate,
            tenureMonths: Number(newDeposit.tenureMonths),
            roiPercent: Number(newDeposit.roiPercent),
            dueDayOfMonth: Math.min(28, Math.max(1, Number(newDeposit.depositDate.slice(8, 10)) || 5))
          }
        })
      });
      const d = await parseJsonSafe(res);
      if (!res.ok || !d.success) { setCreateError(d.message || 'Failed to create deposit.'); return; }
      setToast(d.message);
      const createdKind = newDeposit.kind;
      setNewDeposit(defaultNewDeposit);
      clearDepDraft();
      setShowCreateModal(false);
      if (tab !== createdKind) {
        setTab(createdKind);
      } else {
        await loadDeposits();
      }
    } catch (err: any) {
      setCreateError(err?.name === 'AbortError' ? 'Request timed out on slow network.' : 'Network error creating deposit.');
    } finally {
      clearTimeout(timer);
      setCreating(false);
    }
  };

  const handleCloseFd = async (fd: any) => {
    if (settlingId) return;
    if (!window.confirm(`Settle & close FD ${fd.fd_receipt_number} for ₹${Number(fd.balance_payable || 0).toLocaleString('en-IN')}? This cannot be undone.`)) return;
    setErrorMsg('');
    setSettlingId(fd.id);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch('/api/deposits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          action: 'CLOSE_FD',
          fdId: fd.id,
          amount: Number(fd.balance_payable || 0)
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || 'FD closure blocked.');
        return;
      }
      setToast(data.message);
      await loadDeposits();
    } catch (err: any) {
      setErrorMsg(err?.name === 'AbortError' ? 'Request timed out on slow network.' : 'Network error closing FD.');
    } finally {
      clearTimeout(timer);
      setSettlingId(null);
    }
  };

  if (!configLoaded) {
    return (
      <div className="rounded-3xl border border-clay bg-sandstone-50 p-8 text-center text-xs font-semibold text-forest-800">
        Loading product permissions...
      </div>
    );
  }

  if (!productPerms.enableFixedDeposits && !productPerms.enableRecurringDeposits) {
    return (
      <div className="rounded-3xl border border-amber-300 bg-amber-50 p-6 text-sm text-amber-950 space-y-3">
        <h2 className="text-lg font-bold">Fixed &amp; Recurring Deposits Disabled</h2>
        <p className="text-xs leading-relaxed">
          Under RBI Act Sec 45S &amp; BUDS Act 2019, Fixed Deposits (FD) and Recurring Deposits (RD) are disabled in Money Lending / NBFC-ND mode. An IT / System Admin can enable them in <strong>IT Admin → Institution &amp; Branding</strong> once licensed.
        </p>
        <a
          href="/dashboard/workspace"
          className="inline-flex items-center rounded-xl bg-forest-800 px-4 py-2 text-xs font-bold text-white hover:bg-forest-900"
        >
          Back to Workspace
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {toast && (
        <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-800">
          <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4" />{toast}</span>
          <button onClick={() => setToast('')}><X className="h-4 w-4" /></button>
        </div>
      )}
      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" />{errorMsg}</span>
          <button onClick={() => setErrorMsg('')}><X className="h-4 w-4" /></button>
        </div>
      )}

      <div className="flex flex-col justify-between gap-4 rounded-3xl border border-clay bg-sandstone-50 p-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-forest-900 sm:text-2xl">
            <PiggyBank className="h-6 w-6 text-terracotta-600" />
            <span>Fixed Deposits (FD) & Recurring Deposits (RD)</span>
          </h2>
          <p className="mt-1 text-xs text-forest-800/80">
            Quarterly compounded maturity engine, Total Payable / Paid / Balance tracking, Form 15G/15H & Loan Lien-Lock enforcement.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!productPerms.enableFixedDeposits && !productPerms.enableRecurringDeposits}
            onClick={() => {
              setCreateError('');
              const defaultKind = productPerms.enableFixedDeposits ? 'FD' : 'RD';
              setNewDeposit((p) => ({ ...p, kind: tab === 'RD' && productPerms.enableRecurringDeposits ? 'RD' : defaultKind }));
              setShowCreateModal(true);
            }}
            className="rounded-xl bg-terracotta-500 px-4 py-2 text-xs font-bold text-white hover:bg-terracotta-600 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            + Open FD / RD
          </button>
          {productPerms.enableFixedDeposits && (
            <button onClick={() => setTab('FD')} className={`rounded-xl px-4 py-2 text-xs font-bold ${tab === 'FD' ? 'bg-forest-800 text-white' : 'border border-clay bg-white text-forest-900'}`}>
              Fixed Deposits ({fdPagination?.totalCount ?? fds.length})
            </button>
          )}
          {productPerms.enableRecurringDeposits && (
            <button onClick={() => setTab('RD')} className={`rounded-xl px-4 py-2 text-xs font-bold ${tab === 'RD' ? 'bg-forest-800 text-white' : 'border border-clay bg-white text-forest-900'}`}>
              Recurring Deposits ({rdPagination?.totalCount ?? rds.length})
            </button>
          )}
        </div>
      </div>

      {/* Regulatory Mode Notice when FD & RD are disabled */}
      {!productPerms.enableFixedDeposits && !productPerms.enableRecurringDeposits && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
          <strong>Regulatory Mode (Money Lending / NBFC-ND):</strong> Fixed Deposits (FD) and Recurring Deposits (RD) are currently disabled under RBI Act Sec 45S &amp; BUDS Act 2019. An IT / System Admin can enable them in <strong>IT Admin → Institution &amp; Branding</strong> once licensed (RBI NBFC-D caps: 12–60 months, ≤12.5% p.a.).
        </div>
      )}

      {/* Live Maturity Simulator */}
      <div className="rounded-3xl border border-clay bg-white p-5 shadow-xs">
        <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-forest-900">
          <Calculator className="h-4 w-4 text-amber-600" />
          <span>Live {tab === 'FD' ? 'Fixed Deposit' : 'Recurring Deposit'} Maturity Simulator</span>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          {tab === 'FD' ? (
            <div>
              <label className="block text-[11px] font-bold text-slate-600">FD Principal (₹)</label>
              <input type="number" value={calcPrincipal} onChange={(e) => setCalcPrincipal(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm font-bold" />
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-bold text-slate-600">Monthly RD Installment (₹)</label>
              <input type="number" value={calcMonthlyRd} onChange={(e) => setCalcMonthlyRd(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm font-bold" />
            </div>
          )}
          <div>
            <label className="block text-[11px] font-bold text-slate-600">ROI (% p.a.)</label>
            <input type="number" step="0.25" value={calcRoi} onChange={(e) => setCalcRoi(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm font-bold" />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600">Tenure (Months)</label>
            <input type="number" value={calcTenure} onChange={(e) => setCalcTenure(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm font-bold" />
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3">
            <div className="text-[11px] font-bold text-emerald-800">Estimated Maturity Value</div>
            <div className="text-lg font-bold text-emerald-900">
              ₹{(tab === 'FD' ? fdPreview.totalPayable : rdPreview.maturityValue).toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] text-emerald-700">
              Interest: ₹{(tab === 'FD' ? fdPreview.expectedInterest : rdPreview.interestEarned).toLocaleString('en-IN')}
            </div>
          </div>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="overflow-x-auto rounded-3xl border border-clay bg-white shadow-xs">
        {tab === 'FD' ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-clay bg-sandstone-50 text-forest-800">
              <tr>
                <th className="px-4 py-3 font-bold">Receipt & Member</th>
                <th className="px-4 py-3 font-bold">FD Amt</th>
                <th className="px-4 py-3 font-bold">Deposit / Maturity</th>
                <th className="px-4 py-3 font-bold">ROI / Tenure</th>
                <th className="px-4 py-3 font-bold">Total Payable</th>
                <th className="px-4 py-3 font-bold">Paid / Balance</th>
                <th className="px-4 py-3 font-bold">Status / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-clay/50">
              {loading ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">Loading Fixed Deposits...</td></tr>
              ) : fds.length === 0 ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">No Fixed Deposits recorded yet.</td></tr>
              ) : (
                fds.map((fd) => (
                  <tr key={fd.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold">{fd.fd_receipt_number}</div>
                      <div className="text-slate-600">{fd.accounts?.customers?.full_name || 'Member'}</div>
                    </td>
                    <td className="px-4 py-3 font-bold">₹{Number(fd.principal_amount).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3">
                      <div>{fd.deposit_date}</div>
                      <div className="text-[11px] text-slate-500">Mat: {fd.maturity_date}</div>
                    </td>
                    <td className="px-4 py-3">{fd.roi_percent}% • {fd.tenure_months}m</td>
                    <td className="px-4 py-3 font-bold">₹{Number(fd.total_payable).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3">
                      <div>Paid: ₹{Number(fd.amount_paid).toLocaleString('en-IN')}</div>
                      <div className="font-bold text-amber-800">Bal: ₹{Number(fd.balance_payable).toLocaleString('en-IN')}</div>
                    </td>
                    <td className="px-4 py-3">
                      {fd.closed_date ? (
                        <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-bold">CLOSED ({fd.closed_date})</span>
                      ) : fd.is_lien_marked ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-red-100 px-2 py-1 text-[11px] font-bold text-red-700">
                          <Lock className="h-3 w-3" /> LIEN LOCKED
                        </span>
                      ) : (
                        <button
                          disabled={settlingId === fd.id}
                          onClick={() => handleCloseFd(fd)}
                          className="rounded-lg bg-forest-800 px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                        >
                          {settlingId === fd.id ? 'Settling...' : 'Settle & Close'}
                        </button>
                      )}
                      <div className="mt-1.5">
                        <a href={'/dashboard/print?q=' + encodeURIComponent(fd.fd_receipt_number) + '&mode=RECEIPT'} className="inline-block rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">Print Receipt</a>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-clay bg-sandstone-50 text-forest-800">
              <tr>
                <th className="px-4 py-3 font-bold">RD Certificate & Member</th>
                <th className="px-4 py-3 font-bold">Monthly Inst.</th>
                <th className="px-4 py-3 font-bold">ROI / Tenure</th>
                <th className="px-4 py-3 font-bold">Installments Paid</th>
                <th className="px-4 py-3 font-bold">Total Deposited</th>
                <th className="px-4 py-3 font-bold">Maturity Value</th>
                <th className="px-4 py-3 font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-clay/50">
              {loading ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">Loading Recurring Deposits...</td></tr>
              ) : rds.length === 0 ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">No Recurring Deposits recorded yet.</td></tr>
              ) : (
                rds.map((rd) => (
                  <tr key={rd.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold">{rd.rd_certificate_number}</div>
                      <div className="text-slate-600">{rd.accounts?.customers?.full_name || 'Member'}</div>
                    </td>
                    <td className="px-4 py-3 font-bold">₹{Number(rd.monthly_installment).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3">{rd.roi_percent}% • {rd.tenure_months}m</td>
                    <td className="px-4 py-3">{rd.installments_paid} / {rd.tenure_months}</td>
                    <td className="px-4 py-3">₹{Number(rd.total_principal_deposited).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3 font-bold text-emerald-700">₹{Number(rd.maturity_value).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3"><a href={'/dashboard/print?q=' + encodeURIComponent(rd.rd_certificate_number) + '&mode=RECEIPT'} className="inline-block rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">Print Cert</a></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
{showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4">
          <form onSubmit={handleCreateDeposit} className="max-h-[92vh] overflow-y-auto overflow-x-hidden w-full max-w-md space-y-4 rounded-3xl border border-clay bg-white p-4 sm:p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-forest-900">Open Fixed / Recurring Deposit</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} aria-label="Close modal"><X className="h-5 w-5" /></button>
            </div>
            <DraftBanner hasRestoredDraft={hasDepDraft} lastSavedAt={depSavedAt} onClear={() => { setNewDeposit(defaultNewDeposit); clearDepDraft(); }} />
            {createError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{createError}</div>}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={!productPerms.enableFixedDeposits} onClick={() => setNewDeposit({ ...newDeposit, kind: 'FD' })} className={`rounded-xl py-2 text-xs font-bold disabled:opacity-40 ${newDeposit.kind === 'FD' ? 'bg-forest-800 text-white' : 'border border-clay bg-sandstone-50'}`}>Fixed Deposit (FD)</button>
              <button type="button" disabled={!productPerms.enableRecurringDeposits} onClick={() => setNewDeposit({ ...newDeposit, kind: 'RD' })} className={`rounded-xl py-2 text-xs font-bold disabled:opacity-40 ${newDeposit.kind === 'RD' ? 'bg-forest-800 text-white' : 'border border-clay bg-sandstone-50'}`}>Recurring Deposit (RD)</button>
            </div>
            <div><label className="block text-xs font-bold mb-1">Member Account</label><select required value={newDeposit.accountId} onChange={(e) => setNewDeposit({ ...newDeposit, accountId: e.target.value })} className="w-full rounded-xl border border-clay px-3 py-2 text-xs"><option value="">-- Select Account --</option>{accountsList.map((a) => (<option key={a.id} value={a.id}>{a.accountNumber} — {a.borrowerName}</option>))}</select></div>
            <div className="grid grid-cols-2 gap-3"><div><label className="block text-xs font-bold mb-1">{newDeposit.kind === 'FD' ? 'Principal (₹)' : 'Monthly Inst. (₹)'}</label><input type="number" min={100} required value={newDeposit.amount} onChange={(e) => setNewDeposit({ ...newDeposit, amount: Number(e.target.value) })} className="w-full rounded-xl border border-clay px-3 py-2 text-xs font-mono" /></div><div><label className="block text-xs font-bold mb-1">Start Date</label><input type="date" required value={newDeposit.depositDate} onChange={(e) => setNewDeposit({ ...newDeposit, depositDate: e.target.value })} className="w-full rounded-xl border border-clay px-3 py-2 text-xs" /></div></div>
            <div className="grid grid-cols-2 gap-3"><div><label className="block text-xs font-bold mb-1">ROI (% p.a.)</label><input type="number" step="0.1" min={1} max={24} required value={newDeposit.roiPercent} onChange={(e) => setNewDeposit({ ...newDeposit, roiPercent: Number(e.target.value) })} className="w-full rounded-xl border border-clay px-3 py-2 text-xs font-mono" /></div><div><label className="block text-xs font-bold mb-1">Tenure (Months)</label><input type="number" min={3} max={120} required value={newDeposit.tenureMonths} onChange={(e) => setNewDeposit({ ...newDeposit, tenureMonths: Number(e.target.value) })} className="w-full rounded-xl border border-clay px-3 py-2 text-xs font-mono" /></div></div>
            {newDeposit.kind === 'FD' && (<label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={newDeposit.isSeniorCitizen} onChange={(e) => setNewDeposit({ ...newDeposit, isSeniorCitizen: e.target.checked })} />Senior Citizen (+0.5% p.a. bonus)</label>)}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900 flex justify-between"><span>Estimated Maturity Value:</span><span className="font-mono">₹{Number(modalMaturityPreview || 0).toLocaleString('en-IN')}</span></div>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => { setNewDeposit(defaultNewDeposit); clearDepDraft(); }} className="rounded-xl border border-clay px-3.5 py-2 text-xs font-bold">Clear</button><button type="button" onClick={() => setShowCreateModal(false)} className="rounded-xl border border-clay px-4 py-2 text-xs font-bold">Cancel</button><button type="submit" disabled={creating} className="rounded-xl bg-forest-800 px-5 py-2 text-xs font-bold text-white disabled:opacity-50">{creating ? 'Saving...' : 'Create Deposit'}</button></div>
          </form>
        </div>
      )}
        <PaginationControls
          pagination={tab === 'FD' ? fdPagination : rdPagination}
          onPageChange={(next) => (tab === 'FD' ? setFdPage(next) : setRdPage(next))}
          isLoading={loading}
          itemLabel={tab === 'FD' ? 'fixed deposits' : 'recurring deposits'}
        />
      </div>
    </div>
  );
}
