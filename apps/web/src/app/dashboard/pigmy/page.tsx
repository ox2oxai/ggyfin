'use client';

import React, { useEffect, useState } from 'react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import { CalendarDays, CheckCircle2, Download, IndianRupee, AlertTriangle, X } from 'lucide-react';

export default function PigmyPage() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [daysInMonth, setDaysInMonth] = useState(31);
  const [matrix, setMatrix] = useState<any[]>([]);
  const [dailyTotals, setDailyTotals] = useState<Record<number, number>>({});
  const [grandMonthTotal, setGrandMonthTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [collectingId, setCollectingId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [collectionDate, setCollectionDate] = useState(new Date().toISOString().slice(0, 10));
  const [customAmounts, setCustomAmounts] = useState<Record<string, number>>({});

  const getActiveStaffId = () => {
    try {
      const raw = localStorage.getItem('nbfc_staff_session');
      if (raw) {
        const s = JSON.parse(raw);
        return s.staffNumber || s.username || '202010';
      }
    } catch {}
    return '202010';
  };

  const [pigmyPage, setPigmyPage] = useState(1);
  const [pigmyPagination, setPigmyPagination] = useState<PaginationMeta | null>(null);
  const [showMockTest, setShowMockTest] = useState(false);
  const abortRef = React.useRef<AbortController | null>(null);

  const loadPigmy = async (targetPage = pigmyPage) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const res = await fetch('/api/pigmy?month=' + month + '&page=' + targetPage + '&pageSize=15&includeTest=' + (showMockTest ? 'true' : 'false'), { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (data.success) {
        setDaysInMonth(data.daysInMonth || 31);
        setMatrix(data.matrix || []);
        setDailyTotals(data.dailyTotals || {});
        setGrandMonthTotal(data.grandMonthTotal || 0);
        setPigmyPagination(data.pagination || null);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Failed to load Pigmy statement.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    loadPigmy(pigmyPage);
  }, [month, pigmyPage, showMockTest]);

  const handleQuickCollect = async (pigmyAccountId: string, amount: number) => {
    if (collectingId) return;
    setErrorMsg('');
    setCollectingId(pigmyAccountId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch('/api/pigmy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          action: 'RECORD_COLLECTION',
          agentId: getActiveStaffId(),
          payload: {
            pigmyAccountId,
            collectionDate,
            amount,
            paymentMode: 'CASH',
            offlineClientId: `PGM-${pigmyAccountId}-${collectionDate}-${Math.floor(Date.now() / 1000)}`
          }
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || 'Failed to record collection.');
        return;
      }
      setToast(data.message);
      await loadPigmy();
    } catch (err: any) {
      setErrorMsg(err?.name === 'AbortError' ? 'Collection timed out on slow network. Refresh before retrying.' : 'Network error recording collection.');
    } finally {
      clearTimeout(timer);
      setCollectingId(null);
    }
  };

  const exportCsv = () => {
    const dayHeaders = Array.from({ length: daysInMonth }, (_, i) => String(i + 1).padStart(2, '0'));
    const headers = ['SlNo', 'Name', 'Account No', 'Total for the Month', ...dayHeaders];
    const rows = matrix.map((r) => [
      r.slNo,
      `"${String(r.name || '').replace(/"/g, '""')}"`,
      r.accountNo,
      r.monthTotal,
      ...dayHeaders.map((_, idx) => r.days[idx + 1] || 0)
    ]);
    const footer = ['', 'Total Daily', '', grandMonthTotal, ...dayHeaders.map((_, idx) => dailyTotals[idx + 1] || 0)];
    const csv = [headers.join(','), ...rows.map((r) => r.join(',')), footer.join(',')].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pigmy_statement_${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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
            <CalendarDays className="h-6 w-6 text-terracotta-600" />
            <span>Pigmy Daily Deposit & Monthly Matrix</span>
          </h2>
          <p className="mt-1 text-xs text-forest-800/80">
            31-day monthly crosstab statement with EOD Total Daily cash reconciliation & 1-tap route collector.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 cursor-pointer">
            <input
              type="checkbox"
              checked={showMockTest}
              onChange={(e) => {
                setShowMockTest(e.target.checked);
                setPigmyPage(1);
              }}
              className="h-3.5 w-3.5 accent-amber-600 cursor-pointer"
            />
            <span>Show Mock Test Records</span>
          </label>
          <input
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setPigmyPage(1);
            }}
            className="rounded-xl border border-clay bg-white px-3 py-2 text-xs font-bold"
          />
          <button
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-forest-800 px-4 py-2 text-xs font-bold text-white hover:bg-forest-900"
          >
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </div>
      </div>

      {/* Quick Daily Collector Bar */}
      <div className="rounded-3xl border border-clay bg-white p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-forest-900">
            <IndianRupee className="h-4 w-4 text-terracotta-600" />
            <span>Quick Daily Tap-to-Collect</span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-slate-600">Collection Date:</span>
            <input
              type="date"
              value={collectionDate}
              onChange={(e) => setCollectionDate(e.target.value)}
              className="rounded-lg border border-clay px-2.5 py-1 text-xs font-bold"
            />
          </div>
        </div>
        {matrix.length === 0 ? (
          <div className="text-xs text-slate-500">No active Pigmy accounts yet. Open a PIGMY account via the 5-step wizard or Legacy CSV Importer.</div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {matrix.map((row) => (
              <div key={row.pigmyAccountId} className="flex items-center justify-between rounded-xl border border-clay bg-sandstone-50 p-3 text-xs">
                <div>
                  <div className="font-bold text-forest-900 flex items-center gap-1.5">
                    <span>{row.name}</span>
                    {row.isTest && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300">TEST SANDBOX</span>}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">{row.accountNo} • Daily ₹{row.expectedDailyAmount}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    placeholder={String(row.expectedDailyAmount)}
                    value={customAmounts[row.pigmyAccountId] ?? ''}
                    onChange={(e) => setCustomAmounts({ ...customAmounts, [row.pigmyAccountId]: Number(e.target.value) })}
                    className="w-16 rounded-lg border border-clay bg-white px-2 py-1 text-xs font-bold"
                  />
                  <button
                    disabled={collectingId === row.pigmyAccountId}
                    onClick={() => handleQuickCollect(row.pigmyAccountId, customAmounts[row.pigmyAccountId] ?? row.expectedDailyAmount)}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {collectingId === row.pigmyAccountId ? '...' : 'Collect'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 31-Day Monthly Matrix (Matching Sheet #5) */}
      <div className="overflow-x-auto rounded-3xl border border-clay bg-white shadow-xs">
        <table className="w-full text-left text-[11px]">
          <thead className="border-b border-clay bg-sky-50 text-forest-900">
            <tr>
              <th className="sticky left-0 bg-sky-50 px-3 py-2 font-bold">SlNo</th>
              <th className="sticky left-10 bg-sky-50 px-3 py-2 font-bold">Name</th>
              <th className="px-3 py-2 font-bold">Account No</th>
              <th className="px-3 py-2 font-bold">Month Total</th>
              {Array.from({ length: daysInMonth }, (_, i) => (
                <th key={i} className="px-2 py-2 text-right font-mono font-bold">
                  {String(i + 1).padStart(2, '0')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-clay/40">
            {loading ? (
              <tr><td colSpan={4 + daysInMonth} className="p-6 text-center text-slate-500">Loading Pigmy matrix...</td></tr>
            ) : matrix.length === 0 ? (
              <tr><td colSpan={4 + daysInMonth} className="p-6 text-center text-slate-500">No Pigmy data for {month}.</td></tr>
            ) : (
              matrix.map((r) => (
                <tr key={r.pigmyAccountId} className="hover:bg-sandstone-50">
                  <td className="sticky left-0 bg-white px-3 py-2">{r.slNo}</td>
                  <td className="sticky left-10 bg-white px-3 py-2 font-semibold whitespace-nowrap">{r.name}</td>
                  <td className="px-3 py-2 font-mono">{r.accountNo}</td>
                  <td className="px-3 py-2 font-bold text-emerald-700">₹{r.monthTotal.toLocaleString('en-IN')}</td>
                  {Array.from({ length: daysInMonth }, (_, i) => {
                    const val = r.days[i + 1] || 0;
                    return (
                      <td key={i} className={`px-2 py-2 text-right font-mono ${val > 0 ? 'font-bold text-slate-900' : 'text-slate-300'}`}>
                        {val}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
          {matrix.length > 0 && (
            <tfoot className="border-t-2 border-clay bg-amber-50 font-bold text-forest-900">
              <tr>
                <td colSpan={3} className="px-3 py-2 text-right">Total Daily</td>
                <td className="px-3 py-2 text-emerald-800">₹{grandMonthTotal.toLocaleString('en-IN')}</td>
                {Array.from({ length: daysInMonth }, (_, i) => (
                  <td key={i} className="px-2 py-2 text-right font-mono">
                    {dailyTotals[i + 1] || 0}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
        <PaginationControls
          pagination={pigmyPagination}
          onPageChange={(next) => setPigmyPage(next)}
          isLoading={loading}
          itemLabel="pigmy accounts"
        />
      </div>
    </div>
  );
}
