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
  ShieldCheck,
  Edit3
} from 'lucide-react';
import {
  calculatePartnerPeriodReturn,
  calculatePartnerReturnWithTds,
  PanRegex
} from '@nbfc/shared';

interface InvestorTxn {
  id: string;
  txn_ref: string;
  txn_type: string;
  payment_mode: string;
  amount_inr: number;
  gross_amount_inr?: number;
  tds_deducted_inr?: number;
  net_payout_inr?: number;
  capital_balance_after_inr: number;
  period_label?: string;
  created_at: string;
}

interface InvestorAccount {
  id: string;
  investor_code: string;
  branch_code: string;
  partner_name: string;
  dob?: string;
  phone: string;
  email?: string;
  address_line?: string;
  pincode?: string;
  state?: string;
  pan_number?: string;
  pan_masked?: string;
  masked_aadhaar?: string;
  nominee_name?: string;
  nominee_relation?: string;
  dpdp_consent_granted?: boolean;
  bank_account_no: string;
  bank_ifsc: string;
  return_option: 'FIXED_INTEREST' | 'PROFIT_SHARE_DIVIDEND' | 'EQUITY_NOF';
  payout_frequency: 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'REINVEST';
  annual_rate_percent: number;
  profit_share_percent: number;
  invested_capital_inr: number;
  total_returns_paid_inr: number;
  total_reinvested_inr: number;
  tds_deducted_ytd_inr?: number;
  certificate_hash: string;
  status: 'ACTIVE' | 'PAUSED' | 'REDEEMED';
  onboarded_at: string;
  investor_transactions?: InvestorTxn[];
}

export default function InvestorsPage() {
  const [investors, setInvestors] = useState<InvestorAccount[]>([]);
  const [viewerRole, setViewerRole] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showOnboard, setShowOnboard] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [actionTarget, setActionTarget] = useState<{ inv: InvestorAccount; action: 'TOP_UP' | 'PAY_RETURN' | 'REDEEM' } | null>(null);
  const [actionAmt, setActionAmt] = useState('');
  const [actionUtr, setActionUtr] = useState('');
  const [actionPeriod, setActionPeriod] = useState('');
  const [actionMode, setActionMode] = useState<'NEFT_IMPS' | 'UPI' | 'CHEQUE' | 'INTERNAL_REINVEST'>('NEFT_IMPS');

  const [editTarget, setEditTarget] = useState<InvestorAccount | null>(null);
  const [editForm, setEditForm] = useState({
    phone: '',
    email: '',
    addressLine: '',
    pincode: '',
    state: 'Karnataka',
    panNumber: '',
    bankAccountNo: '',
    bankIfsc: '',
    nomineeName: '',
    nomineeRelation: '',
    editReason: ''
  });

  const [certPartner, setCertPartner] = useState<InvestorAccount | null>(null);
  const [copiedCert, setCopiedCert] = useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const submitLockRef = React.useRef(false);

  const [form, setForm] = useState({
    partnerName: '',
    dob: '',
    phone: '',
    email: '',
    addressLine: '',
    pincode: '',
    state: 'Karnataka',
    panNumber: '',
    maskedAadhaar: '',
    nomineeName: '',
    nomineeRelation: '',
    dpdpConsentGranted: false,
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
        if (typeof data.viewerRole === 'string') setViewerRole(data.viewerRole);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setErrorMsg('Network error loading passive partner accounts.');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem('nbfc_staff_session');
      if (raw) setViewerRole(String(JSON.parse(raw)?.role || ''));
    } catch {}
    loadInvestors();
    return () => abortRef.current?.abort();
  }, []);

  const isSuperAdmin = viewerRole === 'SYSTEM_ADMIN';
  const totalCapital = investors.reduce((s, i) => s + Number(i.invested_capital_inr || 0), 0);
  const nofEquityCapital = investors
    .filter((i) => i.return_option === 'EQUITY_NOF')
    .reduce((s, i) => s + Number(i.invested_capital_inr || 0), 0);
  const totalReturnsPaid = investors.reduce((s, i) => s + Number(i.total_returns_paid_inr || 0), 0);
  const totalTdsYtd = investors.reduce((s, i) => s + Number(i.tds_deducted_ytd_inr || 0), 0);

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
        setSuccessMsg(`Passive partner ${data.investor?.partner_name} onboarded (${data.investor?.investor_code}) with full KYC.`);
        setShowOnboard(false);
        setForm({
          partnerName: '',
          dob: '',
          phone: '',
          email: '',
          addressLine: '',
          pincode: '',
          state: 'Karnataka',
          panNumber: '',
          maskedAadhaar: '',
          nomineeName: '',
          nomineeRelation: '',
          dpdpConsentGranted: false,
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
    setErrorMsg('');
    setSuccessMsg('');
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
    setActionPeriod(action === 'PAY_RETURN' ? `${new Date().toISOString().slice(0, 7)} (${inv.payout_frequency})` : '');
    setActionMode(action === 'PAY_RETURN' && inv.payout_frequency === 'REINVEST' ? 'INTERNAL_REINVEST' : 'NEFT_IMPS');
    setActionTarget({ inv, action });
  };

  const openEditKycModal = (inv: InvestorAccount) => {
    setErrorMsg('');
    setSuccessMsg('');
    setEditForm({
      phone: inv.phone || '',
      email: inv.email || '',
      addressLine: inv.address_line || '',
      pincode: inv.pincode || '',
      state: inv.state || 'Karnataka',
      panNumber: inv.pan_number || '',
      bankAccountNo: inv.bank_account_no || '',
      bankIfsc: inv.bank_ifsc || '',
      nomineeName: inv.nominee_name || '',
      nomineeRelation: inv.nominee_relation || '',
      editReason: ''
    });
    setEditTarget(inv);
  };

  const handleEditKycSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/investors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'EDIT_PARTNER_KYC',
          investorAccountId: editTarget.id,
          ...editForm
        })
      });
      const data = await res.json();
      if (!data.success) {
        setErrorMsg(data.message || 'KYC / Bank edit failed.');
      } else {
        setSuccessMsg(`Updated KYC / Bank profile for ${editTarget.investor_code} (audited).`);
        setEditTarget(null);
        await loadInvestors();
      }
    } catch {
      setErrorMsg('Network error updating partner profile.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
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
        const tdsNote = data.tdsDeductedInr > 0 ? ` | TDS ₹${data.tdsDeductedInr}, Net ₹${data.netPayoutInr}` : '';
        setSuccessMsg(`${actionTarget.action.replace('_', ' ')} completed (Ref: ${data.txnRef}${tdsNote}).`);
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

  const payPreview =
    actionTarget?.action === 'PAY_RETURN' && Number(actionAmt) > 0
      ? calculatePartnerReturnWithTds({
          returnOption: actionTarget.inv.return_option,
          grossAmountInr: Number(actionAmt),
          hasValidPan: PanRegex.test(String(actionTarget.inv.pan_number || '').toUpperCase()),
          annualizedReturnInr:
            actionTarget.inv.return_option === 'FIXED_INTEREST'
              ? Math.max(
                  Number(actionAmt),
                  (Number(actionTarget.inv.invested_capital_inr || 0) * Number(actionTarget.inv.annual_rate_percent || 0)) / 100
                )
              : Number(actionAmt)
        })
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-200 mb-2">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Manager &amp; Above Only • Full PMLA KYC &amp; Sec 194A/194 TDS</span>
          </span>
          <h1 className="text-2xl font-bold text-forest-900 tracking-tight">Partner &amp; Investor Capital</h1>
          <p className="text-xs text-forest-800/80 mt-0.5">
            Maintain KYC-verified passive partner capital, auto-calculate period interest/dividends &amp; TDS, and post GL batches.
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
            onClick={() => { setErrorMsg(''); setSuccessMsg(''); setShowOnboard(true); }}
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
          <p className="text-[11px] font-bold uppercase text-amber-900">Net Returns Paid</p>
          <p className="text-2xl font-bold text-amber-900 mt-1 font-mono">₹{totalReturnsPaid.toLocaleString('en-IN')}</p>
        </div>
        <div className="bg-sandstone-50 p-4 rounded-2xl border border-clay">
          <p className="text-[11px] font-bold uppercase text-forest-900/70">TDS Deducted YTD</p>
          <p className="text-2xl font-bold text-forest-900 mt-1 font-mono">₹{totalTdsYtd.toLocaleString('en-IN')}</p>
        </div>
      </div>

      {/* Partner Table */}
      <div className="bg-sandstone-50 rounded-3xl border border-clay shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-sandstone-200/70 border-b border-clay text-forest-900 font-bold">
              <tr>
                <th className="py-3.5 px-4">Partner ID</th>
                <th className="py-3.5 px-4">Partner &amp; PAN</th>
                <th className="py-3.5 px-4">Option &amp; Est. Period Return</th>
                <th className="py-3.5 px-4">Invested Capital</th>
                <th className="py-3.5 px-4">Net Paid</th>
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
                    <p className="text-xs text-slate-600 mt-1">Click &quot;Onboard Passive Partner&quot; to complete KYC onboarding &amp; post capital to GL.</p>
                  </td>
                </tr>
              ) : (
                investors.map((inv) => {
                  const isExpanded = expandedId === inv.id;
                  const estPeriod =
                    inv.return_option === 'FIXED_INTEREST'
                      ? calculatePartnerPeriodReturn({
                          investedCapitalInr: Number(inv.invested_capital_inr || 0),
                          annualRatePercent: Number(inv.annual_rate_percent || 0),
                          payoutFrequency: inv.payout_frequency
                        })
                      : 0;
                  return (
                    <React.Fragment key={inv.id}>
                      <tr onClick={() => setExpandedId(isExpanded ? null : inv.id)} className="hover:bg-sandstone-100/60 cursor-pointer">
                        <td className="py-3.5 px-4 font-mono font-bold text-forest-900 whitespace-nowrap">{inv.investor_code}</td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-bold text-forest-900">{inv.partner_name}</div>
                          <div className="text-[11px] font-mono text-slate-500">PAN: {inv.pan_masked || 'N/A'}</div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-semibold text-forest-900">
                            {inv.return_option === 'FIXED_INTEREST'
                              ? `Fixed ${inv.annual_rate_percent}% p.a. (${inv.payout_frequency})`
                              : inv.return_option === 'PROFIT_SHARE_DIVIDEND'
                              ? `Dividend (${inv.profit_share_percent}% share)`
                              : 'NOF Equity Capital'}
                          </div>
                          {estPeriod > 0 && (
                            <div className="text-[11px] text-emerald-700 font-mono">
                              Est. {inv.payout_frequency.toLowerCase()} return: ₹{estPeriod.toLocaleString('en-IN')}
                            </div>
                          )}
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
                            {isSuperAdmin && (
                              <button type="button" onClick={() => openEditKycModal(inv)} className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-300 hover:bg-slate-200 text-slate-900 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1">
                                <Edit3 className="w-3 h-3" />
                                <span>Edit KYC/Bank</span>
                              </button>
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
                              <div>
                                <span className="font-bold text-forest-900/70 block">Contact &amp; DOB</span>
                                <span className="font-mono">{inv.phone} • {inv.email || '—'}</span>
                                <span className="block text-slate-600">DOB: {inv.dob || '—'} • Aadhaar: {inv.masked_aadhaar || '—'}</span>
                              </div>
                              <div>
                                <span className="font-bold text-forest-900/70 block">Residential Address</span>
                                <span>{inv.address_line || '—'}</span>
                                <span className="block text-slate-600">{inv.state || 'Karnataka'} - {inv.pincode || '—'}</span>
                              </div>
                              <div>
                                <span className="font-bold text-forest-900/70 block">Payout Bank &amp; Nominee</span>
                                <span className="font-mono">{inv.bank_account_no} • {inv.bank_ifsc}</span>
                                <span className="block text-slate-600">Nominee: {inv.nominee_name || '—'} ({inv.nominee_relation || '—'})</span>
                              </div>
                              <div>
                                <span className="font-bold text-forest-900/70 block">Tax &amp; Reinvestment</span>
                                <span className="font-mono">TDS YTD: ₹{Number(inv.tds_deducted_ytd_inr || 0).toLocaleString('en-IN')}</span>
                                <span className="block font-mono text-slate-600">Reinvested: ₹{Number(inv.total_reinvested_inr || 0).toLocaleString('en-IN')}</span>
                              </div>
                            </div>
                            {Array.isArray(inv.investor_transactions) && inv.investor_transactions.length > 0 && (
                              <div className="rounded-xl border border-clay bg-white overflow-x-auto">
                                <table className="w-full text-[11px] text-left">
                                  <thead className="bg-sandstone-100 text-forest-900 font-bold border-b border-clay/50">
                                    <tr>
                                      <th className="py-2 px-3">Ref / UTR</th>
                                      <th className="py-2 px-3">Type</th>
                                      <th className="py-2 px-3 text-right">Gross (₹)</th>
                                      <th className="py-2 px-3 text-right">TDS (₹)</th>
                                      <th className="py-2 px-3 text-right">Net (₹)</th>
                                      <th className="py-2 px-3 text-right">Capital After</th>
                                      <th className="py-2 px-3">Date</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-clay/30 font-mono">
                                    {inv.investor_transactions.slice(0, 8).map((tx) => (
                                      <tr key={tx.id}>
                                        <td className="py-2 px-3 font-bold">{tx.txn_ref}</td>
                                        <td className="py-2 px-3">{tx.txn_type}</td>
                                        <td className="py-2 px-3 text-right">₹{Number(tx.gross_amount_inr || tx.amount_inr).toLocaleString('en-IN')}</td>
                                        <td className="py-2 px-3 text-right text-amber-800">₹{Number(tx.tds_deducted_inr || 0).toLocaleString('en-IN')}</td>
                                        <td className="py-2 px-3 text-right font-bold">₹{Number(tx.net_payout_inr || tx.amount_inr).toLocaleString('en-IN')}</td>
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

      {/* Onboard Passive Partner Modal (Full KYC) */}
      {showOnboard && (
        <div className="fixed inset-0 bg-forest-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl border border-clay max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-clay/50 pb-3">
              <div>
                <h3 className="font-bold text-base text-forest-900">Onboard Passive Partner (Full PMLA KYC)</h3>
                <p className="text-[11px] text-slate-500">One-time KYC &amp; bank mandate setup; future Top-Up, Return Payouts &amp; Redemptions are 1-click.</p>
              </div>
              <button type="button" onClick={() => setShowOnboard(false)} className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleOnboard} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Full Legal Name *</label>
                  <input required value={form.partnerName} onChange={(e) => setForm({ ...form, partnerName: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Date of Birth (18+) *</label>
                  <input required type="date" value={form.dob} onChange={(e) => setForm({ ...form, dob: e.target.value })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Mobile (10 digits) *</label>
                  <input required maxLength={10} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Email *</label>
                  <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">PAN Number *</label>
                  <input required maxLength={10} placeholder="ABCDE1234F" value={form.panNumber} onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) })} className="w-full p-2 rounded-xl border border-clay font-mono uppercase" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Masked Aadhaar *</label>
                  <input required placeholder="XXXX-XXXX-1234" value={form.maskedAadhaar} onChange={(e) => setForm({ ...form, maskedAadhaar: e.target.value.toUpperCase() })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="font-bold text-forest-900 block mb-1">Residential Address *</label>
                  <input required value={form.addressLine} onChange={(e) => setForm({ ...form, addressLine: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Pincode *</label>
                  <input required maxLength={6} value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">State *</label>
                  <input required value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Nominee Name *</label>
                  <input required value={form.nomineeName} onChange={(e) => setForm({ ...form, nomineeName: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Relation *</label>
                  <input required placeholder="Spouse / Child" value={form.nomineeRelation} onChange={(e) => setForm({ ...form, nomineeRelation: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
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
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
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
                <div>
                  <label className="font-bold text-forest-900 block mb-1">Bank UTR *</label>
                  <input required value={form.utrNumber} onChange={(e) => setForm({ ...form, utrNumber: e.target.value })} placeholder="UTR20261227001" className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
              </div>
              <label className="flex items-start gap-2 p-3 rounded-xl bg-sandstone-50 border border-clay cursor-pointer">
                <input type="checkbox" required checked={form.dpdpConsentGranted} onChange={(e) => setForm({ ...form, dpdpConsentGranted: e.target.checked })} className="mt-0.5" />
                <span className="text-[11px] text-forest-900">
                  I confirm explicit DPDP Act 2023 consent and PMLA KYC verification (PAN, Masked Aadhaar, DOB, Bank A/C, and Nominee) for this passive partner account.
                </span>
              </label>
              <button type="submit" disabled={submitting} className="w-full py-2.5 rounded-xl bg-forest-800 hover:bg-forest-900 text-white font-bold cursor-pointer disabled:opacity-50">
                {submitting ? 'Recording KYC, Capital & GL...' : 'Onboard Partner & Post GL'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Super Admin Only: Edit KYC / Mobile / Bank Modal */}
      {editTarget && isSuperAdmin && (
        <div className="fixed inset-0 bg-forest-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl border border-clay max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-clay/50 pb-3">
              <div>
                <h3 className="font-bold text-base text-forest-900">Super Admin: Edit Partner KYC &amp; Bank</h3>
                <p className="text-[11px] text-slate-500">{editTarget.partner_name} ({editTarget.investor_code})</p>
              </div>
              <button type="button" onClick={() => setEditTarget(null)} className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleEditKycSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold block mb-1">Mobile *</label>
                  <input required maxLength={10} value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
                <div>
                  <label className="font-bold block mb-1">Email *</label>
                  <input required type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold block mb-1">Bank A/C *</label>
                  <input required maxLength={18} value={editForm.bankAccountNo} onChange={(e) => setEditForm({ ...editForm, bankAccountNo: e.target.value.replace(/\D/g, '').slice(0, 18) })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
                <div>
                  <label className="font-bold block mb-1">Bank IFSC *</label>
                  <input required maxLength={11} value={editForm.bankIfsc} onChange={(e) => setEditForm({ ...editForm, bankIfsc: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) })} className="w-full p-2 rounded-xl border border-clay font-mono uppercase" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="font-bold block mb-1">Address *</label>
                  <input required value={editForm.addressLine} onChange={(e) => setEditForm({ ...editForm, addressLine: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
                <div>
                  <label className="font-bold block mb-1">Pincode *</label>
                  <input required maxLength={6} value={editForm.pincode} onChange={(e) => setEditForm({ ...editForm, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} className="w-full p-2 rounded-xl border border-clay font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="font-bold block mb-1">PAN *</label>
                  <input required maxLength={10} value={editForm.panNumber} onChange={(e) => setEditForm({ ...editForm, panNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) })} className="w-full p-2 rounded-xl border border-clay font-mono uppercase" />
                </div>
                <div>
                  <label className="font-bold block mb-1">Nominee *</label>
                  <input required value={editForm.nomineeName} onChange={(e) => setEditForm({ ...editForm, nomineeName: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
                <div>
                  <label className="font-bold block mb-1">Relation *</label>
                  <input required value={editForm.nomineeRelation} onChange={(e) => setEditForm({ ...editForm, nomineeRelation: e.target.value })} className="w-full p-2 rounded-xl border border-clay" />
                </div>
              </div>
              <div>
                <label className="font-bold block mb-1 text-red-800">Mandatory Audit Reason *</label>
                <input required minLength={5} value={editForm.editReason} onChange={(e) => setEditForm({ ...editForm, editReason: e.target.value })} placeholder="e.g. Partner submitted new bank mandate letter" className="w-full p-2 rounded-xl border border-red-200 bg-red-50/40" />
              </div>
              <button type="submit" disabled={submitting} className="w-full py-2.5 rounded-xl bg-forest-800 hover:bg-forest-900 text-white font-bold cursor-pointer disabled:opacity-50">
                {submitting ? 'Saving Audited Update...' : 'Save KYC / Bank Changes'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Top-Up / Pay Return / Redeem Modal (with Live TDS Breakdown) */}
      {actionTarget && (
        <div className="fixed inset-0 bg-forest-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl border border-clay max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-clay/50 pb-3">
              <h3 className="font-bold text-base text-forest-900">
                {actionTarget.action === 'PAY_RETURN' ? 'Pay Interest / Dividend (with TDS)' : actionTarget.action === 'TOP_UP' ? 'Add Capital Top-Up' : 'Redeem Partner Capital'}
              </h3>
              <button type="button" onClick={() => setActionTarget(null)} className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">
              Partner: <strong>{actionTarget.inv.partner_name}</strong> ({actionTarget.inv.investor_code}) • Capital: <strong>₹{Number(actionTarget.inv.invested_capital_inr).toLocaleString('en-IN')}</strong>
            </p>
            <form onSubmit={handleActionSubmit} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-forest-900 block mb-1">Gross Amount (₹) *</label>
                <div className="relative">
                  <IndianRupee className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input required type="number" step="0.01" min={1} value={actionAmt} onChange={(e) => setActionAmt(e.target.value)} className="w-full pl-8 p-2 rounded-xl border border-clay font-mono font-bold" />
                </div>
              </div>
              {payPreview && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1 text-[11px]">
                  <div className="flex justify-between"><span>Gross Return:</span><strong className="font-mono">₹{payPreview.grossAmountInr.toLocaleString('en-IN')}</strong></div>
                  <div className="flex justify-between"><span>TDS ({payPreview.tdsRatePercent}% u/s {actionTarget.inv.return_option === 'FIXED_INTEREST' ? '194A' : '194'}):</span><strong className="font-mono text-amber-900">- ₹{payPreview.tdsDeductedInr.toLocaleString('en-IN')}</strong></div>
                  <div className="flex justify-between border-t border-amber-200 pt-1"><span>Net Payable / Reinvested:</span><strong className="font-mono text-emerald-800">₹{payPreview.netPayableInr.toLocaleString('en-IN')}</strong></div>
                </div>
              )}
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
              <div className="flex justify-between"><span>PAN / Aadhaar:</span><strong className="font-mono">{certPartner.pan_masked} / {certPartner.masked_aadhaar || '—'}</strong></div>
              <div className="flex justify-between"><span>Instrument:</span><strong>{certPartner.return_option}</strong></div>
              <div className="flex justify-between"><span>Current Capital:</span><strong className="font-mono">₹{Number(certPartner.invested_capital_inr).toLocaleString('en-IN')}</strong></div>
              <div className="flex justify-between"><span>Net Returns Paid:</span><strong className="font-mono text-emerald-700">₹{Number(certPartner.total_returns_paid_inr).toLocaleString('en-IN')}</strong></div>
              <div className="flex justify-between"><span>TDS Deducted YTD:</span><strong className="font-mono text-amber-800">₹{Number(certPartner.tds_deducted_ytd_inr || 0).toLocaleString('en-IN')}</strong></div>
              <div className="flex justify-between"><span>Bank Mandate:</span><strong className="font-mono">{certPartner.bank_account_no} ({certPartner.bank_ifsc})</strong></div>
            </div>
            <div className="text-[10px] font-mono text-slate-500 break-all">
              SHA-256 Verification: {certPartner.certificate_hash}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const summary = `GGY Finance Partner Certificate | ${certPartner.partner_name} (${certPartner.investor_code}) | Capital: ₹${Number(certPartner.invested_capital_inr).toLocaleString('en-IN')} | Net Paid: ₹${Number(certPartner.total_returns_paid_inr).toLocaleString('en-IN')} | TDS YTD: ₹${Number(certPartner.tds_deducted_ytd_inr || 0).toLocaleString('en-IN')} | Hash: ${certPartner.certificate_hash.slice(0, 16)}`;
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
