'use client';

import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, BookOpen, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';

export default function DbSecurityAndGlPanel() {
  const [secData, setSecData] = useState<any>(null);
  const [glData, setGlData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [sRes, gRes] = await Promise.all([fetch('/api/audit/security'), fetch('/api/gl')]);
      const [sJson, gJson] = await Promise.all([sRes.json(), gRes.json()]);
      if (sJson.success) setSecData(sJson);
      if (gJson.success) setGlData(gJson);
    } catch {
      setMsg('Failed to load DB Security & GL metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSeedCoa = async () => {
    const res = await fetch('/api/gl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SEED_DEFAULT_COA' })
    });
    const data = await res.json();
    setMsg(data.message || 'Done');
    await loadAll();
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">{msg}</div>
      )}

      {/* DB Audit Hash-Chain & Bypass Monitor */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
              {secData?.chainIntact !== false && (secData?.bypassCount || 0) === 0 ? (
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
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Re-Verify Chain</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">SHA-256 Chain Status</div>
            <div className={`mt-1 flex items-center gap-1.5 text-sm font-black ${secData?.chainIntact !== false ? 'text-emerald-700' : 'text-rose-700'}`}>
              {secData?.chainIntact !== false ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              <span>{secData?.chainIntact !== false ? 'INTACT (VERIFIED)' : `BROKEN AT #${secData?.brokenAtId}`}</span>
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Direct SQL Bypass Alerts</div>
            <div className={`mt-1 text-lg font-black ${(secData?.bypassCount || 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {secData?.bypassCount ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Recent DB Trigger Events</div>
            <div className="mt-1 text-lg font-black text-slate-900">{secData?.totalEventsSampled ?? 0}</div>
          </div>
        </div>
      </div>

      {/* Double-Entry General Ledger & Trial Balance */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
              <BookOpen className="h-5 w-5 text-amber-600" />
              <span>Double-Entry General Ledger & Trial Balance</span>
            </h3>
            <p className="text-xs text-slate-500">
              Ensures Total Debits === Total Credits across Loan, FD, RD, Pigmy, and Cash/Bank accounts.
            </p>
          </div>
          <button
            onClick={handleSeedCoa}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
          >
            Seed Default NBFC Chart of Accounts
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Total Debits</div>
            <div className="mt-1 text-lg font-black text-slate-900">₹{(glData?.trialBalance?.totalDebits ?? 0).toLocaleString('en-IN')}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Total Credits</div>
            <div className="mt-1 text-lg font-black text-slate-900">₹{(glData?.trialBalance?.totalCredits ?? 0).toLocaleString('en-IN')}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-[11px] font-bold text-slate-500">Trial Balance Invariant</div>
            <div className={`mt-1 text-sm font-black ${glData?.trialBalance?.isBalanced !== false ? 'text-emerald-700' : 'text-rose-700'}`}>
              {glData?.trialBalance?.isBalanced !== false ? 'BALANCED (D = C)' : 'UNBALANCED'}
            </div>
          </div>
        </div>

        {glData?.glAccounts?.length > 0 && (
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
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
                    <td className="px-4 py-2"><span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold">{a.gl_category}</span></td>
                    <td className="px-4 py-2 text-right font-mono font-bold">₹{Number(a.current_balance || 0).toLocaleString('en-IN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
