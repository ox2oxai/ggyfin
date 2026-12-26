'use client';

import React, { useEffect, useRef, useState } from 'react';
import { parseJsonSafe } from '../../../lib/safe-fetch';
import {
  Lock,
  Search,
  Download,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Calendar,
  ShieldAlert,
  ChevronLeft
} from 'lucide-react';

interface ForensicAuditEvent {
  id: string;
  timestamp: string;
  category: 'INTENDED_ADMIN_UPDATE' | 'OPERATIONAL_BANKING_EVENT' | 'SECURITY_EVENT' | string;
  action: string;
  actorStaffNumber?: string;
  actorUsername?: string;
  actorRole?: string;
  userId?: string | null;
  entityType?: string;
  entityId?: string;
  target: string;
  details: string;
  ip: string;
  userAgent?: string | null;
  payloadBefore?: Record<string, unknown> | null;
  payloadAfter?: Record<string, unknown> | null;
}

interface PaginationMeta {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasMore: boolean;
}

interface CategoryCounts {
  all: number;
  intendedAdmin: number;
  operational: number;
  security: number;
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const str = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function AuditForensicPage() {
  const [events, setEvents] = useState<ForensicAuditEvent[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [counts, setCounts] = useState<CategoryCounts>({
    all: 0,
    intendedAdmin: 0,
    operational: 0,
    security: 0
  });

  const [category, setCategory] = useState<'ALL' | 'INTENDED_ADMIN_UPDATE' | 'OPERATIONAL_BANKING_EVENT' | 'SECURITY_EVENT'>('ALL');
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const initialMountRef = useRef(true);

  const loadAudits = async (targetPage = page) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      setIsLoading(true);
      setErrorMsg(null);

      const qs = new URLSearchParams({
        page: String(targetPage),
        pageSize: String(pageSize)
      });
      if (category !== 'ALL') qs.set('category', category);
      if (search.trim()) qs.set('search', search.trim());
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);

      const res = await fetch(`/api/audit?${qs.toString()}`, {
        cache: 'no-store',
        signal: ctrl.signal
      });
      const data = await parseJsonSafe(res);
      if (ctrl.signal.aborted) return;

      if (!res.ok || !data.success) {
        setErrorMsg(data?.message || `Failed to query immutable audit log (HTTP ${res.status})`);
        setEvents([]);
        return;
      }

      setEvents(Array.isArray(data.events) ? data.events : []);
      if (data.pagination) setPagination(data.pagination);
      if (data.counts) setCounts(data.counts);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setErrorMsg(err?.message || 'Network error reading immutable audit log.');
      }
    } finally {
      if (!ctrl.signal.aborted) setIsLoading(false);
    }
  };

  const loadAuditsRef = useRef(loadAudits);
  loadAuditsRef.current = loadAudits;

  useEffect(() => {
    if (startDate && endDate && startDate > endDate) return;
    if (initialMountRef.current) {
      initialMountRef.current = false;
      loadAudits(page);
      return;
    }
    const delay = search ? 250 : 0;
    const timer = setTimeout(() => {
      loadAudits(page);
    }, delay);
    return () => clearTimeout(timer);
  }, [page, pageSize, category, search, startDate, endDate]);

  useEffect(() => {
    const onUpdate = () => loadAuditsRef.current(1);
    window.addEventListener('nbfc_audit_updated', onUpdate);
    return () => {
      window.removeEventListener('nbfc_audit_updated', onUpdate);
      abortRef.current?.abort();
    };
  }, []);

  const handleExportCsv = () => {
    const headers = [
      'Timestamp (UTC)',
      'Event ID',
      'Category',
      'Action',
      'Actor Staff #',
      'Actor Username',
      'Actor Role',
      'Entity Type',
      'Entity ID',
      'Target',
      'IP Address',
      'Details',
      'Payload Before',
      'Payload After'
    ];

    const rows = events.map((e) => [
      e.timestamp,
      e.id,
      e.category,
      e.action,
      e.actorStaffNumber || '',
      e.actorUsername || '',
      e.actorRole || '',
      e.entityType || '',
      e.entityId || '',
      e.target,
      e.ip,
      e.details,
      e.payloadBefore ? JSON.stringify(e.payloadBefore) : '',
      e.payloadAfter ? JSON.stringify(e.payloadAfter) : ''
    ]);

    const csv = [headers, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GGY_Audit_Forensic_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const resetFilters = () => {
    setCategory('ALL');
    setSearch('');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-forest-800 bg-sandstone-200 px-2.5 py-1 rounded-full border border-clay mb-2">
            <Lock className="w-3.5 h-3.5 text-terracotta-600" />
            <span>DPDP Act 2023 • Tamper-Proof Forensic Trail</span>
          </div>
          <h1 className="font-bold text-xl text-forest-900">
            Institutional Governance &amp; Immutable Audit Trail
          </h1>
          <p className="text-xs text-forest-800/80 mt-0.5 max-w-3xl">
            Dedicated forensic ledger for investigating security incidents, admin configuration changes, and banking operational milestones with full before/after state inspection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => loadAudits(page)}
            disabled={isLoading}
            className="px-3.5 py-2 bg-white hover:bg-sandstone-100 text-forest-900 rounded-xl text-xs font-bold border border-clay flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            onClick={handleExportCsv}
            disabled={events.length === 0}
            className="px-4 py-2 bg-forest-800 hover:bg-forest-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-terracotta-400" />
            <span>Export Forensic CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-clay">
          <span className="text-[11px] font-bold text-forest-800 uppercase tracking-wider block">Total Audit Records</span>
          <div className="text-xl font-bold text-forest-900 mt-1">{counts.all.toLocaleString('en-IN')} Events</div>
          <p className="text-[11px] text-slate-500 mt-0.5">Complete immutable ledger</p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-clay">
          <span className="text-[11px] font-bold text-cyan-800 uppercase tracking-wider block">Intended IT Admin Updates</span>
          <div className="text-xl font-bold text-cyan-950 mt-1">{counts.intendedAdmin.toLocaleString('en-IN')} Actions</div>
          <p className="text-[11px] text-slate-500 mt-0.5">Gateway settings, staff &amp; roles</p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-clay">
          <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider block">Banking Operational Events</span>
          <div className="text-xl font-bold text-emerald-950 mt-1">{counts.operational.toLocaleString('en-IN')} Actions</div>
          <p className="text-[11px] text-slate-500 mt-0.5">Approvals, repayments &amp; closures</p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-clay">
          <span className="text-[11px] font-bold text-red-800 uppercase tracking-wider block flex items-center gap-1">
            <ShieldAlert className="w-3.5 h-3.5" />
            Security &amp; Auth Events
          </span>
          <div className="text-xl font-bold text-red-950 mt-1">{counts.security.toLocaleString('en-IN')} Actions</div>
          <p className="text-[11px] text-slate-500 mt-0.5">Failed logins, lockouts &amp; resets</p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white p-4 rounded-2xl border border-clay space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              onClick={() => { setCategory('ALL'); setPage(1); }}
              className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                category === 'ALL' ? 'bg-forest-900 text-white' : 'bg-sandstone-200 text-forest-800 hover:bg-sandstone-300'
              }`}
            >
              All Events ({counts.all})
            </button>
            <button
              onClick={() => { setCategory('INTENDED_ADMIN_UPDATE'); setPage(1); }}
              className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                category === 'INTENDED_ADMIN_UPDATE'
                  ? 'bg-cyan-700 text-white'
                  : 'bg-cyan-50 text-cyan-800 hover:bg-cyan-100 border border-cyan-200'
              }`}
            >
              Intended Admin Updates ({counts.intendedAdmin})
            </button>
            <button
              onClick={() => { setCategory('OPERATIONAL_BANKING_EVENT'); setPage(1); }}
              className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                category === 'OPERATIONAL_BANKING_EVENT'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200'
              }`}
            >
              Banking Operations ({counts.operational})
            </button>
            <button
              onClick={() => { setCategory('SECURITY_EVENT'); setPage(1); }}
              className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                category === 'SECURITY_EVENT'
                  ? 'bg-red-700 text-white'
                  : 'bg-red-50 text-red-800 hover:bg-red-100 border border-red-200'
              }`}
            >
              Security Events ({counts.security})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-forest-800/40 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search action, entity ID, target..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="w-full pl-9 pr-3 py-1.5 bg-sandstone-50 border border-clay rounded-xl text-xs text-forest-900 focus:ring-2 focus:ring-terracotta-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-clay/50 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-forest-800/60" />
            <label className="text-forest-800 font-semibold">From:</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => { setStartDate(e.target.value); setPage(1); }}
              className="px-2.5 py-1 bg-sandstone-50 border border-clay rounded-lg text-xs text-forest-900"
            />
            <label className="text-forest-800 font-semibold">To:</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => { setEndDate(e.target.value); setPage(1); }}
              className="px-2.5 py-1 bg-sandstone-50 border border-clay rounded-lg text-xs text-forest-900"
            />
            {startDate && endDate && startDate > endDate && (<span className="text-red-600 font-bold">From date cannot be after To date.</span>)}
            {(category !== 'ALL' || search || startDate || endDate) && (
              <button
                onClick={resetFilters}
                className="px-2.5 py-1 bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 rounded-lg font-bold cursor-pointer"
              >
                Clear Filters
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-forest-800/70">Rows:</span>
            <select
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
              className="px-2 py-1 bg-sandstone-50 border border-clay rounded-lg text-xs font-semibold text-forest-900"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>
      </div>

      {/* Explicit Error Banner */}
      {errorMsg && (
        <div className="bg-red-50 border border-red-300 text-red-900 p-4 rounded-2xl flex items-center gap-3 text-xs font-semibold">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Audit Stream */}
      <div className="bg-white rounded-2xl border border-clay overflow-hidden divide-y divide-clay/40 text-xs">
        {isLoading ? (
          <div className="p-8 text-center text-forest-900/70 font-medium">
            Loading immutable audit records...
          </div>
        ) : events.length === 0 ? (
          <div className="p-8 text-center text-forest-900/80 font-medium">
            No audit log entries match the active filters.
          </div>
        ) : (
          events.map((evt) => {
            const isExpanded = expandedId === evt.id;
            return (
              <div key={evt.id} className="hover:bg-sandstone-50/70 transition-colors">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : evt.id)}
                  className="w-full text-left p-4 flex flex-col md:flex-row justify-between items-start md:items-center gap-3 cursor-pointer"
                >
                  <div className="space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-forest-700 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-forest-700 shrink-0" />
                      )}

                      {evt.category === 'INTENDED_ADMIN_UPDATE' ? (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-900 border border-cyan-300">
                          Intended Admin Update
                        </span>
                      ) : evt.category === 'OPERATIONAL_BANKING_EVENT' ? (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300">
                          Banking Operational
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-900 border border-red-300">
                          Security Event
                        </span>
                      )}

                      <span className="font-mono text-[11px] font-bold bg-sandstone-100 text-forest-900 px-2 py-0.5 rounded-md border border-clay">
                        {evt.action}
                      </span>

                      {evt.actorStaffNumber && (
                        <span className="text-[11px] font-mono font-bold text-orange-950 bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                          Actor: {evt.actorStaffNumber} (@{evt.actorUsername || 'system'})
                        </span>
                      )}

                      <span className="font-bold text-forest-900">Target: {evt.target}</span>
                    </div>

                    <p className="text-forest-800/80 text-xs pl-5">{evt.details}</p>
                  </div>

                  <div className="text-right text-[11px] text-forest-900/80 font-mono shrink-0 pl-5 md:pl-0">
                    <p>{new Date(evt.timestamp).toLocaleString('en-IN')}</p>
                    <p className="text-[11px] text-forest-800/60">IP: {evt.ip}</p>
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-6 pb-4 pt-2 bg-sandstone-50/80 border-t border-clay/40 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                      <div>
                        <span className="text-forest-800/60 block font-semibold">Entity Type</span>
                        <span className="font-mono font-bold text-forest-900">{evt.entityType || 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-forest-800/60 block font-semibold">Entity ID</span>
                        <span className="font-mono font-bold text-forest-900 break-all">{evt.entityId || 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-forest-800/60 block font-semibold">Actor Role / UUID</span>
                        <span className="font-mono font-bold text-forest-900 break-all">
                          {evt.actorRole || 'SYSTEM'} {evt.userId ? `(${evt.userId})` : ''}
                        </span>
                      </div>
                      <div>
                        <span className="text-forest-800/60 block font-semibold">User-Agent</span>
                        <span className="font-mono text-forest-900 break-all">{evt.userAgent || 'N/A'}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <span className="text-[11px] font-bold text-forest-800 uppercase tracking-wider block mb-1">
                          Before State (payload_before)
                        </span>
                        <pre className="bg-stone-900 text-stone-100 p-3 rounded-xl font-mono text-[11px] overflow-x-auto max-h-48">
                          {evt.payloadBefore ? JSON.stringify(evt.payloadBefore, null, 2) : 'null'}
                        </pre>
                      </div>
                      <div>
                        <span className="text-[11px] font-bold text-forest-800 uppercase tracking-wider block mb-1">
                          After State (payload_after)
                        </span>
                        <pre className="bg-stone-900 text-stone-100 p-3 rounded-xl font-mono text-[11px] overflow-x-auto max-h-48">
                          {evt.payloadAfter ? JSON.stringify(evt.payloadAfter, null, 2) : 'null'}
                        </pre>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Footer */}
      {pagination && pagination.totalCount > 0 && (
        <div className="flex items-center justify-between bg-white px-4 py-3 rounded-2xl border border-clay text-xs">
          <span className="text-forest-800/80 font-medium">
            Showing page <strong>{pagination.page}</strong> of <strong>{pagination.totalPages}</strong> ({pagination.totalCount.toLocaleString('en-IN')} matching records)
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={pagination.page <= 1}
              className="px-3 py-1.5 rounded-xl border border-clay bg-sandstone-50 hover:bg-sandstone-200 font-bold text-forest-900 flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              disabled={pagination.page >= pagination.totalPages}
              className="px-3 py-1.5 rounded-xl border border-clay bg-sandstone-50 hover:bg-sandstone-200 font-bold text-forest-900 flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
