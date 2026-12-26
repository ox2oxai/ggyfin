'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck, ShieldAlert, BookOpen, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../PaginationControls';

async function parseJsonSafe(res: Response): Promise<any> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { success: false, message: `Invalid server response (${res.status}).` };
  }
}

export default function DbSecurityAndGlPanel() {
  const [secData, setSecData] = useState<any>(null);
  const [glData, setGlData] = useState<any>(null);
  const [secPage, setSecPage] = useState(1);
  const [glPage, setGlPage] = useState(1);
  const [secPagination, setSecPagination] = useState<PaginationMeta | null>(null);
  const [glPagination, setGlPagination] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const loadAll = useCallback(async (targetSecPage = secPage, targetGlPage = glPage) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg('');
    try {
      const [sRes, gRes] = await Promise.all([
        fetch(`/api/audit/security?page=${targetSecPage}&pageSize=15`, { signal: controller.signal }),
        fetch(`/api/gl?page=${targetGlPage}&pageSize=15`, { signal: controller.signal })
      ]);
      const [sJson, gJson] = await Promise.all([parseJsonSafe(sRes), parseJsonSafe(gRes)]);
      if (controller.signal.aborted) return;

      if (!sRes.ok || !sJson.success) {
        setErrorMsg(sJson.message || 'Failed to verify DB audit security chain.');
      } else {
        setSecData(sJson);
        setSecPagination(sJson.pagination || null);
      }
      if (!gRes.ok || !gJson.success) {
        setErrorMsg((prev) => prev || gJson.message || 'Failed to load General Ledger.');
      } else {
        setGlData(gJson);
        setGlPagination(gJson.pagination || null);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setErrorMsg('Network error loading DB Security & GL metrics.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [secPage, glPage]);

  useEffect(() => {
    loadAll(secPage, glPage);
    return () => {
      abortRef.current?.abort();
    };
  }, [loadAll, secPage, glPage]);

  const handleSeedCoa = async () => {
    if (seeding) return;
    setSeeding(true);
    setErrorMsg('');
    setMsg('');
    try {
      const res = await fetch('/api/gl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SEED_DEFAULT_COA' })
      });
      const data = await parseJsonSafe(res);
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || 'Failed to seed Chart of Accounts.');
        return;
      }
      setMsg(data.message || 'Chart of Accounts seeded.');
      await loadAll(secPage, glPage);
    } catch {
      setErrorMsg('Network error seeding Chart of Accounts.');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{errorMsg}</div>
      )}
      {msg && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">{msg}</div>
      )}

      {/* DB Audit Hash-Chain & Bypass Monitor */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              {!secData ? (
                <ShieldCheck className="h-5 w-5 text-slate-400" />
              ) : secData.chainIntact && (secData.bypassCount || 0) === 0 ? (
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-rose-600" />
              )}
              <span>PostgreSQL Hash-Chained Audit & Bypass Monitor</span>
            </h3>
            <p className="text-xs text-slate-500">
              Verifies SHA-256 hash-chain continuity across DB triggers and flags any direct SQL mutation outside authenticated sessions.
            </p>
          </div>
          <button
            onClick={() => loadAll(secPage, glPage)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Re-Verify Chain</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">SHA-256 Chain Status</div>
            <div
              className={`mt-1 flex items-center gap-1.5 text-sm font-bold ${
                !secData ? 'text-slate-600' : secData.chainIntact ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {!secData ? (
                <span>{loading ? 'Checking...' : 'Unavailable'}</span>
              ) : secData.chainIntact ? (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>INTACT (VERIFIED)</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4" />
                  <span>{`BROKEN AT #${secData.brokenAtId}`}</span>
                </>
              )}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Direct SQL Bypass Alerts</div>
            <div className={`mt-1 text-lg font-bold ${(secData?.bypassCount || 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {secData ? (secData.bypassCount ?? 0) : '—'}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Recent DB Trigger Events</div>
            <div className="mt-1 text-lg font-bold text-slate-900">{secPagination?.totalCount ?? secData?.totalEventsSampled ?? 0}</div>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 overflow-hidden">
          {secData?.events?.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">ID</th>
                    <th className="px-4 py-2.5 font-bold">Table / Entity</th>
                    <th className="px-4 py-2.5 font-bold">Operation</th>
                    <th className="px-4 py-2.5 font-bold">Status</th>
                    <th className="px-4 py-2.5 font-bold">Row Hash</th>
                    <th className="px-4 py-2.5 font-bold text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {secData.events.map((ev: any) => (
                    <tr key={ev.id}>
                      <td className="px-4 py-2 font-mono font-bold">#{ev.id}</td>
                      <td className="px-4 py-2 font-semibold">{ev.table_name || ev.entity || '—'}</td>
                      <td className="px-4 py-2">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-bold">
                          {ev.operation || ev.action || '—'}
                        </span>
                      </td>
                      <td className="px-4 py-2">
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                            ev.is_bypass_suspected ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {ev.is_bypass_suspected ? 'BYPASS SUSPECTED' : 'VERIFIED'}
                        </span>
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-500">
                        {ev.row_hash ? `${String(ev.row_hash).slice(0, 12)}...` : '—'}
                      </td>
                      <td className="px-4 py-2 text-right text-slate-500">
                        {ev.created_at ? new Date(ev.created_at).toLocaleString('en-IN') : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <PaginationControls
            pagination={secPagination}
            onPageChange={(next) => setSecPage(next)}
            isLoading={loading}
            itemLabel="DB audit events"
          />
        </div>
      </div>

      {/* Double-Entry General Ledger & Trial Balance */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <BookOpen className="h-5 w-5 text-amber-600" />
              <span>Double-Entry General Ledger & Trial Balance</span>
            </h3>
            <p className="text-xs text-slate-500">
              Ensures Total Debits === Total Credits across Loan, FD, RD, Pigmy, and Cash/Bank accounts.
            </p>
          </div>
          <button
            disabled={seeding}
            onClick={handleSeedCoa}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {seeding ? 'Seeding...' : 'Seed Default NBFC Chart of Accounts'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Total Debits</div>
            <div className="mt-1 text-lg font-bold text-slate-900">₹{(glData?.trialBalance?.totalDebits ?? 0).toLocaleString('en-IN')}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Total Credits</div>
            <div className="mt-1 text-lg font-bold text-slate-900">₹{(glData?.trialBalance?.totalCredits ?? 0).toLocaleString('en-IN')}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Trial Balance Invariant</div>
            <div
              className={`mt-1 text-sm font-bold ${
                !glData?.trialBalance
                  ? 'text-slate-600'
                  : glData.trialBalance.isBalanced
                    ? 'text-emerald-700'
                    : 'text-rose-700'
              }`}
            >
              {!glData?.trialBalance
                ? loading
                  ? 'Checking...'
                  : 'Unavailable'
                : glData.trialBalance.isBalanced
                  ? 'BALANCED (D = C)'
                  : 'UNBALANCED'}
            </div>
          </div>
        </div>

        {glData?.glAccounts?.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">GL Code</th>
                    <th className="px-4 py-2.5 font-bold">Account Name</th>
                    <th className="px-4 py-2.5 font-bold">Category</th>
                    <th className="px-4 py-2.5 font-bold text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {glData.glAccounts.map((a: any) => (
                    <tr key={a.id}>
                      <td className="px-4 py-2 font-mono font-bold">{a.gl_code}</td>
                      <td className="px-4 py-2 font-semibold">{a.gl_name}</td>
                      <td className="px-4 py-2"><span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-bold">{a.gl_category}</span></td>
                      <td className="px-4 py-2 text-right font-mono font-bold">₹{Number(a.current_balance || 0).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls
              pagination={glPagination}
              onPageChange={(next) => setGlPage(next)}
              isLoading={loading}
              itemLabel="GL accounts"
            />
          </div>
        )}
      </div>
    </div>
  );
}
