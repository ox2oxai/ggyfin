'use client';

import React, { useEffect, useState } from 'react';
import {
  LoanGuarantorSchema,
  sanitizeLegalName,
  sanitizePhoneInput
} from '@nbfc/shared';
import { AlertTriangle, CheckCircle2, ShieldAlert, UserPlus, X } from 'lucide-react';

interface Props {
  isOpen: boolean;
  loanAccountId: string | null;
  accountNumber: string;
  borrowerName: string;
  onClose: () => void;
}

export default function LoanGuarantorModal({ isOpen, loanAccountId, accountNumber, borrowerName, onClose }: Props) {
  const [guarantors, setGuarantors] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [form, setForm] = useState({
    fullName: '',
    mobileNumber: '',
    relationship: 'Neighbor / Co-Member',
    addressLine: '',
    dpdpConsent: true
  });

  const loadGuarantors = async () => {
    if (!loanAccountId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/loans/guarantors?loanAccountId=${loanAccountId}`);
      const data = await res.json();
      if (data.success) setGuarantors(data.guarantors || []);
    } catch {
      setErrorMsg('Failed to load loan guarantors.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && loanAccountId) {
      setErrorMsg('');
      setSuccessMsg('');
      loadGuarantors();
    }
  }, [isOpen, loanAccountId]);

  if (!isOpen || !loanAccountId) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const payload = {
      loanAccountId,
      fullName: form.fullName.trim(),
      mobileNumber: form.mobileNumber.trim(),
      relationship: form.relationship.trim(),
      addressLine: form.addressLine.trim() || undefined,
      dpdpConsent: form.dpdpConsent as true
    };

    const check = LoanGuarantorSchema.safeParse(payload);
    if (!check.success) {
      setErrorMsg(`${check.error.issues[0]?.path?.join('.')}: ${check.error.issues[0]?.message}`);
      return;
    }

    if (submitting) return;
    setSubmitting(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch('/api/loans/guarantors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || 'Failed to attach guarantor.');
        return;
      }

      setSuccessMsg(data.message);
      setForm({ fullName: '', mobileNumber: '', relationship: 'Neighbor / Co-Member', addressLine: '', dpdpConsent: true });
      await loadGuarantors();
    } catch (err: any) {
      setErrorMsg(err?.name === 'AbortError' ? 'Request timed out on slow network.' : 'Network error attaching guarantor.');
    } finally {
      clearTimeout(timer);
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-clay bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-clay pb-3">
          <div>
            <h3 className="text-base font-extrabold text-forest-900">Loan Guarantors & Exposure Check</h3>
            <p className="text-xs text-slate-500">{borrowerName} — A/C {accountNumber}</p>
          </div>
          <button onClick={onClose}><X className="h-5 w-5" /></button>
        </div>

        {errorMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0" /><span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" /><span>{successMsg}</span>
          </div>
        )}

        <div className="space-y-2">
          <div className="text-xs font-bold text-forest-900">Attached Guarantors ({guarantors.length})</div>
          {loading ? (
            <div className="text-xs text-slate-500">Loading...</div>
          ) : guarantors.length === 0 ? (
            <div className="rounded-xl border border-dashed border-clay p-3 text-xs text-slate-500">No guarantors attached yet.</div>
          ) : (
            guarantors.map((g) => (
              <div key={g.id} className="flex items-center justify-between rounded-xl border border-clay bg-sandstone-50 p-3 text-xs">
                <div>
                  <div className="font-bold text-forest-900">{g.full_name}</div>
                  <div className="text-slate-600">{g.mobile_number} • {g.relationship}</div>
                </div>
                {g.activeGuaranteeCount > 1 ? (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2.5 py-1 text-[10px] font-bold text-amber-800">
                    <ShieldAlert className="h-3.5 w-3.5" /> {g.activeGuaranteeCount} Active Guarantees
                  </span>
                ) : (
                  <span className="rounded-lg bg-emerald-100 px-2.5 py-1 text-[10px] font-bold text-emerald-800">1 Active Guarantee</span>
                )}
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleAdd} className="space-y-3 border-t border-clay pt-4">
          <div className="text-xs font-bold text-forest-900 flex items-center gap-1.5">
            <UserPlus className="h-4 w-4 text-terracotta-600" />
            <span>Attach New Guarantor</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Guarantor Full Name*"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: sanitizeLegalName(e.target.value) })}
              className="rounded-xl border border-clay px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              placeholder="10-Digit Mobile*"
              value={form.mobileNumber}
              onChange={(e) => setForm({ ...form, mobileNumber: sanitizePhoneInput(e.target.value) })}
              className="rounded-xl border border-clay px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Relationship*"
              value={form.relationship}
              onChange={(e) => setForm({ ...form, relationship: e.target.value })}
              className="rounded-xl border border-clay px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Address (Optional)"
              value={form.addressLine}
              onChange={(e) => setForm({ ...form, addressLine: e.target.value })}
              className="rounded-xl border border-clay px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-clay px-4 py-2 text-xs font-bold">Close</button>
            <button type="submit" disabled={submitting} className="rounded-xl bg-terracotta-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50">
              {submitting ? 'Attaching...' : 'Attach Guarantor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
