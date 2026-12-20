'use client';

import React, { useEffect, useState } from 'react';
import { calculateFdMaturity, calculateRdMaturity, type PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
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
      const res = await fetch(`/api/deposits?page=${targetPage}&pageSize=15`, { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (data.success) {
        setFds(data.fixedDeposits || []);
        setRds(data.recurringDeposits || []);
        setFdPagination(data.fdPagination || null);
        setRdPagination(data.rdPagination || null);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Failed to load Fixed & Recurring Deposits.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    loadDeposits(fdPage, rdPage);
  }, [tab, fdPage, rdPage]);

  const handleCloseFd = async (fd: any) => {
    if (settlingId) return;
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
        <div className="flex gap-2">
          <button onClick={() => setTab('FD')} className={`rounded-xl px-4 py-2 text-xs font-bold ${tab === 'FD' ? 'bg-forest-800 text-white' : 'border border-clay bg-white text-forest-900'}`}>
            Fixed Deposits ({fds.length})
          </button>
          <button onClick={() => setTab('RD')} className={`rounded-xl px-4 py-2 text-xs font-bold ${tab === 'RD' ? 'bg-forest-800 text-white' : 'border border-clay bg-white text-forest-900'}`}>
            Recurring Deposits ({rds.length})
          </button>
        </div>
      </div>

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
