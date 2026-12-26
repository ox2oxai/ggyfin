'use client';

import React, { useEffect, useState } from 'react';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import { useFormDraft } from '../../../lib/use-form-draft';
import { DraftBanner } from '../../../components/DraftBanner';
import { parseJsonSafe } from '../../../lib/safe-fetch';
import {
  ChequePurposeValues,
  ChequeTypeValues,
  IssueChequeSchema,
  sanitizeChequeNumber,
  sanitizeLegalName
} from '@nbfc/shared';
import {
  BookOpen,
  CheckCircle2,
  FileCheck,
  PlusCircle,
  Ban,
  AlertTriangle,
  X
} from 'lucide-react';

export default function ChequesPage() {
  const [cheques, setCheques] = useState<any[]>([]);
  const [chequeBooks, setChequeBooks] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [modalError, setModalError] = useState('');
  const [expandedChequeId, setExpandedChequeId] = useState<string | null>(null);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const acc = sp.get('account');
    if (acc) setChequeForm((prev) => ({ ...prev, accountRef: acc }));
  }, []);

  const [showIssueModal, setShowIssueModal] = useState(false);
  const [showBookModal, setShowBookModal] = useState(false);

  useEffect(() => {
    if (!showIssueModal && !showBookModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submitting) return;
      setShowIssueModal(false);
      setShowBookModal(false);
      setModalError('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIssueModal, showBookModal, submitting]);

  const [chequeForm, setChequeForm] = useState({
    chequeBookId: '',
    chequeNumber: '',
    accountRef: '',
    payeeName: '',
    issuedDate: new Date().toISOString().slice(0, 10),
    amount: 25000,
    purpose: 'LOAN_DISBURSEMENT' as (typeof ChequePurposeValues)[number],
    chequeType: 'ACCOUNT_PAYEE' as (typeof ChequeTypeValues)[number],
    notes: ''
  });

  const [bookForm, setBookForm] = useState({
    bankName: 'State Bank of India',
    bankAccountNumber: '',
    ifscCode: '',
    startLeafNo: '00001',
    endLeafNo: '00100'
  });

  const defaultChequeForm = { chequeBookId: '', chequeNumber: '', accountRef: '', payeeName: '', issuedDate: new Date().toISOString().slice(0, 10), amount: 25000, purpose: 'LOAN_DISBURSEMENT' as (typeof ChequePurposeValues)[number], chequeType: 'ACCOUNT_PAYEE' as (typeof ChequeTypeValues)[number], notes: '' };
  const defaultBookForm = { bankName: 'State Bank of India', bankAccountNumber: '', ifscCode: '', startLeafNo: '00001', endLeafNo: '00100' };
  const { hasRestoredDraft: hasChequeDraft, lastSavedAt: chequeSavedAt, clearDraft: clearChequeDraft } = useFormDraft({ formKey: 'cheques_issue', value: chequeForm, enabled: Boolean(chequeForm.chequeNumber || chequeForm.payeeName || chequeForm.accountRef), onRestore: (d: any) => setChequeForm((prev) => ({ ...prev, ...d })) });
  const { hasRestoredDraft: hasBookDraft, lastSavedAt: bookSavedAt, clearDraft: clearBookDraft } = useFormDraft({ formKey: 'cheques_book', value: bookForm, enabled: Boolean(bookForm.bankAccountNumber || bookForm.ifscCode), onRestore: (d: any) => setBookForm((prev) => ({ ...prev, ...d })) });

  // Auto-populate next available leaf when selecting a cheque book
  useEffect(() => {
    if (!chequeForm.chequeBookId || chequeForm.chequeNumber) return;
    const bk = chequeBooks.find((b) => b.id === chequeForm.chequeBookId);
    if (bk?.start_leaf_no) setChequeForm((prev) => ({ ...prev, chequeNumber: String(bk.start_leaf_no) }));
  }, [chequeForm.chequeBookId, chequeBooks]);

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

  const [chequePage, setChequePage] = useState(1);
  const [chequePagination, setChequePagination] = useState<PaginationMeta | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const fetchRegister = async (targetPage = chequePage) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const res = await fetch(`/api/cheques?status=${statusFilter}&page=${targetPage}&pageSize=15`, { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (res.ok && data.success) {
        setCheques(data.cheques || []);
        setChequeBooks(data.chequeBooks || []);
        setChequePagination(data.pagination || null);
      } else {
        setErrorMsg(data.message || 'Failed to load cheque register.');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Failed to load cheque register.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    fetchRegister(chequePage);
    return () => abortRef.current?.abort();
  }, [statusFilter, chequePage]);

  const handleIssueCheque = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    const payload = {
      chequeBookId: chequeForm.chequeBookId || undefined,
      chequeNumber: chequeForm.chequeNumber,
      payeeName: chequeForm.payeeName,
      issuedDate: chequeForm.issuedDate,
      amount: Number(chequeForm.amount),
      purpose: chequeForm.purpose,
      chequeType: chequeForm.chequeType,
      notes: chequeForm.notes || undefined
    };
    const check = IssueChequeSchema.safeParse(payload);
    if (!check.success) {
      setModalError(`${check.error.issues[0]?.path?.join('.')}: ${check.error.issues[0]?.message}`);
      return;
    }

    if (submitting) return;
    setSubmitting(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch('/api/cheques', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          action: 'ISSUE_CHEQUE',
          payload,
          accountRef: chequeForm.accountRef,
          makerId: getActiveStaffId()
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setModalError(data.message || 'Failed to issue cheque.');
        return;
      }
      setToast(data.message);
      clearChequeDraft();
      setShowIssueModal(false);
      await fetchRegister();
    } catch (err: any) {
      setModalError(err?.name === 'AbortError' ? 'Request timed out on slow network. Refresh before retrying.' : 'Network error issuing cheque.');
    } finally {
      clearTimeout(timer);
      setSubmitting(false);
    }
  };

  const handleCreateBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (submitting) return;
    setSubmitting(true);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch('/api/cheques', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({ action: 'CREATE_CHEQUE_BOOK', ...bookForm })
      });
      const data = await parseJsonSafe(res);
      if (!res.ok || !data.success) {
        setModalError(data.message || 'Failed to register cheque book.');
        return;
      }
      setToast(data.message);
      clearBookDraft();
      setShowBookModal(false);
      await fetchRegister();
    } catch {
      setModalError('Network error registering cheque book.');
    } finally {
      clearTimeout(timer);
      setSubmitting(false);
    }
  };

  const handleChequeAction = async (chequeId: string, action: 'AUTHORIZE_CHEQUE' | 'MARK_CLEARED' | 'STOP_PAYMENT') => {
    if (submitting) return;
    let reason: string | undefined;
    if (action === 'STOP_PAYMENT') {
      const r = window.prompt('Enter Stop Payment reason (required for audit):', 'Drawer request / Lost leaf');
      if (r === null) return;
      reason = r.trim() || 'Stopped by branch';
    } else if (!window.confirm(action === 'AUTHORIZE_CHEQUE' ? 'Authorize this cheque for release?' : 'Mark this cheque as CLEARED?')) {
      return;
    }
    setErrorMsg('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/cheques', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, chequeId, checkerId: getActiveStaffId(), reason })
      });
      const data = await parseJsonSafe(res);
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || 'Cheque action failed.');
        return;
      }
      setToast(data.message);
      await fetchRegister();
    } catch {
      setErrorMsg('Network error updating cheque status.');
    } finally {
      setSubmitting(false);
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
            <FileCheck className="h-6 w-6 text-terracotta-600" />
            <span>Cheque Issuance Register & Bank Reconciliation</span>
          </h2>
          <p className="mt-1 text-xs text-forest-800/80">
            Zero-padded CTS leaf tracking, RBI 90-day stale detection, Four-Eyes authorization, and Loan / Pigmy / FD payout linkage.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => { setModalError(''); setShowBookModal(true); }}
            className="inline-flex items-center gap-2 rounded-2xl border border-clay bg-white px-4 py-2.5 text-xs font-bold text-forest-900 hover:bg-sandstone-100"
          >
            <BookOpen className="h-4 w-4 text-amber-600" />
            <span>Add Cheque Book ({chequeBooks.length})</span>
          </button>
          <button
            onClick={() => setShowIssueModal(true)}
            className="inline-flex items-center gap-2 rounded-2xl bg-terracotta-500 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:bg-terracotta-600"
          >
            <PlusCircle className="h-4 w-4" />
            <span>Issue New Cheque</span>
          </button>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {['ALL', 'ISSUED', 'CLEARED', 'STOP_PAYMENT', 'CANCELLED'].map((st) => (
          <button
            key={st}
            onClick={() => {
              setStatusFilter(st);
              setChequePage(1);
            }}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
              statusFilter === st ? 'bg-forest-800 text-white' : 'border border-clay bg-white text-forest-800'
            }`}
          >
            {st}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-3xl border border-clay bg-white shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-clay bg-sandstone-50 text-forest-800">
            <tr>
              <th className="px-4 py-3 font-bold">Cheque No</th>
              <th className="px-4 py-3 font-bold">Payee Name</th>
              <th className="px-4 py-3 font-bold text-right">Amount</th>
              <th className="px-4 py-3 font-bold">Status</th>
              <th className="px-4 py-3 font-bold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-clay/50">
            {loading ? (
              <tr><td colSpan={5} className="p-6 text-center text-slate-500">Loading cheque register...</td></tr>
            ) : cheques.length === 0 ? (
              <tr><td colSpan={5} className="p-6 text-center text-slate-500">No cheques found for this filter.</td></tr>
            ) : (
              cheques.map((c) => {
                const isExpanded = expandedChequeId === c.id;
                return (
                <React.Fragment key={c.id}>
                <tr
                  onClick={() => setExpandedChequeId(isExpanded ? null : c.id)}
                  className="hover:bg-sandstone-50/60 cursor-pointer"
                >
                  <td className="px-4 py-3 font-mono font-bold text-forest-900 whitespace-nowrap">#{c.cheque_number}</td>
                  <td className="px-4 py-3 font-semibold">{c.payee_name}</td>
                  <td className="px-4 py-3 text-right font-mono font-bold whitespace-nowrap">₹{Number(c.amount).toLocaleString('en-IN')}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-800">
                      {c.status}{c.isStale ? ' (STALE)' : ''}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap justify-end items-center gap-1.5">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedChequeId(isExpanded ? null : c.id)}
                        className="px-2 py-1 text-[11px] font-bold text-terracotta-700 hover:underline cursor-pointer"
                      >
                        {isExpanded ? 'Hide ▲' : 'Details ▼'}
                      </button>
                      {c.status === 'ISSUED' && !c.authorized_by_user_id && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleChequeAction(c.id, 'AUTHORIZE_CHEQUE')}
                          className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                          Checker Auth
                        </button>
                      )}
                      {c.status === 'ISSUED' && (
                        <>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleChequeAction(c.id, 'MARK_CLEARED')}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            Mark Cleared
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleChequeAction(c.id, 'STOP_PAYMENT')}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 disabled:opacity-50"
                          >
                            <Ban className="h-3 w-3" /> Stop
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
                {isExpanded && (
                  <tr className="bg-sandstone-50/70">
                    <td colSpan={5} className="px-4 py-3 text-xs border-t border-clay/30">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <div className="text-[11px] font-bold text-slate-500">Purpose &amp; Linked A/C</div>
                          <div className="font-semibold text-forest-900">
                            {c.purpose}{c.accounts ? ` (A/C: ${c.accounts.legacy_account_number || c.accounts.account_number})` : ''}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold text-slate-500">Issued / Expiry Date</div>
                          <div className={c.isStale ? 'font-bold text-red-600' : 'text-forest-900'}>
                            {c.issued_date} → {c.expiry_date} {c.isStale ? '(STALE)' : ''}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold text-slate-500">Clearing Reference</div>
                          <div className="font-mono text-forest-900">{c.bank_clearing_ref || 'Pending clearing'}</div>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
        <PaginationControls
          pagination={chequePagination}
          onPageChange={(next) => setChequePage(next)}
          isLoading={loading}
          itemLabel="cheques"
        />
      </div>

      {/* Issue Cheque Modal */}
      {showIssueModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleIssueCheque} className="w-full max-w-lg max-h-[90vh] overflow-y-auto space-y-4 rounded-3xl border border-clay bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-forest-900">Issue New Cheque</h3>
              <button type="button" onClick={() => { setShowIssueModal(false); setModalError(''); }}><X className="h-5 w-5" /></button>
            </div>
            <DraftBanner hasRestoredDraft={hasChequeDraft} lastSavedAt={chequeSavedAt} onClear={() => { setChequeForm(defaultChequeForm); clearChequeDraft(); }} />
            {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
            {chequeBooks.length > 0 && (
              <div>
                <label className="block text-xs font-bold">Cheque Book (Optional)</label>
                <select
                  value={chequeForm.chequeBookId}
                  onChange={(e) => setChequeForm({ ...chequeForm, chequeBookId: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm"
                >
                  <option value="">-- Unlinked / Standalone Leaf --</option>
                  {chequeBooks.filter((b) => b.status === 'ACTIVE').map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bank_name} ({b.start_leaf_no} - {b.end_leaf_no})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold">Cheque No (5-6 digits)*</label>
                <input
                  type="text"
                  required
                  value={chequeForm.chequeNumber}
                  onChange={(e) => setChequeForm({ ...chequeForm, chequeNumber: sanitizeChequeNumber(e.target.value) })}
                  placeholder="00013"
                  className="mt-1 w-full rounded-xl border border-clay px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold">Issued Date*</label>
                <input
                  type="date"
                  required
                  value={chequeForm.issuedDate}
                  onChange={(e) => setChequeForm({ ...chequeForm, issuedDate: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold">Payee Name*</label>
              <input
                type="text"
                required
                value={chequeForm.payeeName}
                onChange={(e) => setChequeForm({ ...chequeForm, payeeName: sanitizeLegalName(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold">Amount (₹)*</label>
                <input
                  type="number"
                  required
                  value={chequeForm.amount}
                  onChange={(e) => setChequeForm({ ...chequeForm, amount: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold">Purpose*</label>
                <select
                  value={chequeForm.purpose}
                  onChange={(e) => setChequeForm({ ...chequeForm, purpose: e.target.value as any })}
                  className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm"
                >
                  {ChequePurposeValues.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold">Cheque Type*</label>
                <select
                  value={chequeForm.chequeType}
                  onChange={(e) => setChequeForm({ ...chequeForm, chequeType: e.target.value as any })}
                  className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm"
                >
                  {ChequeTypeValues.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold">Linked A/C No (Optional)</label>
                <input
                  type="text"
                  value={chequeForm.accountRef}
                  onChange={(e) => setChequeForm({ ...chequeForm, accountRef: e.target.value })}
                  placeholder="202100001 or 16-digit CBS"
                  className="mt-1 w-full rounded-xl border border-clay px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setShowIssueModal(false); setModalError(''); }} className="rounded-xl border border-clay px-4 py-2 text-xs font-bold">Cancel</button>
              <button type="submit" disabled={submitting} className="rounded-xl bg-terracotta-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50">
                {submitting ? 'Issuing...' : 'Issue Cheque'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cheque Book Modal */}
      {showBookModal && (
        <div role="dialog" aria-modal="true" aria-labelledby="cheque-book-modal-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleCreateBook} className="w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4 rounded-3xl border border-clay bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 id="cheque-book-modal-title" className="text-base font-bold text-forest-900">Register Bank Cheque Book</h3>
              <button type="button" onClick={() => { setShowBookModal(false); setModalError(''); }} aria-label="Close modal" className="p-2"><X className="h-5 w-5" /></button>
            </div>
<DraftBanner hasRestoredDraft={hasBookDraft} lastSavedAt={bookSavedAt} onClear={() => { setBookForm(defaultBookForm); clearBookDraft(); }} />
            {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
            <input type="text" required placeholder="Bank Name" value={bookForm.bankName} onChange={(e) => setBookForm({ ...bookForm, bankName: e.target.value })} className="w-full rounded-xl border border-clay px-3 py-2 text-sm" />
            <input type="text" required placeholder="Bank Account Number" value={bookForm.bankAccountNumber} onChange={(e) => setBookForm({ ...bookForm, bankAccountNumber: e.target.value })} className="w-full rounded-xl border border-clay px-3 py-2 text-sm" />
            <input type="text" required placeholder="IFSC Code (e.g. SBIN0001234)" value={bookForm.ifscCode} onChange={(e) => setBookForm({ ...bookForm, ifscCode: e.target.value.toUpperCase() })} className="w-full rounded-xl border border-clay px-3 py-2 text-sm uppercase" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input type="text" required placeholder="Start Leaf (00001)" value={bookForm.startLeafNo} onChange={(e) => setBookForm({ ...bookForm, startLeafNo: sanitizeChequeNumber(e.target.value) })} className="w-full rounded-xl border border-clay px-3 py-2 font-mono text-sm" />
              <input type="text" required placeholder="End Leaf (00100)" value={bookForm.endLeafNo} onChange={(e) => setBookForm({ ...bookForm, endLeafNo: sanitizeChequeNumber(e.target.value) })} className="w-full rounded-xl border border-clay px-3 py-2 font-mono text-sm" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setShowBookModal(false); setModalError(''); }} className="rounded-xl border border-clay px-4 py-2 text-xs font-bold">Cancel</button>
              <button type="submit" disabled={submitting} className="rounded-xl bg-forest-800 px-5 py-2 text-xs font-bold text-white disabled:opacity-50">{submitting ? 'Saving...' : 'Save Book'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
