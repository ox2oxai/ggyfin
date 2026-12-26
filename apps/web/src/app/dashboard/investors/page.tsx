'use client';

import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  PlusCircle,
  IndianRupee,
  CheckCircle2,
  X,
  Printer,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';
import { calculatePartnerPeriodReturn } from '@nbfc/shared';

interface InvestorTxn {
  id: string;
  txn_ref: string;
  txn_type: string;
  payment_mode: string;
  amount_inr: number;
  capital_balance_after_inr: number;
  period_label?: string;
  notes?: string;
  created_at: string;
}

interface InvestorAccount {
  id: string;
  investor_code: string;
  branch_code: string;
  partner_name: string;
  phone: string;
  email?: string;
  pan_masked?: string;
  bank_account_no: string;
  bank_ifsc: string;
  return_option: 'FIXED_INTEREST' | 'PROFIT_SHARE_DIVIDEND' | 'EQUITY_NOF';
  payout_frequency: 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'REINVEST';
  annual_rate_percent: number;
  profit_share_percent: number;
  invested_capital_inr: number;
  total_returns_paid_inr: number;
  total_reinvested_inr: number;
  certificate_hash: string;
  status: 'ACTIVE' | 'PAUSED' | 'REDEEMED';
  onboarded_at: string;
  last_payout_at?: string;
  investor_transactions?: InvestorTxn[];
}

export default function InvestorsPage() {
  const [investors, setInvestors] = useState<InvestorAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showOnboard, setShowOnboard] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Action modal state
  const [actionTarget, setActionTarget] = useState<{ inv: InvestorAccount; action: 'TOP_UP' | 'PAY_RETURN' | 'REDEEM' } | null>(null);
  const [actionAmt, setActionAmt] = useState('');
  const [actionUtr, setActionUtr] = useState('');
  const [actionPeriod, setActionPeriod] = useState('');
  const [actionMode, setActionMode] = useState<'NEFT_IMPS' | 'UPI' | 'CHEQUE' | 'INTERNAL_REINVEST'>('NEFT_IMPS');

  // Certificate modal
  const [certPartner, setCertPartner] = useState<InvestorAccount | null>(null);
  const [copiedCert, setCopiedCert] = useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const submitLockRef = React.useRef(false);

  // Onboarding form
  const [form, setForm] = useState({
    partnerName: '',
    phone: '',
    email: '',
    panMasked: '',
    bankAccountNo: '',
    bankIfsc: '',
    returnOption: 'FIXED_INTEREST' as 'FIXED_INTEREST' | 'PROFIT_SHARE_DIVIDEND' | 'EQUITY_NOF',
    payoutFrequency: 'QUARTERLY' as 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'REINVEST',
    annualRatePercent: '12',
    profitSharePercent: '0',
    initialCapitalInr: '500000',
    utrNumber: '',
    paymentMode: 'NEFT_IMPS' as 'NEFT_IMPS' | 'UPI' | 'CHEQUE'
  });

  const loadInvestors = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/investors', { signal: ctrl.signal, cache: 'no-store' });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || `Failed to load investor accounts (HTTP ${res.status}).`);
      } else {
        setInvestors(data.investors || []);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Network error loading passive partner accounts.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    loadInvestors();
    return () => abortRef.current?.abort();
  }, []);

  const totalCapital = investors.reduce((s, i) => s + Number(i.invested_capital_inr || 0), 0);
  const nofEquityCapital = investors
    .filter((i) => i.return_option === 'EQUITY_NOF')
    .reduce((s, i) => s + Number(i.invested_capital_inr || 0), 0);
  const totalReturnsPaid = investors.reduce((s, i) => s + Number(i.total_returns_paid_inr || 0), 0);
  const activeCount = investors.filter((i) => i.status === 'ACTIVE').length;

  const handleOnboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/investors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ONBOARD',
          ...form,
          annualRatePercent: Number(form.annualRatePercent || 0),
          profitSharePercent: Number(form.profitSharePercent || 0),
          initialCapitalInr: Number(form.initialCapitalInr || 0)
        })
      });
      const data = await res.json();
      if (!data.success) {
        setErrorMsg(data.message || 'Partner onboarding failed.');
      } else {
        setSuccessMsg(`Passive partner ${data.investor?.partner_name} onboarded (${data.investor?.investor_code}).`);
        setShowOnboard(false);
        setForm({
          partnerName: '',
          phone: '',
          email: '',
          panMasked: '',
          bankAccountNo: '',
          bankIfsc: '',
          returnOption: 'FIXED_INTEREST',
          payoutFrequency: 'QUARTERLY',
          annualRatePercent: '12',
          profitSharePercent: '0',
          initialCapitalInr: '500000',
          utrNumber: '',
          paymentMode: 'NEFT_IMPS'
        });
        await loadInvestors();
      }
    } catch {
      setErrorMsg('Network error onboarding partner.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const openActionModal = (inv: InvestorAccount, action: 'TOP_UP' | 'PAY_RETURN' | 'REDEEM') => {
    let defaultAmt = '';
    if (action === 'PAY_RETURN' && inv.return_option === 'FIXED_INTEREST') {
      defaultAmt = String(
        calculatePartnerPeriodReturn({
          investedCapitalInr: Number(inv.invested_capital_inr || 0),
          annualRatePercent: Number(inv.annual_rate_percent || 0),
          payoutFrequency: inv.payout_frequency
        })
      );
    } else if (action === 'REDEEM') {
      defaultAmt = String(inv.invested_capital_inr || 0);
    }
    setActionAmt(defaultAmt);
    setActionUtr('');
    setActionPeriod(
      action === 'PAY_RETURN'
        ? `${new Date().toISOString().slice(0, 7)} (${inv.payout_frequency})`
        : ''
    );
    setActionMode(
      action === 'PAY_RETURN' && inv.payout_frequency === 'REINVEST' ? 'INTERNAL_REINVEST' : 'NEFT_IMPS'
    );
    setActionTarget({ inv, action });
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget || submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/investors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          investorAccountId: actionTarget.inv.id,
          action: actionTarget.action,
          amountInr: Number(actionAmt || 0),
          utrNumber: actionUtr.trim() || undefined,
          paymentMode: actionMode,
          periodLabel: actionPeriod.trim() || undefined
        })
      });
      const data = await res.json();
      if (!data.success) {
        setErrorMsg(data.message || 'Investor transaction failed.');
      } else {
        setSuccessMsg(`${actionTarget.action.replace('_', ' ')} completed (Ref: ${data.txnRef}).`);
        setActionTarget(null);
        await loadInvestors();
      }
    } catch {
      setErrorMsg('Network error executing partner transaction.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-200 mb-2">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Manager &amp; Above Only • Passive Partner Capital Ledger</span>
          </span>
          <h1 className="text-2xl font-bold text-forest-900 tracking-tight">Partner &amp; Investor Capital</h1>
          <p className="text-xs text-forest-800/80 mt-0.5">
            Maintain passive partner investments, fixed interest / dividend / NOF equity options, and 1-click bank payouts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadInvestors}
            className="px-3.5 py-2.5 rounded-xl border border-clay bg-white hover:bg-sandstone-100 text-forest-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowOnboard(true)}
            className="px-4 py-2.5 rounded-xl bg-forest-800 hover:bg-forest-900 text-white text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <PlusCircle className="w-4 h-4 text-terracotta-400" />
            <span>Onboard Passive Partner</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl border border-red-200 bg-red-50 text-xs font-bold text-red-800">{errorMsg}</div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50 text-xs font-bold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-sandstone-50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold uppercase text-forest-900/70">Total Partner Capital</p>
          <p className="text-2xl font-bold text-forest-900 mt-1 font-mono">₹{totalCapital.toLocaleString('en-IN')}</p>
        </div>
        <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200">
          <p className="text-[11px] font-bold uppercase text-emerald-800">NOF-Eligible Equity</p>
          <p className="text-2xl font-bold text-emerald-800 mt-1 font-mono">₹{nofEquityCapital.toLocaleString('en-IN')}</p>
        </div>
        <div className="bg-amber-50/70 p-4 rounded-2xl border border-amber-200">
          <p className="text-[11px] font-bold uppercase text-amber-900">Returns Paid (Interest/Div)</p>
          <p className="text-2xl font-bold text-amber-900 mt-1 font-mono">₹{totalReturnsPaid.toLocaleString('en-IN')}</p>
        </div>
        <div className="bg-sandstone-50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold uppercase text-forest-900/70">Active Passive Partners</p>
          <p className="text-2xl font-bold text-forest-900 mt-1 font-mono">{activeCount}</p>
        </div>
      </div>

      {/* Partner Table */}
      <div className="bg-sandstone-50 rounded-3xl border border-clay shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-sandstone-200/70 border-b border-clay text-forest-900 font-bold">
              <tr>
                <th className="py-3.5 px-4">Partner ID</th>
                <th className="py-3.5 px-4">Partner</th>
                <th className="py-3.5 px-4">Return Option</th>
                <th className="py-3.5 px-4">Invested Capital</th>
                <th className="py-3.5 px-4">Returns Paid</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-clay/40 font-medium">
              {loading && investors.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-slate-500">Loading partner accounts...</td></tr>
              ) : investors.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    <Briefcase className="w-9 h-9 text-slate-300 mx-auto mb-2" />
                    <p className="font-bold text-sm text-slate-800">No Passive Partners Onboarded Yet</p>
                    <p className="text-xs text-slate-600 mt-1">Click &quot;Onboard Passive Partner&quot; to record partner capital with GL double-entry.</p>
                  </td>
                </tr>
              ) : (
                investors.map((inv) => {
                  const isExpanded = expandedId === inv.id;
                  return (
                    <React.Fragment key={inv.id}>
                      <tr onClick={() => setExpandedId(isExpanded ? null : inv.id)} className="hover:bg-sandstone-100/60 cursor-pointer">
                        <td className="py-3.5 px-4 font-mono font-bold text-forest-900 whitespace-nowrap">{inv.investor_code}</td>
                        <td className="py-3.5 px-4 font-bold text-forest-900 whitespace-nowrap">{inv.partner_name}</td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="font-semibold text-forest-900">
                            {inv.return_option === 'FIXED_INTEREST'
                              ? `Fixed ${inv.annual_rate_percent}% p.a. (${inv.payout_frequency})`
                              : inv.return_option === 'PROFIT_SHARE_DIVIDEND'
                              ? `Dividend (${inv.profit_share_percent}% share)`
                              : 'NOF Equity Capital'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono font-bold text-forest-900 whitespace-nowrap">
                          ₹{Number(inv.invested_capital_inr).toLocaleString('en-IN')}
                        </td>
                        <td className="py-3.5 px-4 font-mono font-bold text-emerald-700 whitespace-nowrap">
                          ₹{Number(inv.total_returns_paid_inr).toLocaleString('en-IN')}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${inv.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800' : 'bg-sandstone-200 text-forest-800'}`}>
                            {inv.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1.5">
                            <button type="button" onClick={() => setExpandedId(isExpanded ? null : inv.id)} className="px-2 py-1 text-[11px] font-bold text-terracotta-700 hover:underline cursor-pointer inline-flex items-center gap-0.5">
                              {isExpanded ? <><span>Hide</span><ChevronUp className="w-3 h-3" /></> : <><span>Details</span><ChevronDown className="w-3 h-3" /></>}
                            </button>
                            {inv.status === 'ACTIVE' && (
                              <>
                                <button type="button" onClick={() => openActionModal(inv, 'PAY_RETURN')} className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer">
                                  Pay Return
                                </button>
                                <button type="button" onClick={() => openActionModal(inv, 'TOP_UP')} className="px-2.5 py-1 rounded-lg bg-white border border-clay hover:bg-sandstone-100 text-forest-900 text-[11px] font-bold cursor-pointer">
                                  Top-Up
                                </button>
                                <button type="button" onClick={() => openActionModal(inv, 'REDEEM')} className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 text-[11px] font-bold cursor-pointer">
                                  Redeem
                                </button>
                              </>
                            )}
                            <button type="button" onClick={() => setCertPartner(inv)} className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-300 hover:bg-orange-100 text-orange-900 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1">
                              <Printer className="w-3 h-3" />
                              <span>Certificate</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-sandstone-100/70">
                          <td colSpan={7} className="px-5 py-4 space-y-3 border-t border-clay/40">
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-[11px]">
                              <div><span className="font-bold text-forest-900/70 block">Mobile &amp; Email</span><span className="font-mono">{inv.phone} {inv.email ? `• ${inv.email}` : ''}</span></div>
                              <div><span className="font-bold text-forest-900/70 block">Payout Bank A/C</span><span className="font-mono">{inv.bank_account_no} • {inv.bank_ifsc}</span></div>
                              <div><span className="font-bold text-forest-900/70 block">Reinvested Returns</span><span className="font-mono">₹{Number(inv.total_reinvested_inr).toLocaleString('en-IN')}</span></div>
                              <div><span className="font-bold text-forest-900/70 block">Digital Cert Hash</span><span className="font-mono">{inv.certificate_hash.slice(0, 16)}...</span></div>
                            </div>
                            {Array.isArray(inv.investor_transactions) && inv.investor_transactions.length > 0 && (
                              <div className="rounded-xl border border-clay bg-white overflow-x-auto">
                                <table className="w-full text-[11px] text-left">
                                  <thead className="bg-sandstone-100 text-forest-900 font-bold border-b border-clay/50">
                                    <tr>
                                      <th className="py-2 px-3">Ref / UTR</th>
                                      <th className="py-2 px-3">Type</th>
                                      <th className="py-2 px-3">Mode</th>
                                      <th className="py-2 px-3 text-right">Amount</th>
                                      <th className="py-2 px-3 text-right">Capital After</th>
                                      <th className="py-2 px-3">Date</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-clay/30 font-mono">
                                    {inv.investor_transactions.slice(0, 8).map((tx) => (
                                      <tr key={tx.id}>
                                        <td className="py-2 px-3 font-bold">{tx.txn_ref}</td>
                                        <td className="py-2 px-3">{tx.txn_type}</td>
                                        <td className="py-2 px-3">{tx.payment_mode}</td>
                                        <td className="py-2 px-3 text-right font-bold">₹{Number(tx.amount_inr).toLocaleString('en-IN')}</td>
                                        <td className="py-2 px-3 text-right">₹{Number(tx.capital_balance_after_inr).toLocaleString('en-IN')}</td>
                                        <td className="py-2 px-3">{new Date(tx.created_at).toLocaleDateString('en-IN')}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Onboard Passive Partner Modal */}
      {showOnboard && (
        <div className="fixed inset-0 bg-forest-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl border border-clay max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-clay/50 pb-3">
              <h3 className="font-bold text-base text-forest-900">Onboard Passive Partner</h3>
              <button type="button" onClick={() => setShowOnboard(false)} className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleOnboard} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Partner Full Name *</label>
                  <input required value={form.partnerName} onChange={(e) => setForm({ ...form, partnerName: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Mobile (10 digits) *</label>
                  <input required maxLength={10} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Payout Bank A/C *</label>
                  <input required maxLength={18} value={form.bankAccountNo} onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value.replace(/\D/g, '').slice(0, 18) })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Bank IFSC *</label>
                  <input required maxLength={11} value={form.bankIfsc} onChange={(e) => setForm({ ...form, bankIfsc: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) })} className="w-full p-2 rounded-xl border border-clay font-mono uppercase" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Return Option *</label>
                  <select value={form.returnOption} onChange={(e) => setForm({ ...form, returnOption: e.target.value as any })} className="w-full p-2 rounded-xl border border-clay bg-white font-semibold">
                    <option value="FIXED_INTEREST">Fixed Interest (% p.a.)</option>
                    <option value="PROFIT_SHARE_DIVIDEND">Dividend / Profit Share</option>
                    <option value="EQUITY_NOF">NOF Equity Capital</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Payout Frequency *</label>
                  <select value={form.payoutFrequency} onChange={(e) => setForm({ ...form, payoutFrequency: e.target.value as any })} className="w-full p-2 rounded-xl border border-clay bg-white font-semibold">
                    <option value="MONTHLY">Monthly Payout</option>
                    <option value="QUARTERLY">Quarterly Payout</option>
                    <option value="ANNUAL">Annual Payout</option>
                    <option value="REINVEST">Compound / Reinvest</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Capital (₹) *</label>
                  <input required type="number" min={10000} value={form.initialCapitalInr} onChange={(e) => setForm({ ...form, initialCapitalInr: e.target.value })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Interest % p.a.</label>
                  <input type="number" step="0.25" min={0} max={36} value={form.annualRatePercent} onChange={(e) => setForm({ ...form, annualRatePercent: e.target.value })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Profit Share %</label>
                  <input type="number" step="0.25" min={0} max={100} value={form.profitSharePercent} onChange={(e) => setForm({ ...form, profitSharePercent: e.target.value })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
              </div>
              <div>
                <label className="font-bold text-forest-900 block mb-1">Bank Inflow UTR / Reference *</label>
                <input required value={form.utrNumber} onChange={(e) => setForm({ ...form, utrNumber: e.target.value })} placeholder="e.g. UTR20261227001" className="w-full p-2 rounded-xl border border-clay font-mono" />
              </div>
              <button type="submit" disabled={submitting} className="w-full py-2.5 rounded-xl bg-forest-800 hover:bg-forest-900 text-white font-bold cursor-pointer disabled:opacity-50">
                {submitting ? 'Recording Capital & GL...' : 'Onboard Partner & Post GL'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Top-Up / Pay Return / Redeem Modal */}
      {actionTarget && (
        <div className="fixed inset-0 bg-forest-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl border border-clay max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-clay/50 pb-3">
              <h3 className="font-bold text-base text-forest-900">
                {actionTarget.action === 'PAY_RETURN' ? 'Pay Interest / Dividend' : actionTarget.action === 'TOP_UP' ? 'Add Capital Top-Up' : 'Redeem Partner Capital'}
              </h3>
              <button type="button" onClick={() => setActionTarget(null)} className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">
              Partner: <strong>{actionTarget.inv.partner_name}</strong> ({actionTarget.inv.investor_code}) • Capital: <strong>₹{Number(actionTarget.inv.invested_capital_inr).toLocaleString('en-IN')}</strong>
            </p>
            <form onSubmit={handleActionSubmit} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-forest-900 block mb-1">Amount (₹) *</label>
                <div className="relative">
                  <IndianRupee className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input required type="number" step="0.01" min={1} value={actionAmt} onChange={(e) => setActionAmt(e.target.value)} className="w-full pl-8 p-2 rounded-xl border border-clay font-mono font-bold" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Mode</label>
                  <select value={actionMode} onChange={(e) => setActionMode(e.target.value as any)} className="w-full p-2 rounded-xl border border-clay bg-white font-semibold">
                    <option value="NEFT_IMPS">NEFT / IMPS</option>
                    <option value="UPI">UPI</option>
                    <option value="CHEQUE">Cheque</option>
                    {actionTarget.action === 'PAY_RETURN' && <option value="INTERNAL_REINVEST">Compound / Reinvest</option>}
                  </select>
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Bank UTR / Ref</label>
                  <input value={actionUtr} onChange={(e) => setActionUtr(e.target.value)} placeholder="Auto if blank" className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
              </div>
              <div>
                <label className="font-bold text-forest-900 block mb-1">Period / Remarks</label>
                <input value={actionPeriod} onChange={(e) => setActionPeriod(e.target.value)} className="w-full p-2 rounded-xl border border-clay" />
              </div>
              <button type="submit" disabled={submitting} className="w-full py-2.5 rounded-xl bg-forest-800 hover:bg-forest-900 text-white font-bold cursor-pointer disabled:opacity-50">
                {submitting ? 'Posting to GL...' : 'Confirm & Post GL Batch'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Digital Partner Certificate Modal */}
      {certPartner && (
        <div className="fixed inset-0 bg-forest-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl border-2 border-forest-800 max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-clay pb-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-terracotta-600">GGY Finance • Digital Partner Certificate</p>
                <h3 className="font-bold text-base text-forest-900">{certPartner.partner_name}</h3>
              </div>
              <button type="button" onClick={() => setCertPartner(null)} className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-2 bg-sandstone-50 p-4 rounded-2xl border border-clay">
              <div className="flex justify-between"><span>Partner Code:</span><strong className="font-mono">{certPartner.investor_code}</strong></div>
              <div className="flex justify-between"><span>Instrument:</span><strong>{certPartner.return_option}</strong></div>
              <div className="flex justify-between"><span>Payout Option:</span><strong>{certPartner.payout_frequency}</strong></div>
              <div className="flex justify-between"><span>Current Capital:</span><strong className="font-mono">₹{Number(certPartner.invested_capital_inr).toLocaleString('en-IN')}</strong></div>
              <div className="flex justify-between"><span>Total Returns Paid:</span><strong className="font-mono text-emerald-700">₹{Number(certPartner.total_returns_paid_inr).toLocaleString('en-IN')}</strong></div>
              <div className="flex justify-between"><span>Bank Mandate:</span><strong className="font-mono">{certPartner.bank_account_no} ({certPartner.bank_ifsc})</strong></div>
            </div>
            <div className="text-[10px] font-mono text-slate-500 break-all">
              SHA-256 Verification: {certPartner.certificate_hash}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const summary = `GGY Finance Partner Certificate | ${certPartner.partner_name} (${certPartner.investor_code}) | Option: ${certPartner.return_option} (${certPartner.payout_frequency}) | Capital: ₹${Number(certPartner.invested_capital_inr).toLocaleString('en-IN')} | Returns Paid: ₹${Number(certPartner.total_returns_paid_inr).toLocaleString('en-IN')} | Hash: ${certPartner.certificate_hash.slice(0, 16)}`;
                  if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(summary);
                    setCopiedCert(true);
                    setTimeout(() => setCopiedCert(false), 2000);
                  }
                }}
                className="w-full py-2.5 rounded-xl border border-clay bg-white hover:bg-sandstone-100 text-forest-900 font-bold cursor-pointer"
              >
                {copiedCert ? 'Copied!' : 'Copy Summary'}
              </button>
              <button type="button" onClick={() => window.print()} className="w-full py-2.5 rounded-xl bg-forest-800 hover:bg-forest-900 text-white font-bold flex items-center justify-center gap-2 cursor-pointer">
                <Printer className="w-4 h-4" />
                <span>Print</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
