'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import {
  CalendarDays,
  CheckCircle2,
  Download,
  AlertTriangle,
  X,
  Search,
  MapPin,
  WifiOff,
  RefreshCw,
  Clock
} from 'lucide-react';

interface QueuedPigmyCollection {
  offlineClientId: string;
  pigmyAccountId: string;
  memberName: string;
  accountNo: string;
  collectionDate: string;
  amount: number;
  paymentMode: 'CASH' | 'UPI';
  queuedAt: string;
}

const OFFLINE_QUEUE_KEY = 'nbfc_pigmy_offline_queue';

function readOfflineQueue(): QueuedPigmyCollection[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: QueuedPigmyCollection[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {}
}

function getIstToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export default function PigmyPage() {
  const todayStr = getIstToday();
  const [month, setMonth] = useState(todayStr.slice(0, 7));
  const [collectionDate, setCollectionDate] = useState(todayStr);
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI'>('CASH');
  const [placeFilter, setPlaceFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [dateStatus, setDateStatus] = useState<'ALL' | 'PENDING_ON_DATE' | 'COLLECTED_ON_DATE'>('ALL');

  const [daysInMonth, setDaysInMonth] = useState(31);
  const [places, setPlaces] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<any[]>([]);
  const [dailyTotals, setDailyTotals] = useState<Record<number, number>>({});
  const [grandMonthTotal, setGrandMonthTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [collectingId, setCollectingId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [customAmounts, setCustomAmounts] = useState<Record<string, number>>({});
  const [pigmyPage, setPigmyPage] = useState(1);
  const [pigmyPagination, setPigmyPagination] = useState<PaginationMeta | null>(null);

  // Offline Queue for Tier-2/3 Low-Bandwidth Reliability
  const [offlineQueue, setOfflineQueue] = useState<QueuedPigmyCollection[]>([]);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);

  // Click-a-day-cell Backfill Modal
  const [backfillModal, setBackfillModal] = useState<{
    pigmyAccountId: string;
    memberName: string;
    accountNo: string;
    date: string;
    amount: number;
    mode: 'CASH' | 'UPI';
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const initialMountRef = useRef(true);
  const loadPigmyRef = useRef<() => void>(() => {});

  const loadPigmy = async (targetPage = pigmyPage) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        month,
        page: String(targetPage),
        pageSize: '25',
        collectionDate,
        dateStatus
      });
      if (placeFilter && placeFilter !== 'ALL') qs.set('place', placeFilter);
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());

      const res = await fetch(`/api/pigmy?${qs.toString()}`, { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (res.ok && data.success) {
        setDaysInMonth(data.daysInMonth || 31);
        setPlaces(Array.isArray(data.places) ? data.places : []);
        setMatrix(data.matrix || []);
        setDailyTotals(data.dailyTotals || {});
        setGrandMonthTotal(data.grandMonthTotal || 0);
        setPigmyPagination(data.pagination || null);
      } else {
        setErrorMsg(data.message || `Failed to load Pigmy statement (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Network slow or offline. Check connection and retry.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    const pending = readOfflineQueue();
    setOfflineQueue(pending);
    if (pending.length > 0 && typeof navigator !== 'undefined' && navigator.onLine) {
      syncOfflineQueue();
    }
  }, []);

  loadPigmyRef.current = () => loadPigmy(pigmyPage);

  useEffect(() => {
    if (initialMountRef.current) {
      initialMountRef.current = false;
      loadPigmy(pigmyPage);
      return;
    }
    const delay = searchTerm ? 250 : 0;
    const timer = setTimeout(() => {
      loadPigmy(pigmyPage);
    }, delay);
    return () => clearTimeout(timer);
  }, [month, pigmyPage, placeFilter, searchTerm, dateStatus, collectionDate]);

  const syncOfflineQueue = async () => {
    const current = readOfflineQueue();
    if (current.length === 0 || isSyncingQueue) return;
    setIsSyncingQueue(true);
    setErrorMsg('');
    const remaining: QueuedPigmyCollection[] = [];
    let syncedCount = 0;

    for (const item of current) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        const res = await fetch('/api/pigmy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            action: 'RECORD_COLLECTION',
            payload: {
              pigmyAccountId: item.pigmyAccountId,
              collectionDate: item.collectionDate,
              amount: item.amount,
              paymentMode: item.paymentMode,
              offlineClientId: item.offlineClientId
            }
          })
        });
        clearTimeout(timer);
        const data = await res.json();
        if (res.ok && data.success) {
          syncedCount++;
        } else if (res.status >= 400 && res.status < 500 && res.status !== 409) {
          // Permanent validation error: surface and drop from queue
          setErrorMsg(`Offline item for ${item.memberName} (${item.collectionDate}) rejected: ${data.message}`);
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }

    writeOfflineQueue(remaining);
    setOfflineQueue(remaining);
    setIsSyncingQueue(false);
    if (syncedCount > 0) {
      setToast(`Synced ${syncedCount} offline Pigmy collection(s) cleanly.`);
      loadPigmyRef.current();
    }
  };

  useEffect(() => {
    const onOnline = () => {
      syncOfflineQueue();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  const submitCollection = async (opts: {
    pigmyAccountId: string;
    memberName: string;
    accountNo: string;
    targetDate: string;
    amount: number;
    mode: 'CASH' | 'UPI';
  }): Promise<boolean> => {
    if (collectingId) return false;
    if (!Number.isFinite(opts.amount) || opts.amount <= 0) {
      setErrorMsg('Please enter a positive collection amount.');
      return false;
    }
    if (opts.targetDate > todayStr) {
      setErrorMsg('Collection date cannot be in the future.');
      return false;
    }

    setErrorMsg('');
    setCollectingId(opts.pigmyAccountId);
    const offlineClientId = `PGM_OFF_${Date.now()}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const res = await fetch('/api/pigmy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          action: 'RECORD_COLLECTION',
          payload: {
            pigmyAccountId: opts.pigmyAccountId,
            collectionDate: opts.targetDate,
            amount: opts.amount,
            paymentMode: opts.mode,
            offlineClientId
          }
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setToast(data.message);
        await loadPigmy(pigmyPage);
        return true;
      } else if (res.status >= 500) {
        throw new Error(data.message || 'Server error');
      } else {
        setErrorMsg(data.message || 'Failed to record collection.');
        return false;
      }
    } catch (err: any) {
      // Network drop / timeout / 5xx -> Queue safely in localStorage so zero data is lost
      const queuedItem: QueuedPigmyCollection = {
        offlineClientId,
        pigmyAccountId: opts.pigmyAccountId,
        memberName: opts.memberName,
        accountNo: opts.accountNo,
        collectionDate: opts.targetDate,
        amount: opts.amount,
        paymentMode: opts.mode,
        queuedAt: new Date().toISOString()
      };
      const updatedQueue = [queuedItem, ...readOfflineQueue()];
      writeOfflineQueue(updatedQueue);
      setOfflineQueue(updatedQueue);
      setToast(`Network unstable: ₹${opts.amount} for ${opts.memberName} (${opts.targetDate}) saved to Offline Queue and will auto-sync.`);
      return true;
    } finally {
      clearTimeout(timer);
      setCollectingId(null);
    }
  };

  const exportCsv = () => {
    const dayHeaders = Array.from({ length: daysInMonth }, (_, i) => `Day_${i + 1}`);
    const headers = ['SlNo', 'Member_Name', 'Place', 'Account_No', 'Month_Total', ...dayHeaders];
    const rows = matrix.map((r) => [
      r.slNo,
      `"${String(r.name || '').replace(/"/g, '""')}"`,
      `"${String(r.place || '').replace(/"/g, '""')}"`,
      r.accountNo,
      r.monthTotal,
      ...dayHeaders.map((_, idx) => r.days[idx + 1] || 0)
    ]);
    const footer = ['', 'Total Daily', '', '', grandMonthTotal, ...dayHeaders.map((_, idx) => dailyTotals[idx + 1] || 0)];
    const csv = [headers.join(','), ...rows.map((r) => r.join(',')), footer.join(',')].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pigmy_statement_${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isBackfillDate = collectionDate < todayStr;
  const selectedDayNum = collectionDate.startsWith(month) ? Number(collectionDate.split('-')[2]) : null;

  return (
    <div className="space-y-5">
      {toast && (
        <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-800">
          <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0" />{toast}</span>
          <button onClick={() => setToast('')} className="cursor-pointer"><X className="h-4 w-4" /></button>
        </div>
      )}
      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{errorMsg}</span>
          <button onClick={() => setErrorMsg('')} className="cursor-pointer"><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* Offline Queue Banner (Zero Data Loss on Tier-2/3 Networks) */}
      {offlineQueue.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-center gap-2.5 font-bold">
            <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
            <span>{offlineQueue.length} collection(s) saved in Offline Queue — safe from loss, waiting to sync.</span>
          </div>
          <button
            type="button"
            disabled={isSyncingQueue}
            onClick={syncOfflineQueue}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
            <span>{isSyncingQueue ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>
      )}

      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 rounded-3xl border border-clay bg-sandstone-50 p-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-forest-900 sm:text-2xl">
            <CalendarDays className="h-6 w-6 text-terracotta-600" />
            <span>Pigmy Daily Deposit &amp; Route Matrix</span>
          </h2>
          <p className="mt-1 text-xs text-forest-800/80">
            Filter by place, search member, collect in 1 tap, or click any past date cell to backfill missed collections.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            className="inline-flex items-center gap-1.5 rounded-xl bg-forest-800 px-4 py-2 text-xs font-bold text-white hover:bg-forest-900 cursor-pointer"
          >
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </div>
      </div>

      {/* Route, Date & Backfill Control Bar (Scales to 1,000+ Accounts) */}
      <div className="rounded-3xl border border-clay bg-white p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-forest-800/50 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search name, phone, Pigmy #..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPigmyPage(1);
              }}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-clay bg-sandstone-50 font-medium text-forest-900"
            />
          </div>

          {/* Place / Village / Taluk */}
          <div className="relative">
            <MapPin className="w-3.5 h-3.5 text-forest-800/50 absolute left-3 top-2.5" />
            <select
              value={placeFilter}
              onChange={(e) => {
                setPlaceFilter(e.target.value);
                setPigmyPage(1);
              }}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-clay bg-sandstone-50 font-bold text-forest-900"
            >
              <option value="ALL">All Places / Routes</option>
              {places.map((pl) => (
                <option key={pl} value={pl}>{pl}</option>
              ))}
            </select>
          </div>

          {/* Status on Collection Date */}
          <select
            value={dateStatus}
            onChange={(e) => {
              setDateStatus(e.target.value as any);
              setPigmyPage(1);
            }}
            className="w-full px-3 py-2 rounded-xl border border-clay bg-sandstone-50 font-bold text-forest-900"
          >
            <option value="ALL">All Members</option>
            <option value="PENDING_ON_DATE">Pending on {collectionDate}</option>
            <option value="COLLECTED_ON_DATE">Collected on {collectionDate}</option>
          </select>

          {/* Collection / Backfill Date */}
          <div className="flex items-center gap-2">
            <span className="font-bold text-forest-800 shrink-0">Date:</span>
            <input
              type="date"
              max={todayStr}
              value={collectionDate}
              onChange={(e) => {
                const val = e.target.value;
                setCollectionDate(val);
                if (val && val.slice(0, 7) !== month) {
                  setMonth(val.slice(0, 7));
                }
                setPigmyPage(1);
              }}
              className="w-full rounded-xl border border-clay bg-sandstone-50 px-2.5 py-2 text-xs font-bold text-forest-900"
            />
          </div>

          {/* Payment Mode */}
          <div className="flex items-center gap-2">
            <span className="font-bold text-forest-800 shrink-0">Mode:</span>
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as 'CASH' | 'UPI')}
              className="w-full rounded-xl border border-clay bg-sandstone-50 px-3 py-2 text-xs font-bold text-forest-900"
            >
              <option value="CASH">CASH</option>
              <option value="UPI">UPI</option>
            </select>
          </div>
        </div>

        {isBackfillDate && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950">
            <span className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-700 shrink-0" />
              <span>BACKFILL MODE ACTIVE: Collections tapped below will be recorded for <strong>{collectionDate}</strong> (past date).</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setCollectionDate(todayStr);
                setMonth(todayStr.slice(0, 7));
                setPigmyPage(1);
              }}
              className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 border border-amber-300 hover:bg-amber-100 cursor-pointer shrink-0"
            >
              Reset to Today
            </button>
          </div>
        )}
      </div>

      {/* Unified Route Collection & 31-Day Matrix */}
      <div className="overflow-hidden rounded-3xl border border-clay bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clay bg-sandstone-50 px-5 py-3 text-xs">
          <span className="font-bold text-forest-900">
            Showing {matrix.length} account(s) {pigmyPagination ? `of ${pigmyPagination.totalCount.toLocaleString('en-IN')}` : ''} • Tip: Click any day cell to backfill that date
          </span>
          <span className="font-mono font-bold text-forest-900">
            Month Total: ₹{grandMonthTotal.toLocaleString('en-IN')}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-clay bg-sandstone-100 text-[11px] font-bold uppercase text-forest-900/80">
                <th className="sticky left-0 z-10 bg-sandstone-100 px-3 py-3">Sl</th>
                <th className="sticky left-8 z-10 bg-sandstone-100 px-3 py-3 min-w-[200px]">Member &amp; Place</th>
                <th className="px-3 py-3 min-w-[190px] bg-emerald-50/70 text-emerald-950">
                  {isBackfillDate ? `Backfill (${collectionDate})` : `Collect Today`}
                </th>
                {Array.from({ length: daysInMonth }, (_, i) => {
                  const d = i + 1;
                  const isSelectedDay = selectedDayNum === d;
                  return (
                    <th
                      key={d}
                      className={`px-2 py-3 text-center min-w-[42px] ${isSelectedDay ? 'bg-amber-100 text-amber-950' : ''}`}
                    >
                      {d}
                    </th>
                  );
                })}
                <th className="px-3 py-3 text-right font-bold bg-sandstone-200/70">Month Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-clay/40">
              {loading ? (
                <tr>
                  <td colSpan={daysInMonth + 4} className="p-8 text-center text-slate-500">
                    Loading Pigmy matrix...
                  </td>
                </tr>
              ) : matrix.length === 0 ? (
                <tr>
                  <td colSpan={daysInMonth + 4} className="p-8 text-center text-slate-500">
                    No Pigmy accounts match the selected place/date/search filters.
                  </td>
                </tr>
              ) : (
                matrix.map((row) => {
                  const amtValue = customAmounts[row.pigmyAccountId] ?? row.expectedDailyAmount;
                  const collectedOnSelected = selectedDayNum ? (row.days[selectedDayNum] || 0) : 0;
                  return (
                    <tr key={row.pigmyAccountId} className="hover:bg-sandstone-50/60">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2.5 font-mono text-slate-600">{row.slNo}</td>
                      <td className="sticky left-8 z-10 bg-white px-3 py-2.5">
                        <div className="font-bold text-forest-900 flex items-center gap-1.5">
                          <span>{row.name}</span>
                          {row.isTest && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300">
                              TEST SANDBOX
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {row.accountNo} • {row.place} • Daily ₹{row.expectedDailyAmount}
                        </div>
                      </td>
                      <td className="px-3 py-2 bg-emerald-50/30">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            value={amtValue}
                            onChange={(e) =>
                              setCustomAmounts({ ...customAmounts, [row.pigmyAccountId]: Number(e.target.value) })
                            }
                            className="w-20 rounded-lg border border-clay bg-white px-2 py-1.5 text-xs font-bold text-forest-900"
                          />
                          <button
                            type="button"
                            disabled={collectingId === row.pigmyAccountId}
                            onClick={() =>
                              submitCollection({
                                pigmyAccountId: row.pigmyAccountId,
                                memberName: row.name,
                                accountNo: row.accountNo,
                                targetDate: collectionDate,
                                amount: amtValue,
                                mode: paymentMode
                              })
                            }
                            className={`rounded-lg px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50 ${
                              isBackfillDate
                                ? 'bg-amber-600 hover:bg-amber-700'
                                : 'bg-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            {collectingId === row.pigmyAccountId
                              ? '...'
                              : collectedOnSelected > 0
                                ? '+ Add'
                                : isBackfillDate
                                  ? 'Backfill'
                                  : 'Collect'}
                          </button>
                        </div>
                      </td>
                      {Array.from({ length: daysInMonth }, (_, i) => {
                        const d = i + 1;
                        const val = row.days[d] || 0;
                        const cellDate = `${month}-${String(d).padStart(2, '0')}`;
                        const isFuture = cellDate > todayStr;
                        return (
                          <td key={d} className="px-1 py-2 text-center font-mono">
                            <button
                              type="button"
                              disabled={isFuture}
                              title={isFuture ? 'Future date' : `Click to record/backfill for ${cellDate}`}
                              onClick={() =>
                                setBackfillModal({
                                  pigmyAccountId: row.pigmyAccountId,
                                  memberName: row.name,
                                  accountNo: row.accountNo,
                                  date: cellDate,
                                  amount: row.expectedDailyAmount,
                                  mode: paymentMode
                                })
                              }
                              className={`w-full rounded px-1 py-1 text-[11px] transition-colors ${
                                isFuture
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : val > 0
                                    ? 'font-bold text-forest-900 bg-emerald-50 hover:bg-emerald-100 cursor-pointer'
                                    : 'text-slate-400 hover:bg-amber-50 hover:text-amber-900 cursor-pointer'
                              }`}
                            >
                              {val > 0 ? val : '0'}
                            </button>
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-right font-mono font-bold bg-sandstone-50">
                        ₹{row.monthTotal.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-clay bg-amber-50/70 font-mono font-bold text-forest-950">
                <td className="sticky left-0 z-10 bg-amber-50 px-3 py-3" colSpan={3}>
                  Page Daily Total (Production)
                </td>
                {Array.from({ length: daysInMonth }, (_, i) => (
                  <td key={i + 1} className="px-2 py-3 text-center">
                    {dailyTotals[i + 1] || 0}
                  </td>
                ))}
                <td className="px-3 py-3 text-right bg-amber-100">₹{grandMonthTotal.toLocaleString('en-IN')}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <PaginationControls
          pagination={pigmyPagination}
          onPageChange={(next) => setPigmyPage(next)}
          isLoading={loading}
          itemLabel="pigmy accounts"
        />
      </div>

      {/* Click-Cell Backfill / Record Modal */}
      {backfillModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-3xl border border-clay bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between border-b border-clay pb-3">
              <div>
                <h3 className="text-base font-bold text-forest-900">
                  {backfillModal.date < todayStr ? 'Backfill Missed Collection' : 'Record Pigmy Collection'}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {backfillModal.memberName} ({backfillModal.accountNo})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBackfillModal(null)}
                className="rounded-full p-1 hover:bg-sandstone-100 cursor-pointer"
              >
                <X className="h-4 w-4 text-slate-600" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-forest-800 mb-1">Collection Date</label>
                <input
                  type="date"
                  max={todayStr}
                  value={backfillModal.date}
                  onChange={(e) => setBackfillModal({ ...backfillModal, date: e.target.value })}
                  className="w-full rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900"
                />
              </div>

              <div>
                <label className="block font-bold text-forest-800 mb-1">Amount (₹)</label>
                <input
                  type="number"
                  min={1}
                  value={backfillModal.amount}
                  onChange={(e) => setBackfillModal({ ...backfillModal, amount: Number(e.target.value) })}
                  className="w-full rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900"
                />
              </div>

              <div>
                <label className="block font-bold text-forest-800 mb-1">Payment Mode</label>
                <select
                  value={backfillModal.mode}
                  onChange={(e) => setBackfillModal({ ...backfillModal, mode: e.target.value as 'CASH' | 'UPI' })}
                  className="w-full rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900"
                >
                  <option value="CASH">CASH</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-clay">
              <button
                type="button"
                onClick={() => setBackfillModal(null)}
                className="rounded-xl bg-sandstone-200 px-4 py-2 text-xs font-bold text-forest-900 hover:bg-sandstone-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={collectingId === backfillModal.pigmyAccountId}
                onClick={async () => {
                  const ok = await submitCollection({
                    pigmyAccountId: backfillModal.pigmyAccountId,
                    memberName: backfillModal.memberName,
                    accountNo: backfillModal.accountNo,
                    targetDate: backfillModal.date,
                    amount: backfillModal.amount,
                    mode: backfillModal.mode
                  });
                  if (ok) setBackfillModal(null);
                }}
                className="rounded-xl bg-forest-800 px-5 py-2 text-xs font-bold text-white hover:bg-forest-900 cursor-pointer disabled:opacity-50"
              >
                {collectingId === backfillModal.pigmyAccountId ? 'Saving...' : 'Save Collection'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
