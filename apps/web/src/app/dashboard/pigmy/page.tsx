'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import { useFormDraft } from '../../../lib/use-form-draft';
import { parseJsonSafe } from '../../../lib/safe-fetch';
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
  Clock,
  ListChecks,
  Table2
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

interface PigmySummary {
  totalAccounts: number;
  pendingCount: number;
  collectedCount: number;
  collectedAmountOnDate: number;
}

const OFFLINE_QUEUE_KEY = 'nbfc_pigmy_offline_queue';

function getIstToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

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

export default function PigmyPage() {
  const todayStr = getIstToday();
  const [activeView, setActiveView] = useState<'queue' | 'statement'>('queue');

  const [month, setMonth] = useState(todayStr.slice(0, 7));
  const [collectionDate, setCollectionDate] = useState(todayStr);
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI'>('CASH');
  const [placeFilter, setPlaceFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [statementFilter, setStatementFilter] = useState<'ALL' | 'COLLECTED_ON_DATE' | 'PENDING_ON_DATE'>('ALL');

  const [daysInMonth, setDaysInMonth] = useState(31);
  const [places, setPlaces] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<any[]>([]);
  const [dailyTotals, setDailyTotals] = useState<Record<number, number>>({});
  const [grandMonthTotal, setGrandMonthTotal] = useState(0);
  const [summary, setSummary] = useState<PigmySummary>({
    totalAccounts: 0,
    pendingCount: 0,
    collectedCount: 0,
    collectedAmountOnDate: 0
  });

  const [loading, setLoading] = useState(true);
  const [collectingId, setCollectingId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [customAmounts, setCustomAmounts] = useState<Record<string, number>>({});
  useFormDraft({ formKey: 'pigmy_custom_amounts', value: customAmounts, enabled: Object.keys(customAmounts).length > 0, onRestore: (d: any) => { if (d && typeof d === 'object') setCustomAmounts(d); } });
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
  const syncingRef = useRef(false);
  const collectingLockRef = useRef(false);

  const loadPigmy = async (targetPage = pigmyPage) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setErrorMsg('');
    setLoading(true);
    try {
      const effectiveDateStatus = activeView === 'queue' ? 'PENDING_ON_DATE' : statementFilter;
      const qs = new URLSearchParams({
        month,
        page: String(targetPage),
        pageSize: '25',
        collectionDate,
        dateStatus: effectiveDateStatus,
        includeMatrix: activeView === 'statement' ? 'true' : 'false'
      });
      if (placeFilter && placeFilter !== 'ALL') qs.set('place', placeFilter);
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());

      const res = await fetch(`/api/pigmy?${qs.toString()}`, { signal: ctrl.signal });
      const data = await parseJsonSafe(res);
      if (ctrl.signal.aborted) return;
      if (res.ok && data.success) {
        const rows = data.matrix || [];
        if (rows.length === 0 && targetPage > 1 && data.pagination?.totalPages > 0) {
          setPigmyPage(Math.max(1, data.pagination.totalPages));
          return;
        }
        setDaysInMonth(data.daysInMonth || 31);
        setPlaces(Array.isArray(data.places) ? data.places : []);
        setMatrix(data.matrix || []);
        setDailyTotals(data.dailyTotals || {});
        setGrandMonthTotal(data.grandMonthTotal || 0);
        if (data.summary) setSummary(data.summary);
        setPigmyPagination(data.pagination || null);
      } else {
        setErrorMsg(data.message || `Failed to load Pigmy data (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Network slow or offline. Check connection and retry.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  loadPigmyRef.current = () => loadPigmy(pigmyPage);

  const syncOfflineQueue = async () => {
    const current = readOfflineQueue();
    if (current.length === 0 || syncingRef.current) return;
    syncingRef.current = true;
    setIsSyncingQueue(true);
    setErrorMsg('');
    const settledIds = new Set<string>();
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
        const data = await parseJsonSafe(res);
        if (res.ok && data.success) {
          syncedCount++;
          settledIds.add(item.offlineClientId);
        } else if (res.status >= 400 && res.status < 500 && res.status !== 409) {
          settledIds.add(item.offlineClientId);
          setErrorMsg(`Offline item for ${item.memberName} (${item.collectionDate}) rejected: ${data.message}`);
        }
      } catch {
        // Keep in queue for retry
      }
    }

    // Merge with latest localStorage so items queued mid-sync are never overwritten
    const latestQueue = readOfflineQueue().filter((q) => !settledIds.has(q.offlineClientId));
    writeOfflineQueue(latestQueue);
    setOfflineQueue(latestQueue);
    syncingRef.current = false;
    setIsSyncingQueue(false);
    if (syncedCount > 0) {
      setToast(`Synced ${syncedCount} offline Pigmy collection(s) cleanly.`);
      loadPigmyRef.current();
    }
  };

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const accParam = sp.get('account');
    if (accParam) { setSearchTerm(accParam); setActiveView('statement'); }
    const pending = readOfflineQueue();
    setOfflineQueue(pending);
    if (pending.length > 0 && typeof navigator !== 'undefined' && navigator.onLine) {
      syncOfflineQueue();
    }
    const onOnline = () => syncOfflineQueue();
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      abortRef.current?.abort();
    };
  }, []);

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
  }, [activeView, month, pigmyPage, placeFilter, searchTerm, statementFilter, collectionDate]);

  const submitCollection = async (opts: {
    pigmyAccountId: string;
    memberName: string;
    accountNo: string;
    targetDate: string;
    amount: number;
    mode: 'CASH' | 'UPI';
  }): Promise<boolean> => {
    if (collectingLockRef.current || collectingId) return false;
    if (!Number.isFinite(opts.amount) || opts.amount <= 0) {
      setErrorMsg('Please enter a positive collection amount.');
      return false;
    }
    if (opts.targetDate > todayStr) {
      setErrorMsg('Collection date cannot be in the future.');
      return false;
    }

    collectingLockRef.current = true;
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
      const data = await parseJsonSafe(res);
      if (res.ok && data.success) {
        setToast(data.message);
        // Immediately remove from Collect Queue view if collecting for active date
        if (activeView === 'queue' && opts.targetDate === collectionDate) {
          setMatrix((prev) => prev.filter((r) => r.pigmyAccountId !== opts.pigmyAccountId));
        }
        await loadPigmy(pigmyPage);
        return true;
      } else if (res.status >= 500) {
        throw new Error(data.message || 'Server error');
      } else {
        setErrorMsg(data.message || 'Failed to record collection.');
        return false;
      }
    } catch {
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
      if (activeView === 'queue' && opts.targetDate === collectionDate) {
        setMatrix((prev) => prev.filter((r) => r.pigmyAccountId !== opts.pigmyAccountId));
      }
      setToast(
        `Network unstable: ₹${opts.amount} for ${opts.memberName} (${opts.targetDate}) saved to Offline Queue and will auto-sync.`
      );
      return true;
    } finally {
      clearTimeout(timer);
      collectingLockRef.current = false;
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
    const footer = ['', 'Page Daily Total', '', '', grandMonthTotal, ...dayHeaders.map((_, idx) => dailyTotals[idx + 1] || 0)];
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
  const queuedIdsForDate = new Set(
    offlineQueue.filter((q) => q.collectionDate === collectionDate).map((q) => q.pigmyAccountId)
  );
  const queueVisibleRows = matrix.filter((r) => !queuedIdsForDate.has(r.pigmyAccountId));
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

      {/* Header & View Switcher */}
      <div className="flex flex-col justify-between gap-4 rounded-3xl border border-clay bg-sandstone-50 p-5 sm:p-6 lg:flex-row lg:items-center">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-forest-900 sm:text-2xl">
            <CalendarDays className="h-6 w-6 text-terracotta-600" />
            <span>Pigmy Daily Deposit Collection</span>
          </h2>
          <p className="mt-1 text-xs text-forest-800/80">
            Collect today&apos;s pending route members in 1 tap, or switch to Statement &amp; 31-Day Matrix for full history &amp; backfill.
          </p>
        </div>

        {/* Two Purpose-Built Views */}
        <div className="flex flex-wrap items-center gap-2 bg-sandstone-200/70 p-1.5 rounded-2xl border border-clay text-xs font-bold w-fit">
          <button
            type="button"
            onClick={() => {
              setActiveView('queue');
              setPigmyPage(1);
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl transition-all cursor-pointer ${
              activeView === 'queue' ? 'bg-forest-800 text-white shadow-xs' : 'text-forest-900 hover:bg-sandstone-100'
            }`}
          >
            <ListChecks className="h-4 w-4" />
            <span>Collect Queue ({summary.pendingCount})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveView('statement');
              setPigmyPage(1);
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl transition-all cursor-pointer ${
              activeView === 'statement' ? 'bg-forest-800 text-white shadow-xs' : 'text-forest-900 hover:bg-sandstone-100'
            }`}
          >
            <Table2 className="h-4 w-4" />
            <span>Collected &amp; 31-Day Statement ({summary.totalAccounts})</span>
          </button>
        </div>
      </div>

      {/* Progress Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800 block">
            Pending for {collectionDate}
          </span>
          <div className="text-xl font-bold text-amber-950 mt-1">{summary.pendingCount.toLocaleString('en-IN')} Members</div>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 block">
            Collected on {collectionDate}
          </span>
          <div className="text-xl font-bold text-emerald-950 mt-1">
            {summary.collectedCount.toLocaleString('en-IN')} Members • ₹{summary.collectedAmountOnDate.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="rounded-2xl border border-clay bg-white p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-forest-800 block">
            Route / Filter Total
          </span>
          <div className="text-xl font-bold text-forest-900 mt-1">{summary.totalAccounts.toLocaleString('en-IN')} Accounts</div>
        </div>
      </div>

      {/* Shared Route & Date Filter Bar */}
      <div className="rounded-3xl border border-clay bg-white p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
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

          {activeView === 'statement' ? (
            <select
              value={statementFilter}
              onChange={(e) => {
                setStatementFilter(e.target.value as any);
                setPigmyPage(1);
              }}
              className="w-full px-3 py-2 rounded-xl border border-clay bg-sandstone-50 font-bold text-forest-900"
            >
              <option value="ALL">All Members</option>
              <option value="COLLECTED_ON_DATE">Collected on {collectionDate}</option>
              <option value="PENDING_ON_DATE">Pending on {collectionDate}</option>
            </select>
          ) : (
            <button
              type="button"
              onClick={() => loadPigmy(pigmyPage)}
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900 hover:bg-sandstone-100 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Queue</span>
            </button>
          )}{/* Clear Filters */}
          {(placeFilter !== 'ALL' || searchTerm || statementFilter !== 'ALL') && (
            <button type="button" onClick={() => { setPlaceFilter('ALL'); setSearchTerm(''); setStatementFilter('ALL'); setPigmyPage(1); }} className="rounded-xl border border-clay bg-white px-3 py-2 text-xs font-bold text-forest-900 hover:bg-sandstone-100 cursor-pointer">Clear Filters</button>)}
        </div>

        {isBackfillDate && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950">
            <span className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-700 shrink-0" />
              <span>BACKFILL MODE ACTIVE: Collections will be recorded for <strong>{collectionDate}</strong> (past date).</span>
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

      {/* ============================================================ */}
      {/* VIEW 1 (DEFAULT): CLEAN DAILY COLLECT QUEUE (NO 31-DAY WALL) */}
      {/* ============================================================ */}
      {activeView === 'queue' && (
        <div className="overflow-hidden rounded-3xl border border-clay bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clay bg-sandstone-50 px-5 py-3 text-xs font-bold text-forest-900">
            <span>
              Pending Collection Queue for {collectionDate} ({queueVisibleRows.length} shown)
            </span>
            <span className="text-forest-800/70 font-medium">Collected members auto-clear from this list</span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading pending route queue...</div>
          ) : queueVisibleRows.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <CheckCircle2 className="h-8 w-8 text-emerald-600 mx-auto" />
              <p className="text-sm font-bold text-forest-900">
                All pending collections completed for {collectionDate}!
              </p>
              <p className="text-xs text-slate-500">
                Switch to &ldquo;Collected &amp; 31-Day Statement&rdquo; to review collected members, add a second payment, or backfill another date.
              </p>
              {queuedIdsForDate.size > 0 && (
                <p className="text-xs font-semibold text-amber-700">
                  Note: {queuedIdsForDate.size} member(s) for {collectionDate} are in your Offline Queue waiting to sync.
                </p>
              )}
            </div>
          ) : (
            <div className="divide-y divide-clay/40">
              {queueVisibleRows.map((row) => {
                const amtValue = customAmounts[row.pigmyAccountId] ?? row.expectedDailyAmount;
                return (
                  <div
                    key={row.pigmyAccountId}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 hover:bg-sandstone-50/70 transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-400">#{row.slNo}</span>
                        <span className="text-sm font-bold text-forest-900">{row.name}</span>
                        {row.isTest && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300">
                            TEST SANDBOX
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 font-mono flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span>{row.accountNo}</span>
                        <span>• {row.place}</span>
                        {row.phone && <span>• {row.phone}</span>}
                        <span className="font-bold text-forest-800">• Daily ₹{row.expectedDailyAmount}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="relative">
                        <span className="absolute left-2.5 top-2 text-xs font-bold text-slate-500">₹</span>
                        <input
                          type="number"
                          min={1}
                          value={amtValue}
                          onChange={(e) =>
                            setCustomAmounts({ ...customAmounts, [row.pigmyAccountId]: Number(e.target.value) })
                          }
                          className="w-24 rounded-xl border border-clay bg-sandstone-50 pl-6 pr-2.5 py-2 text-xs font-bold text-forest-900"
                        />
                      </div>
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
                        className={`rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50 ${
                          isBackfillDate ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'
                        }`}
                      >
                        {collectingId === row.pigmyAccountId
                          ? 'Saving...'
                          : isBackfillDate
                            ? `Backfill (${paymentMode})`
                            : `Collect (${paymentMode})`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <PaginationControls
            pagination={pigmyPagination}
            onPageChange={(next) => setPigmyPage(next)}
            isLoading={loading}
            itemLabel="pending accounts"
          />
        </div>
      )}

      {/* ============================================================ */}
      {/* VIEW 2: COLLECTED & 31-DAY STATEMENT MATRIX                  */}
      {/* ============================================================ */}
      {activeView === 'statement' && (
        <div className="overflow-hidden rounded-3xl border border-clay bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clay bg-sandstone-50 px-5 py-3 text-xs">
            <span className="font-bold text-forest-900">
              31-Day Monthly Statement ({month}) • Click any day cell to record/backfill
            </span>
            <div className="flex items-center gap-3">
              <input
                type="month"
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setPigmyPage(1);
                }}
                className="rounded-lg border border-clay bg-white px-2.5 py-1 text-xs font-bold"
              />
              <button
                type="button"
                onClick={exportCsv}
                className="inline-flex items-center gap-1 rounded-lg bg-forest-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-900 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Export CSV
              </button>
              <span className="font-mono font-bold text-forest-900">
                Month Total: ₹{grandMonthTotal.toLocaleString('en-IN')}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-clay bg-sandstone-100 text-[11px] font-bold uppercase text-forest-900/80">
                  <th className="sticky left-0 z-10 bg-sandstone-100 px-3 py-3">Sl</th>
                  <th className="sticky left-8 z-10 bg-sandstone-100 px-3 py-3 min-w-[200px]">Member &amp; Place</th>
                  <th className="px-3 py-3 min-w-[160px] bg-emerald-50/70 text-emerald-950">
                    On {collectionDate}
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
                      Loading 31-day statement...
                    </td>
                  </tr>
                ) : matrix.length === 0 ? (
                  <tr>
                    <td colSpan={daysInMonth + 4} className="p-8 text-center text-slate-500">
                      No Pigmy accounts match the selected filters.
                    </td>
                  </tr>
                ) : (
                  matrix.map((row) => {
                    const amtValue = customAmounts[row.pigmyAccountId] ?? row.expectedDailyAmount;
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
                            <span className="font-mono font-bold text-emerald-800">
                              ₹{(row.collectedOnDate || 0).toLocaleString('en-IN')}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setBackfillModal({
                                  pigmyAccountId: row.pigmyAccountId,
                                  memberName: row.name,
                                  accountNo: row.accountNo,
                                  date: collectionDate,
                                  amount: amtValue,
                                  mode: paymentMode
                                })
                              }
                              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                            >
                              + Add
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
                    Page Daily Total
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
      )}

      {/* Click-Cell / Add-Payment Backfill Modal */}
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
