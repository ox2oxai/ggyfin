'use client';

import React, { useState } from 'react';
import {
  LoanPurpose,
  LoanPurposeLabels,
  calculateEMI,
  Gender,
  generateUpiUri
} from '@nbfc/shared';
import {
  Smartphone,
  Shield,
  UserPlus,
  Upload,
  Camera,
  CheckCircle,
  QrCode,
  IndianRupee,
  RefreshCw,
  AlertTriangle,
  Clock,
  FileCheck2,
  Lock,
  UserCheck,
  Copy,
  Check
} from 'lucide-react';
import {
  InstitutionConfig,
  getInstitutionConfigSync,
  getInstitutionConfigAsync,
  DEFAULT_INSTITUTION_CONFIG
} from '../../../lib/institution';

export default function FieldOfficerPage() {
  const [activeSubTab, setActiveSubTab] = useState<'ONBOARDING' | 'TRACKER'>('ONBOARDING');
  // Form State
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState<Gender>(Gender.FEMALE);
  const [addressLine, setAddressLine] = useState('');
  const [pincode, setPincode] = useState('');
  const [state, setState] = useState('');
  const [aadhaarLast4, setAadhaarLast4] = useState('');
  const [loanPurpose, setLoanPurpose] = useState<LoanPurpose>(LoanPurpose.DAIRY_LIVESTOCK);
  const [principalAmount, setPrincipalAmount] = useState<number>(60000);
  const [tenureMonths, setTenureMonths] = useState<number>(12);
  const [consentGranted, setConsentGranted] = useState(false);

  // Status
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  // Live Applications State
  const [liveApplications, setLiveApplications] = useState<any[]>([]);
  const [isLoadingApps, setIsLoadingApps] = useState(false);
  const [officerSession, setOfficerSession] = useState<{ staffNumber?: string; username?: string }>({});

  const fetchOfficerApplications = async () => {
    try {
      setIsLoadingApps(true);
      const res = await fetch('/api/accounts', { cache: 'no-store' });
      const data = await res.json();
      if (data.success && Array.isArray(data.accounts)) {
        setLiveApplications(data.accounts);
      }
    } catch (err) {
      console.error('Failed to fetch officer applications:', err);
    } finally {
      setIsLoadingApps(false);
    }
  };

  // Dynamic UPI Repayment QR Modal State
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrAmount, setQrAmount] = useState<number>(4650);
  const [activeUpiUri, setActiveUpiUri] = useState('');
  const [instConfig, setInstConfig] = useState<InstitutionConfig>(DEFAULT_INSTITUTION_CONFIG);
  const [copiedFieldUpi, setCopiedFieldUpi] = useState(false);

  React.useEffect(() => {
    const handleConfigUpdate = () => {
      setInstConfig(getInstitutionConfigSync());
    };
    window.addEventListener('nbfc_config_updated', handleConfigUpdate);
    getInstitutionConfigAsync().then(setInstConfig).catch(() => {});

    try {
      const sess = localStorage.getItem('nbfc_staff_session');
      if (sess) {
        const parsed = JSON.parse(sess);
        setOfficerSession(parsed);
      }
    } catch {}

    fetchOfficerApplications();

    return () => window.removeEventListener('nbfc_config_updated', handleConfigUpdate);
  }, []);

  const currentLoanConfig = LoanPurposeLabels[loanPurpose];
  const calculatedEmi = calculateEMI(principalAmount, currentLoanConfig.defaultRate, tenureMonths);

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consentGranted) {
      alert('DPDP Act statutory consent is required before submitting the application.');
      return;
    }
    setIsSubmitting(true);

    try {
      let activeOfficer = '202015';
      try {
        const sess = localStorage.getItem('nbfc_staff_session');
        if (sess) {
          const parsed = JSON.parse(sess);
          if (parsed.staffNumber) activeOfficer = parsed.staffNumber;
        }
      } catch {}

      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_APPLICATION',
          borrowerName: fullName.trim(),
          phone: phone.trim(),
          address: `${addressLine}, ${pincode}`,
          maskedAadhaar: aadhaarLast4 ? `XXXX-XXXX-${aadhaarLast4}` : 'XXXX-XXXX-8421',
          product: currentLoanConfig.title,
          principal: principalAmount,
          interestRate: currentLoanConfig.defaultRate,
          tenureMonths,
          branchCode: '2020',
          makerId: activeOfficer
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(data.message || 'Failed to submit application to cloud database. Please retry.');
        setIsSubmitting(false);
        return;
      }

      // Also update local cache for instant UI feedback
      const newApp = {
        id: data.account?.accountNumber || `APP-${Date.now().toString().slice(-6)}`,
        cifNumber: data.account?.customerId || `108400${Math.floor(1000 + Math.random() * 9000)}`,
        customerName: fullName,
        phone,
        address: `${addressLine}, ${pincode}`,
        maskedAadhaar: `XXXX-XXXX-${aadhaarLast4}`,
        loanPurpose: currentLoanConfig.title,
        principalAmount,
        interestRate: currentLoanConfig.defaultRate,
        tenureMonths,
        emiAmount: calculatedEmi,
        makerName: activeOfficer,
        submittedAt: new Date().toISOString().replace('T', ' ').slice(0, 16)
      };

      try {
        const raw = localStorage.getItem('nbfc_pending_applications');
        const list = raw ? JSON.parse(raw) : [];
        list.unshift(newApp);
        localStorage.setItem('nbfc_pending_applications', JSON.stringify(list));
      } catch (err) {}

      setIsSubmitting(false);
      setSubmitSuccess(true);
      fetchOfficerApplications();
    } catch (err) {
      console.error('Error submitting application:', err);
      alert('An unexpected network error occurred. Please retry.');
      setIsSubmitting(false);
    }
  };

  const handleOpenUpiQr = () => {
    const uri = generateUpiUri({
      vpa: instConfig.upiVpa || 'ggycollect@icici',
      payeeName: instConfig.upiPayeeName || instConfig.organizationName || 'GGY Finance Ltd',
      amount: qrAmount,
      transactionRef: `UPI${Date.now().toString().slice(-8)}`,
      accountNumber: 'ACC-8921-DEMO'
    });
    setActiveUpiUri(uri);
    setShowQrModal(true);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header Banner */}
      <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-terracotta-600 bg-terracotta-50 px-2.5 py-1 rounded-full border border-terracotta-100 mb-2">
            <Smartphone className="w-3.5 h-3.5" />
            <span>Field Officer Mode • Maker Persona</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-forest-900">Doorstep Customer Onboarding</h2>
          <p className="text-xs text-forest-800/70 mt-0.5">Captures customer KYC with UIDAI Aadhaar masking & DPDP consent.</p>
        </div>

        {/* Quick Collection UPI Button */}
        <button
          onClick={handleOpenUpiQr}
          className="inline-flex items-center gap-2 bg-terracotta-600 hover:bg-terracotta-700 text-white text-xs sm:text-sm font-bold px-4 py-2.5 rounded-xl shadow-sm hover:shadow transition-all shrink-0"
        >
          <QrCode className="w-4 h-4" />
          <span>Instant UPI Repayment QR</span>
        </button>
      </div>

      {/* Sub-Tab Navigation */}
      <div className="flex gap-2 border-b border-clay pb-2">
        <button
          type="button"
          onClick={() => setActiveSubTab('ONBOARDING')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 ${
            activeSubTab === 'ONBOARDING'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>New Customer Onboarding (Maker)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('TRACKER')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 ${
            activeSubTab === 'TRACKER'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          <Clock className="w-3.5 h-3.5 text-terracotta-400" />
          <span>My Submissions & 4-Eyes Status Tracker</span>
        </button>
      </div>

      {activeSubTab === 'TRACKER' ? (
        <div className="space-y-4">
          <div className="bg-sandstone-50 p-4 rounded-2xl border border-clay flex items-center justify-between text-xs text-forest-800">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-terracotta-600" />
              <span><strong>Four-Eyes Segregation Active:</strong> You are logged in as Maker (Field Officer). You cannot self-approve applications. Your branch Authorizer (Checker) must review and sanction each loan.</span>
            </div>
          </div>

          <div className="bg-sandstone-50 rounded-3xl border border-clay shadow-xs overflow-hidden">
            <div className="p-4 border-b border-clay bg-sandstone-200/60 font-bold text-xs text-forest-900 flex justify-between items-center">
              <span>My Field Applications (Logged by {officerSession.username || 'Field Officer'})</span>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-forest-800/70">{liveApplications.length} Applications</span>
                <button
                  type="button"
                  onClick={fetchOfficerApplications}
                  disabled={isLoadingApps}
                  className="p-1 hover:bg-sandstone-300/50 rounded-md transition-colors cursor-pointer"
                  title="Refresh Tracker"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-forest-800 ${isLoadingApps ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="divide-y divide-clay/40 text-xs">
              {liveApplications.length === 0 ? (
                <div className="p-8 text-center text-forest-800/60">
                  <p className="font-bold text-forest-900 text-sm">No Applications Submitted Yet</p>
                  <p className="mt-1">Applications you submit via the Onboarding form will immediately reflect here with live 4-Eyes sanction tracking.</p>
                </div>
              ) : (
                liveApplications.map((app) => (
                  <div key={app.id} className="p-4 hover:bg-sandstone-100/50 transition-colors flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-forest-900">{app.accountNumber}</span>
                        <span className="text-[11px] bg-sandstone-200 px-2 py-0.5 rounded-md font-mono text-forest-800">CIF: {app.customerId}</span>
                        <span className={`inline-flex items-center gap-1 font-bold text-[10px] px-2 py-0.5 rounded-full ${
                          app.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800'
                            : (app.status === 'PENDING_APPROVAL' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-800')
                        }`}>
                          {app.status === 'ACTIVE' ? <CheckCircle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                          <span>{app.status === 'ACTIVE' ? 'Approved & Active' : (app.status === 'PENDING_APPROVAL' ? 'Pending Authorizer Review' : app.status)}</span>
                        </span>
                      </div>
                      <p className="font-bold text-forest-900 mt-1">{app.borrowerName} • {app.product}</p>
                      <p className="text-[11px] text-forest-800/70">
                        Sanction: ₹{app.principal.toLocaleString('en-IN')} • Submitted: {app.createdAt ? new Date(app.createdAt).toISOString().slice(0, 16).replace('T', ' ') : 'Today'}
                      </p>
                      <p className={`text-[11px] mt-0.5 ${app.status === 'ACTIVE' ? 'text-emerald-800' : 'text-amber-800'}`}>
                        {app.status === 'ACTIVE'
                          ? `Sanctioned by Authorizer: ${app.checkerName || 'Branch Manager'} (Disbursed via Core Banking Transfer)`
                          : `Authorizer Queue: ${app.checkerName || 'Branch Authorizer'} (Awaiting 4-Eyes KYC & Aadhaar audit)`}
                      </p>
                    </div>
                    <div className="text-right text-[11px] text-forest-800/60 font-medium">
                      KYC: <strong>{app.maskedAadhaar || 'Verified'}</strong>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
      {submitSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 p-5 rounded-2xl flex items-start gap-3 text-xs text-emerald-900">
          <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Application Drafted & Submitted to Authorizer Queue!</p>
            <p className="mt-1 text-emerald-800">
              Customer Information File (CIF) and Draft Account created. Status is set to <strong>PENDING_APPROVAL</strong>.
              Under 4-Eyes dual control rules, the Authorizer/Checker must now audit the masked KYC before funds are disbursed.
            </p>
            <button
              onClick={() => setSubmitSuccess(false)}
              className="mt-3 text-xs font-bold text-emerald-700 underline"
            >
              Onboard Another Customer
            </button>
          </div>
        </div>
      )}

      {/* Main Onboarding Form */}
      <form onSubmit={handleSubmitApplication} className="bg-sandstone-50 rounded-3xl p-6 sm:p-8 border border-clay shadow-xs space-y-6">
        <div className="border-b border-clay/60 pb-4">
          <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-terracotta-500" />
            <span>1. Customer Personal Profile</span>
          </h3>
          <p className="text-xs text-forest-800/70">Legal identification as per Indian KYC Master Directions.</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-bold text-forest-900 mb-1">Customer Full Name (as per Govt ID)</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">Mobile Number (Indian 10-Digit)</label>
            <input
              type="tel"
              required
              pattern="[6-9][0-9]{9}"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">Date of Birth</label>
            <input
              type="date"
              required
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">Gender</label>
            <select
              value={gender}
              onChange={(e) => setGender(e.target.value as Gender)}
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            >
              <option value={Gender.MALE}>Male</option>
              <option value={Gender.FEMALE}>Female</option>
              <option value={Gender.OTHER}>Other</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block font-bold text-forest-900 mb-1">Village / Town Address</label>
            <input
              type="text"
              required
              value={addressLine}
              onChange={(e) => setAddressLine(e.target.value)}
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">6-Digit PIN Code</label>
            <input
              type="text"
              required
              maxLength={6}
              value={pincode}
              onChange={(e) => setPincode(e.target.value)}
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">State</label>
            <input
              type="text"
              required
              value={state}
              onChange={(e) => setState(e.target.value)}
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>
        </div>

        {/* UIDAI Masked Aadhaar Section */}
        <div className="border-t border-clay/60 pt-5 space-y-4">
          <div>
            <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-600" />
              <span>2. UIDAI-Compliant Masked Aadhaar Entry</span>
            </h3>
            <p className="text-xs text-forest-800/70">
              UIDAI Aadhaar Act strict rule: The system automatically masks the first 8 digits. Enter only the last 4 digits.
            </p>
          </div>

          <div className="p-4 bg-sandstone-100 rounded-2xl border border-clay max-w-md">
            <label className="block text-xs font-bold text-forest-900 mb-1">
              Aadhaar Number (First 8 Digits Legally Masked)
            </label>
            <div className="flex items-center gap-2 font-mono text-sm">
              <span className="bg-sandstone-200 px-3 py-2 rounded-xl text-forest-800 font-bold border border-clay">
                XXXX - XXXX -
              </span>
              <input
                type="text"
                maxLength={4}
                required
                value={aadhaarLast4}
                onChange={(e) => setAadhaarLast4(e.target.value.replace(/\D/g, ''))}
                placeholder="1234"
                className="w-24 p-2 bg-sandstone-50 border border-clay rounded-xl text-center font-bold text-forest-900 tracking-widest focus:ring-2 focus:ring-terracotta-500 outline-hidden"
              />
            </div>
            <p className="text-[11px] text-emerald-700 font-medium mt-2 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" />
              <span>Full Masked ID: XXXX-XXXX-{aadhaarLast4 || 'XXXX'} (Zero plain Aadhaar exposure)</span>
            </p>
          </div>

          {/* Document Upload Simulation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="border-2 border-dashed border-clay rounded-2xl p-4 text-center bg-sandstone-100/50 hover:bg-sandstone-100 transition-all cursor-pointer">
              <Camera className="w-6 h-6 text-terracotta-500 mx-auto mb-2" />
              <p className="text-xs font-bold text-forest-900">Capture Live Customer Selfie</p>
              <p className="text-[10px] text-forest-800/60 mt-0.5">Will be AES-256-GCM encrypted in vault</p>
              <span className="inline-block mt-2 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                ✓ Ready for Field Camera
              </span>
            </div>

            <div className="border-2 border-dashed border-clay rounded-2xl p-4 text-center bg-sandstone-100/50 hover:bg-sandstone-100 transition-all cursor-pointer">
              <Upload className="w-6 h-6 text-terracotta-500 mx-auto mb-2" />
              <p className="text-xs font-bold text-forest-900">Scan Masked ID Proof</p>
              <p className="text-[10px] text-forest-800/60 mt-0.5">Aadhaar card / Voter ID / Ration card</p>
              <span className="inline-block mt-2 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                ✓ Ready for Field Scanner
              </span>
            </div>
          </div>
        </div>

        {/* Loan Request Parameters */}
        <div className="border-t border-clay/60 pt-5 space-y-4">
          <div>
            <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-terracotta-500" />
              <span>3. Loan Terms & Reducing Balance EMI</span>
            </h3>
            <p className="text-xs text-forest-800/70">Select the intended rural livelihood purpose and amount.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-bold text-forest-900 mb-1">Loan Purpose</label>
              <select
                value={loanPurpose}
                onChange={(e) => setLoanPurpose(e.target.value as LoanPurpose)}
                className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden font-medium"
              >
                {(Object.keys(LoanPurposeLabels) as LoanPurpose[]).map((p) => (
                  <option key={p} value={p}>{LoanPurposeLabels[p].title}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-forest-900 mb-1">Principal Amount (₹)</label>
              <input
                type="number"
                step="5000"
                min="5000"
                max={currentLoanConfig.maxAmount}
                value={principalAmount}
                onChange={(e) => setPrincipalAmount(Number(e.target.value))}
                className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-bold focus:ring-2 focus:ring-terracotta-500 outline-hidden"
              />
            </div>

            <div>
              <label className="block font-bold text-forest-900 mb-1">Tenure (Months)</label>
              <select
                value={tenureMonths}
                onChange={(e) => setTenureMonths(Number(e.target.value))}
                className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-bold focus:ring-2 focus:ring-terracotta-500 outline-hidden"
              >
                <option value={6}>6 Months</option>
                <option value={12}>12 Months (1 Year)</option>
                <option value={18}>18 Months</option>
                <option value={24}>24 Months (2 Years)</option>
                <option value={36}>36 Months (3 Years)</option>
              </select>
            </div>
          </div>

          {/* Real-time Math Summary */}
          <div className="bg-forest-800 text-sandstone-100 p-4 rounded-2xl flex flex-col sm:flex-row justify-between items-center gap-3">
            <div>
              <p className="text-xs text-sandstone-300">Estimated Reducing Balance EMI:</p>
              <p className="text-2xl font-black text-white">₹{calculatedEmi.toLocaleString('en-IN')} <span className="text-xs font-normal text-sandstone-300">/ month</span></p>
            </div>
            <div className="text-right text-xs text-sandstone-300">
              <p>Annual Rate: <strong>{currentLoanConfig.defaultRate}%</strong></p>
              <p>Total Repayable: <strong>₹{(calculatedEmi * tenureMonths).toLocaleString('en-IN')}</strong></p>
            </div>
          </div>
        </div>

        {/* DPDP Act 2023 Explicit Consent */}
        <div className="p-4 bg-sandstone-100 rounded-2xl border border-clay flex items-start gap-3">
          <input
            type="checkbox"
            id="dpdpConsent"
            required
            checked={consentGranted}
            onChange={(e) => setConsentGranted(e.target.checked)}
            className="mt-1 w-4 h-4 accent-terracotta-600 rounded cursor-pointer"
          />
          <label htmlFor="dpdpConsent" className="text-xs text-forest-900 font-medium leading-relaxed">
            <strong>DPDP Act 2023 Mandatory Declaration:</strong> Customer explicitly consents to verification of masked identity documents and loan disbursement under the Fair Practices Code.
          </label>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full py-3.5 bg-forest-800 hover:bg-forest-900 text-sandstone-50 font-bold rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 text-sm disabled:opacity-50"
        >
          {isSubmitting ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin text-terracotta-400" />
              <span>Encrypting KYC & Submitting Draft to Authorizer...</span>
            </>
          ) : (
            <>
              <Shield className="w-4 h-4 text-terracotta-400" />
              <span>Submit for Maker-Checker Review (Dual-Control)</span>
            </>
          )}
        </button>
      </form>
      </>
      )}

      {/* Dynamic UPI Repayment QR Modal */}
      {showQrModal && (
        <div className="fixed inset-0 bg-forest-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-sandstone-50 max-w-sm w-full rounded-3xl p-6 border border-clay shadow-2xl space-y-4 text-center">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold uppercase tracking-wider text-forest-800">Dynamic Inward Repayment</span>
              <button
                onClick={() => setShowQrModal(false)}
                className="text-forest-800 hover:text-terracotta-600 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            <div className="w-16 h-16 bg-terracotta-50 rounded-2xl flex items-center justify-center mx-auto border border-terracotta-200">
              <QrCode className="w-8 h-8 text-terracotta-600" />
            </div>

            <h4 className="font-extrabold text-lg text-forest-900">Scan to Repay via UPI</h4>
            <p className="text-xs text-forest-800/70">
              Dynamic NPCI Universal QR for PhonePe, GPay, Paytm, or BHIM.
            </p>

            <div className="p-3 bg-sandstone-100 rounded-xl border border-clay">
              <div className="text-xs text-forest-800/70">Repayment Amount:</div>
              <div className="text-2xl font-black text-terracotta-600">₹{qrAmount.toLocaleString('en-IN')}</div>
              <div className="text-[10px] text-forest-800/60 mt-1">
                Beneficiary: {instConfig.upiPayeeName || instConfig.organizationName || 'GGY Finance Ltd'}
              </div>
            </div>

            {/* Merchant / Dynamic QR Code Box */}
            <div className="p-5 bg-white rounded-2xl border-2 border-forest-800 shadow-inner flex flex-col items-center justify-center space-y-3">
              <div className="w-40 h-40 bg-sandstone-100 border border-clay rounded-xl flex items-center justify-center p-2 overflow-hidden">
                {instConfig.qrImageUrl ? (
                  <img src={instConfig.qrImageUrl} alt="Official Merchant QR" className="w-full h-full object-contain" />
                ) : (
                  <QrCode className="w-36 h-36 text-forest-900" />
                )}
              </div>
              <div className="text-center space-y-1">
                <p className="text-xs font-black text-forest-900">
                  {instConfig.upiPayeeName || instConfig.organizationName || 'GGY Finance Ltd'}
                </p>
                <div className="flex items-center justify-center gap-1.5">
                  <span className="text-xs font-mono font-bold text-forest-800 bg-sandstone-100 px-2 py-0.5 rounded-md border border-clay">
                    {instConfig.upiVpa || 'ggycollect@icici'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                        navigator.clipboard.writeText(instConfig.upiVpa || 'ggycollect@icici');
                        setCopiedFieldUpi(true);
                        setTimeout(() => setCopiedFieldUpi(false), 2000);
                      }
                    }}
                    className="p-1 rounded-md bg-forest-100 text-forest-800 hover:bg-forest-200 cursor-pointer"
                    title="Copy UPI ID"
                  >
                    {copiedFieldUpi ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <button
              onClick={() => setShowQrModal(false)}
              className="w-full py-2.5 bg-forest-800 text-white rounded-xl text-xs font-bold hover:bg-forest-900"
            >
              Done / Close Repayment Screen
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
