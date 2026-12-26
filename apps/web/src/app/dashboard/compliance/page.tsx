'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, RefreshCw, Download, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';

export default function ComplianceDashboardPage() {
  const [rules, setRules] = useState<any[]>([]);
  const [readiness, setReadiness] = useState<any[]>([]);
  const [cronAlerts, setCronAlerts] = useState<any[]>([]);
  const [staging, setStaging] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const actionLockRef = useRef(false);

  const loadAll = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setErrorMsg('');
    try {
      const [cRes, sRes] = await Promise.all([
        fetch('/api/compliance', { signal: ctrl.signal, cache: 'no-store' }),
        fetch('/api/compliance/statutory', { signal: ctrl.signal, cache: 'no-store' })
      ]);
      const [cData, sData] = await Promise.all([cRes.json(), sRes.json()]);
      if (ctrl.signal.aborted) return;
      if (cData.success) {
        setRules(cData.rules || []);
        setReadiness(cData.readinessSummary || []);
        setStaging(cData.stagingOutbox || []);
      }
      if (sData.success) {
        setCronAlerts(sData.cron?.alerts || []);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Failed to load compliance dashboard.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    return () => abortRef.current?.abort();
  }, []);

  const runAction = async (url: string, body: Record<string, unknown>, label: string) => {
    if (actionLockRef.current || busyAction) return;
    actionLockRef.current = true;
    setBusyAction(label);
    setErrorMsg('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || `${label} failed.`);
      } else {
        setToast(data.message || `${label} completed.`);
        await loadAll();
      }
    } catch {
      setErrorMsg(`Network error during ${label}.`);
    } finally {
      actionLockRef.current = false;
      setBusyAction('');
    }
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-800">
          <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4" />{toast}</span>
          <button type="button" onClick={() => setToast('')} className="underline">Dismiss</button>
        </div>
      )}
      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" />{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="underline">Dismiss</button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-3xl border border-clay bg-sandstone-50 p-6">
        <div>
          <h2 className="flex items-center gap-2 text-xl sm:text-2xl font-bold text-forest-900">
            <ShieldCheck className="h-6 w-6 text-terracotta-600" />
            <span>Dual-Regime Compliance &amp; Statutory Registers</span>
          </h2>
          <p className="mt-1 text-xs text-forest-800/80">
            Phase 1 (Karnataka Money Lenders &amp; Pawnbrokers) ENFORCE + Phase 2 (RBI NBFC-ICC) SHADOW / DISABLED readiness monitor.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => runAction('/api/compliance/statutory', { action: 'RUN_STATUTORY_CRON' }, 'Statutory Cron')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-forest-800 px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            <Clock className="h-3.5 w-3.5" /> Run Statutory Cron
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => runAction('/api/compliance', { action: 'RUN_NIGHTLY_NPA_SHADOW' }, 'Shadow 90-DPD NPA')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Run Shadow NPA
          </button>
        </div>
      </div>

      {/* Karnataka Statutory Register Exports */}
      <div className="rounded-3xl border border-clay bg-white p-5 space-y-3">
        <h3 className="text-sm font-bold text-forest-900">Karnataka Statutory Register Exports (Derived from GL &amp; Pawn Book)</h3>
        <div className="flex flex-wrap gap-2 text-xs">
          <a href="/api/compliance?export=ML_FORM_4_12" className="inline-flex items-center gap-1.5 rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900 hover:bg-sandstone-100"><Download className="h-3.5 w-3.5" /> ML Forms 4–12</a>
          <a href="/api/compliance/statutory?action=EXPORT_FORM_6_7" className="inline-flex items-center gap-1.5 rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900 hover:bg-sandstone-100"><Download className="h-3.5 w-3.5" /> ML Forms 6 &amp; 7 (Annual)</a>
          <a href="/api/compliance/statutory?action=EXPORT_FORM_10_12" className="inline-flex items-center gap-1.5 rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900 hover:bg-sandstone-100"><Download className="h-3.5 w-3.5" /> ML Forms 10–12 (GL Ledger)</a>
          <a href="/api/compliance?export=PAWN_FORM_E_F_G_H" className="inline-flex items-center gap-1.5 rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900 hover:bg-sandstone-100"><Download className="h-3.5 w-3.5" /> Pawnbroker Form E–H</a>
          <a href="/api/compliance?export=DISTRICT_QUARTERLY_STATEMENT" className="inline-flex items-center gap-1.5 rounded-xl border border-clay bg-sandstone-50 px-3 py-2 font-bold text-forest-900 hover:bg-sandstone-100"><Download className="h-3.5 w-3.5" /> District Authority 10th-Day Return</a>
        </div>
      </div>

      {/* Statutory Cron Alerts */}
      {cronAlerts.length > 0 && (
        <div className="rounded-3xl border border-amber-300 bg-amber-50 p-5 space-y-2">
          <h3 className="text-sm font-bold text-amber-950">Active Statutory Alerts ({cronAlerts.length})</h3>
          {cronAlerts.map((a, idx) => (
            <div key={idx} className="rounded-xl bg-white border border-amber-200 px-3 py-2 text-xs text-slate-800">
              <strong className="text-amber-900">[{a.severity}] {a.code}:</strong> {a.message}
            </div>
          ))}
        </div>
      )}

      {/* Rule Registry */}
      <div className="rounded-3xl border border-clay bg-white overflow-hidden">
        <div className="border-b border-clay bg-sandstone-50 px-5 py-3 text-sm font-bold text-forest-900">
          Compliance Rule Registry (Live Three-Mode Feature Flags)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-clay bg-slate-50 text-slate-700">
              <tr>
                <th className="px-4 py-2.5 font-bold">Rule Code</th>
                <th className="px-4 py-2.5 font-bold">Regime</th>
                <th className="px-4 py-2.5 font-bold">Description</th>
                <th className="px-4 py-2.5 font-bold">Mode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-clay/40">
              {loading ? (
                <tr><td colSpan={4} className="p-6 text-center text-slate-500">Loading rule registry...</td></tr>
              ) : rules.map((r) => (
                <tr key={r.rule_code}>
                  <td className="px-4 py-3 font-mono font-bold text-forest-900">{r.rule_code}</td>
                  <td className="px-4 py-3">{r.regime}</td>
                  <td className="px-4 py-3 text-slate-700">{r.description}</td>
                  <td className="px-4 py-3">
                    <select
                      disabled={Boolean(busyAction)}
                      value={r.execution_mode}
                      onChange={(e) => runAction('/api/compliance', { action: 'UPDATE_RULE_MODE', ruleCode: r.rule_code, executionMode: e.target.value }, `Switch ${r.rule_code}`)}
                      className="rounded-lg border border-clay bg-white px-2.5 py-1 font-mono text-xs font-bold"
                    >
                      <option value="ENFORCE">ENFORCE</option>
                      <option value="SHADOW">SHADOW</option>
                      <option value="DISABLED">DISABLED</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* NBFC-ICC Shadow Readiness + Staging Outbox */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-3xl border border-clay bg-white p-5 space-y-3">
          <h3 className="text-sm font-bold text-forest-900">Year-3 NBFC-ICC Shadow Readiness</h3>
          {readiness.length === 0 ? (
            <p className="text-xs text-slate-500">No shadow evaluations logged yet. Run Shadow NPA or approve a gold loan to populate readiness metrics.</p>
          ) : readiness.map((item) => (
            <div key={item.ruleCode} className="flex items-center justify-between rounded-xl border border-clay/60 px-3 py-2 text-xs">
              <span className="font-mono font-bold">{item.ruleCode}</span>
              <span>Pass: <strong>{item.passRatePct}%</strong> ({item.passed}/{item.total})</span>
            </div>
          ))}
        </div>

        <div className="rounded-3xl border border-clay bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-forest-900">MockRegulatoryAdapter Staging Outbox</h3>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runAction('/api/compliance', { action: 'STAGE_EXTERNAL_RETURNS', ruleCode: 'RBI_4CIC_FORTNIGHTLY_PUSH' }, 'Stage 4-CIC')}
              className="rounded-lg border border-clay bg-sandstone-50 px-2.5 py-1 text-[11px] font-bold hover:bg-sandstone-100"
            >
              Stage 4-CIC Test
            </button>
          </div>
          {staging.length === 0 ? (
            <p className="text-xs text-slate-500">No staged regulatory files yet.</p>
          ) : staging.slice(0, 5).map((s) => (
            <div key={s.id} className="rounded-xl border border-clay/60 px-3 py-2 text-xs">
              <div className="font-mono font-bold text-forest-900">{s.file_name}</div>
              <div className="text-[11px] text-slate-600">{s.adapter_name} • {s.record_count} record(s)</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
