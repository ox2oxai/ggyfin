'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, RefreshCw, Download, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { parseJsonSafe } from '../../../lib/safe-fetch';
import { useFormDraft } from '../../../lib/use-form-draft';

export default function ComplianceDashboardPage() {
  const [rules, setRules] = useState<any[]>([]);
  const [rateCaps, setRateCaps] = useState<any[]>([]);
  const [readiness, setReadiness] = useState<any[]>([]);
  const [cronAlerts, setCronAlerts] = useState<any[]>([]);
  const [branchLicenses, setBranchLicenses] = useState<any[]>([]);
  const [filingSnapshots, setFilingSnapshots] = useState<any[]>([]);
  const [staging, setStaging] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [staffRole, setStaffRole] = useState('');
  const [docAccountId, setDocAccountId] = useState('');
  const [docFormEId, setDocFormEId] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ title: string; sha256: string; html: string } | null>(null);
  const [auctionForm, setAuctionForm] = useState({
    formEId: '',
    auctionDate: new Date().toISOString().slice(0, 10),
    buyerName: '',
    buyerAddress: '',
    grossSaleProceedsInr: '',
    principalPlusInterestDueInr: '',
    auctionExpensesInr: '0'
  });
  const abortRef = useRef<AbortController | null>(null);
  const actionAbortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const actionLockRef = useRef(false);
  const [previewBusy, setPreviewBusy] = useState(false);

  const { clearDraft: clearAuctionDraft } = useFormDraft({
    formKey: 'compliance_form_g_auction',
    value: auctionForm,
    enabled: Boolean(auctionForm.formEId || auctionForm.buyerName || auctionForm.grossSaleProceedsInr),
    onRestore: (d: any) => {
      if (d && typeof d === 'object') setAuctionForm((prev) => ({ ...prev, ...d }));
    }
  });

  const canMutateCompliance = staffRole === 'SUPER_ADMIN_IT' || staffRole === 'SYSTEM_ADMIN';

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
      const [cText, sText] = await Promise.all([cRes.text(), sRes.text()]);
      if (ctrl.signal.aborted) return;
      const cData = cText ? JSON.parse(cText) : {};
      const sData = sText ? JSON.parse(sText) : {};
      if (!cRes.ok || !cData.success) {
        setErrorMsg(cData.message || `Failed to load compliance rules (HTTP ${cRes.status}).`);
      } else {
        setRules(cData.rules || []);
        setRateCaps(cData.rateCaps || []);
        setReadiness(cData.readinessSummary || []);
        setStaging(cData.stagingOutbox || []);
        if (typeof cData.viewerRole === 'string' && cData.viewerRole) {
          setStaffRole(cData.viewerRole);
        }
      }
      if (!sRes.ok || !sData.success) {
        setErrorMsg((prev) => prev || sData.message || `Failed to load statutory registers (HTTP ${sRes.status}).`);
      } else {
        setCronAlerts(sData.cron?.alerts || []);
        setBranchLicenses(sData.branchLicenses || []);
        setFilingSnapshots(sData.filingSnapshots || []);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Failed to load compliance dashboard.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem('nbfc_staff_session') || localStorage.getItem('nbfc_user');
      if (raw) setStaffRole(String(JSON.parse(raw)?.role || ''));
    } catch {}
    loadAll();
    return () => {
      abortRef.current?.abort();
      actionAbortRef.current?.abort();
      previewAbortRef.current?.abort();
    };
  }, []);

  const runAction = async (url: string, body: Record<string, unknown>, label: string) => {
    if (actionLockRef.current || busyAction) return;
    actionLockRef.current = true;
    actionAbortRef.current?.abort();
    const ctrl = new AbortController();
    actionAbortRef.current = ctrl;
    setBusyAction(label);
    setToast('');
    setErrorMsg('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      const raw = await res.text();
      let data: any = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        data = { success: false, message: `Server returned non-JSON response (HTTP ${res.status})` };
      }
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || `${label} failed (HTTP ${res.status}).`);
      } else {
        setToast(data.message || `${label} completed.`);
        await loadAll();
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg(`Network error during ${label}.`);
    } finally {
      actionLockRef.current = false;
      setBusyAction('');
    }
  };

  const handlePreviewDoc = async (kind: 'KFS' | 'FORM_F') => {
    if (previewBusy) return;
    const id = kind === 'KFS' ? docAccountId.trim() : docFormEId.trim();
    if (!id) {
      setErrorMsg(kind === 'KFS' ? 'Enter a Loan Account UUID to preview KFS.' : 'Enter a Form-E Pledge UUID to preview Form-F.');
      return;
    }
    previewAbortRef.current?.abort();
    const ctrl = new AbortController();
    previewAbortRef.current = ctrl;
    setPreviewBusy(true);
    setErrorMsg('');
    setToast('');
    try {
      const qs = kind === 'KFS' ? `action=RENDER_KFS&accountId=${encodeURIComponent(id)}` : `action=RENDER_FORM_F&formEId=${encodeURIComponent(id)}`;
      const res = await fetch(`/api/compliance/statutory?${qs}`, { cache: 'no-store', signal: ctrl.signal });
      const data = await parseJsonSafe(res);
      if (ctrl.signal.aborted) return;
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || `Failed to render ${kind}`);
      } else {
        setPreviewDoc({
          title: kind === 'KFS' ? 'Karnataka 2025 Bilingual KFS & Loan Card' : 'Karnataka Pawnbrokers Form-F Pawn Ticket',
          sha256: data.sha256 || '',
          html: data.html || ''
        });
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg(`Network error rendering ${kind}`);
    } finally {
      if (!ctrl.signal.aborted) setPreviewBusy(false);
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
          {canMutateCompliance && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runAction('/api/compliance', { action: 'RUN_NIGHTLY_NPA_SHADOW' }, 'Shadow 90-DPD NPA')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Run Shadow NPA
            </button>
          )}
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
        <div className="border-b border-clay bg-sandstone-50 px-5 py-3 text-sm font-bold text-forest-900 flex flex-wrap items-center justify-between gap-2">
          <span>Compliance Rule Registry (Live Three-Mode Feature Flags)</span>
          {!canMutateCompliance && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">Read-Only (Admin required to toggle modes)</span>
          )}
        </div>
        <div className="sm:hidden divide-y divide-clay/40">
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading rule registry...</div>
          ) : rules.map((r) => (
            <div key={r.rule_code} className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-forest-900 break-all">{r.rule_code}</span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700 shrink-0">{r.regime}</span>
              </div>
              <p className="text-slate-700">{r.description}</p>
              <div>
                {canMutateCompliance ? (
                  <select
                    disabled={Boolean(busyAction)}
                    value={r.execution_mode}
                    onChange={(e) => runAction('/api/compliance', { action: 'UPDATE_RULE_MODE', ruleCode: r.rule_code, executionMode: e.target.value }, `Switch ${r.rule_code}`)}
                    className="w-full rounded-lg border border-clay bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                  >
                    <option value="ENFORCE">ENFORCE</option>
                    <option value="SHADOW">SHADOW</option>
                    <option value="DISABLED">DISABLED</option>
                  </select>
                ) : (
                  <span className="inline-block rounded-lg border border-clay bg-sandstone-50 px-2.5 py-1 font-mono text-[11px] font-bold">{r.execution_mode}</span>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="hidden sm:block overflow-x-auto">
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
                    {canMutateCompliance ? (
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
                    ) : (
                      <span className="inline-block rounded-lg border border-clay bg-sandstone-50 px-2.5 py-1 font-mono text-xs font-bold">{r.execution_mode}</span>
                    )}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-forest-900">MockRegulatoryAdapter Staging Outbox</h3>
            {canMutateCompliance && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => runAction('/api/compliance', { action: 'STAGE_EXTERNAL_RETURNS', ruleCode: 'RBI_4CIC_FORTNIGHTLY_PUSH' }, 'Stage 4-CIC')}
                className="rounded-lg border border-clay bg-sandstone-50 px-2.5 py-1 text-[11px] font-bold hover:bg-sandstone-100 disabled:opacity-50"
              >
                Stage 4-CIC Test
              </button>
            )}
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

      {/* Bilingual KFS / Form-F Preview + Form-G Auction Entry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-3xl border border-clay bg-white p-5 space-y-3">
          <h3 className="text-sm font-bold text-forest-900">Bilingual (KN + EN) Document Generator</h3>
          <div className="space-y-2 text-xs">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Loan Account UUID for KFS"
                value={docAccountId}
                onChange={(e) => setDocAccountId(e.target.value)}
                className="flex-1 min-w-[180px] rounded-xl border border-clay px-3 py-2 font-mono text-xs"
              />
              <button type="button" disabled={previewBusy} onClick={() => handlePreviewDoc('KFS')} className="rounded-xl bg-forest-800 px-3 py-2 font-bold text-white disabled:opacity-50">
                {previewBusy ? 'Loading...' : 'Preview KFS'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Form-E Pledge UUID for Form-F"
                value={docFormEId}
                onChange={(e) => setDocFormEId(e.target.value)}
                className="flex-1 min-w-[180px] rounded-xl border border-clay px-3 py-2 font-mono text-xs"
              />
              <button type="button" disabled={previewBusy} onClick={() => handlePreviewDoc('FORM_F')} className="rounded-xl bg-terracotta-600 px-3 py-2 font-bold text-white disabled:opacity-50">
                {previewBusy ? 'Loading...' : 'Preview Form-F'}
              </button>
            </div>
          </div>
          {previewDoc && (
            <div className="rounded-2xl border border-clay bg-sandstone-50 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <strong className="text-forest-900">{previewDoc.title}</strong>
                <button type="button" onClick={() => setPreviewDoc(null)} className="underline text-slate-600">Close</button>
              </div>
              <div className="text-[10px] font-mono text-slate-600 break-all">SHA-256: {previewDoc.sha256}</div>
              <iframe title={previewDoc.title} srcDoc={previewDoc.html} className="w-full h-64 rounded-xl border border-clay bg-white" />
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runAction('/api/compliance/statutory', {
              action: 'RECORD_FORM_G_AUCTION',
              formEId: auctionForm.formEId.trim(),
              auctionDate: auctionForm.auctionDate,
              buyerName: auctionForm.buyerName.trim(),
              buyerAddress: auctionForm.buyerAddress.trim(),
              grossSaleProceedsInr: Number(auctionForm.grossSaleProceedsInr),
              principalPlusInterestDueInr: Number(auctionForm.principalPlusInterestDueInr),
              auctionExpensesInr: Number(auctionForm.auctionExpensesInr || 0)
            }, 'Record Form-G Auction');
          }}
          className="rounded-3xl border border-clay bg-white p-5 space-y-3 text-xs"
        >
          <h3 className="text-sm font-bold text-forest-900">Pawnbroker Form-G Auction Entry (1-Yr + 15d Guard)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input type="text" required placeholder="Form-E Pledge UUID*" value={auctionForm.formEId} onChange={(e) => setAuctionForm({ ...auctionForm, formEId: e.target.value })} className="rounded-xl border border-clay px-3 py-2 font-mono" />
            <input type="date" required value={auctionForm.auctionDate} onChange={(e) => setAuctionForm({ ...auctionForm, auctionDate: e.target.value })} className="rounded-xl border border-clay px-3 py-2" />
            <input type="text" required placeholder="Buyer Name*" value={auctionForm.buyerName} onChange={(e) => setAuctionForm({ ...auctionForm, buyerName: e.target.value })} className="rounded-xl border border-clay px-3 py-2" />
            <input type="text" required placeholder="Buyer Address*" value={auctionForm.buyerAddress} onChange={(e) => setAuctionForm({ ...auctionForm, buyerAddress: e.target.value })} className="rounded-xl border border-clay px-3 py-2" />
            <input type="number" required min="1" step="0.01" placeholder="Gross Sale Proceeds (₹)*" value={auctionForm.grossSaleProceedsInr} onChange={(e) => setAuctionForm({ ...auctionForm, grossSaleProceedsInr: e.target.value })} className="rounded-xl border border-clay px-3 py-2" />
            <input type="number" required min="0" step="0.01" placeholder="Principal + Interest Due (₹)*" value={auctionForm.principalPlusInterestDueInr} onChange={(e) => setAuctionForm({ ...auctionForm, principalPlusInterestDueInr: e.target.value })} className="rounded-xl border border-clay px-3 py-2" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={Boolean(busyAction)} className="rounded-xl bg-forest-800 px-4 py-2 font-bold text-white disabled:opacity-50">
              {busyAction === 'Record Form-G Auction' ? 'Recording...' : 'Record Form-G Auction'}
            </button>
            <button
              type="button"
              onClick={() => {
                setAuctionForm({
                  formEId: '',
                  auctionDate: new Date().toISOString().slice(0, 10),
                  buyerName: '',
                  buyerAddress: '',
                  grossSaleProceedsInr: '',
                  principalPlusInterestDueInr: '',
                  auctionExpensesInr: '0'
                });
                clearAuctionDraft();
              }}
              className="rounded-xl border border-clay px-3 py-2 font-bold text-slate-700 hover:bg-sandstone-50"
            >
              Clear Form
            </button>
          </div>
        </form>
      </div>

      {/* Rate Caps, Branch Licenses & Filing Snapshots */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
        <div className="rounded-3xl border border-clay bg-white p-5 space-y-2">
          <h3 className="text-sm font-bold text-forest-900">Dynamic Rate Ceilings ({rateCaps.length})</h3>
          {rateCaps.map((rc, i) => (
            <div key={rc.id || i} className="rounded-xl border border-clay/60 px-3 py-2 flex justify-between gap-2">
              <span className="font-bold">{rc.regime} • {rc.license_type}</span>
              <span className="font-mono font-bold text-forest-900">{rc.max_roi_percent}% p.a.</span>
            </div>
          ))}
        </div>
        <div className="rounded-3xl border border-clay bg-white p-5 space-y-2">
          <h3 className="text-sm font-bold text-forest-900">Branch Licenses ({branchLicenses.length})</h3>
          {branchLicenses.map((bl) => (
            <div key={bl.branch_code} className="rounded-xl border border-clay/60 px-3 py-2">
              <div className="font-bold text-forest-900">{bl.branch_code} — {bl.branch_name}</div>
              <div className="text-[11px] text-slate-600">ML: {bl.ml_license_no || '—'} • DC: {bl.ka_2025_dc_reg_no || '—'}</div>
            </div>
          ))}
        </div>
        <div className="rounded-3xl border border-clay bg-white p-5 space-y-2">
          <h3 className="text-sm font-bold text-forest-900">District Filing Snapshots ({filingSnapshots.length})</h3>
          {filingSnapshots.length === 0 ? (
            <p className="text-slate-500">No quarterly snapshots compiled yet.</p>
          ) : filingSnapshots.slice(0, 5).map((fs) => (
            <div key={fs.id} className="rounded-xl border border-clay/60 px-3 py-2 flex justify-between gap-2">
              <span className="font-bold">{fs.period_label} ({fs.branch_code})</span>
              <span className="font-mono text-[11px]">{fs.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
