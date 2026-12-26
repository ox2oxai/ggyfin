'use client';
import { useFormDraft } from '../../../lib/use-form-draft';
import { DraftBanner } from '../../../components/DraftBanner';

import React, { useState, useRef } from 'react';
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
  Check,
  Wifi,
  WifiOff,
  Send,
  Receipt,
  Database,
  ArrowRight,
  X,
  ExternalLink,
  Webhook,
  Search
} from 'lucide-react';
import { useLanguage } from '../../../components/language-context';
import {
  InstitutionConfig,
  getInstitutionConfigSync,
  getInstitutionConfigAsync,
  DEFAULT_INSTITUTION_CONFIG
} from '../../../lib/institution';
import {
  GatewayConfig,
  DEFAULT_GATEWAY_CONFIG,
  getGatewayConfigSync,
  getGatewayConfigAsync,
  isAnyCommunicationConfigured,
  isWebhookConfigured
} from '../../../lib/gateway-config';
import {
  getOfflineQueue,
  enqueueLoanApplication,
  enqueueCollectionReceipt,
  syncPendingQueue,
  removeOfflineItem,
  clearSyncedItems,
  generateOfflineReceiptText,
  OfflineQueueItem,
  QueuedCollectionReceipt
} from '../../../lib/offline-sync';
import {
  processKycFile,
  captureVideoFrameToDataUrl
} from '../../../lib/kyc-capture';

export default function FieldOfficerPage() {
  const [activeSubTab, setActiveSubTab] = useState<'ONBOARDING' | 'TRACKER' | 'COLLECTIONS'>('ONBOARDING');
  // Form State
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState<Gender>(Gender.FEMALE);
  const [addressLine, setAddressLine] = useState('');
  const [pincode, setPincode] = useState('');
  const [state, setState] = useState('Karnataka');
  const [aadhaarLast4, setAadhaarLast4] = useState('');
  const [loanPurpose, setLoanPurpose] = useState<LoanPurpose>(LoanPurpose.DAIRY_LIVESTOCK);
  const [principalAmount, setPrincipalAmount] = useState<number>(60000);
  const [tenureMonths, setTenureMonths] = useState<number>(12);
  const [consentGranted, setConsentGranted] = useState(false);

  // KYC Selfie & Masked ID Proof Capture State
  const [selfieDataUrl, setSelfieDataUrl] = useState<string>('');
  const [selfieMeta, setSelfieMeta] = useState<{ approxKb: number } | null>(null);
  const [selfieError, setSelfieError] = useState<string | null>(null);
  const [isProcessingSelfie, setIsProcessingSelfie] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraStreamReady, setCameraStreamReady] = useState(false);

  const [idProofDataUrl, setIdProofDataUrl] = useState<string>('');
  const [idProofMeta, setIdProofMeta] = useState<{ fileName: string; isPdf: boolean; approxKb: number } | null>(null);
  const [idProofError, setIdProofError] = useState<string | null>(null);
  const [isProcessingIdProof, setIsProcessingIdProof] = useState(false);

  const selfieFileInputRef = useRef<HTMLInputElement | null>(null);
  const idProofFileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const cameraModalOpenRef = useRef(false);

  // Status
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [fieldError, setFieldError] = useState('');

  React.useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const tab = (sp.get('tab') || '').toUpperCase();
    if (tab === 'COLLECTIONS' || tab === 'TRACKER' || tab === 'ONBOARDING') setActiveSubTab(tab as any);
    const acc = sp.get('account');
    if (acc) { setHasUrlAccount(true); setCollAccountNo(acc); }
  }, []);

  // Connectivity & Offline Sync State
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>([]);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncSummary, setSyncSummary] = useState<string | null>(null);
  const [showQueueModal, setShowQueueModal] = useState<boolean>(false);

  // Doorstep Collections State
  const [collAccountNo, setCollAccountNo] = useState<string>('');
  const [collBorrowerName, setCollBorrowerName] = useState<string>('');
  const [collAmount, setCollAmount] = useState<number>(4607);
  const [collMode, setCollMode] = useState<'CASH' | 'UPI'>('CASH');
  const [collUtr, setCollUtr] = useState<string>('');
  const [collNotes, setCollNotes] = useState<string>('');
  const [collSubmitting, setCollSubmitting] = useState<boolean>(false);
  const [hasUrlAccount, setHasUrlAccount] = useState(() => typeof window !== 'undefined' && Boolean(new URLSearchParams(window.location.search).get('account')));
  const [activeReceipt, setActiveReceipt] = useState<QueuedCollectionReceipt | null>(null);
  const [copiedReceiptText, setCopiedReceiptText] = useState<boolean>(false);
  const [sendingPreVisitSms, setSendingPreVisitSms] = useState(false);
  const [preVisitSmsRef, setPreVisitSmsRef] = useState('');

  const handleSendPreVisitSms = async () => {
    const matched = liveApplications.find((a) => a.accountNumber === collAccountNo.trim());
    if (!matched?.id || sendingPreVisitSms) {
      setFieldError('Select an active loan account above before dispatching Pre-Visit SMS Disclosure.');
      return;
    }
    setSendingPreVisitSms(true);
    setFieldError('');
    try {
      const res = await fetch('/api/collections/guardrails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ASSIGN_AND_NOTIFY', accountId: matched.id })
      });
      const data = await res.json();
      if (data.success) {
        setPreVisitSmsRef(data.preVisitSmsRef || 'SENT');
      } else {
        setFieldError(data.message || 'Failed to dispatch Pre-Visit SMS Disclosure.');
      }
    } catch {
      setFieldError('Network error sending Pre-Visit SMS Disclosure.');
    } finally {
      setSendingPreVisitSms(false);
    }
  };

  const onboardingDraftValue = React.useMemo(() => ({
    fullName, phone, dob, gender, addressLine, pincode, state, aadhaarLast4, loanPurpose, principalAmount, tenureMonths, consentGranted
  }), [fullName, phone, dob, gender, addressLine, pincode, state, aadhaarLast4, loanPurpose, principalAmount, tenureMonths, consentGranted]);
  const onboardingDirty = Boolean(fullName || phone || dob || addressLine || pincode || aadhaarLast4);
  const { hasRestoredDraft: hasOnboardingDraft, lastSavedAt: onboardingSavedAt, clearDraft: clearOnboardingDraft } = useFormDraft({
    formKey: 'field_onboarding',
    value: onboardingDraftValue,
    enabled: onboardingDirty,
    onRestore: (d: any) => {
      if (d.fullName) setFullName(d.fullName);
      if (d.phone) setPhone(d.phone);
      if (d.dob) setDob(d.dob);
      if (d.gender) setGender(d.gender);
      if (d.addressLine) setAddressLine(d.addressLine);
      if (d.pincode) setPincode(d.pincode);
      if (d.state) setState(d.state);
      if (d.aadhaarLast4) setAadhaarLast4(d.aadhaarLast4);
      if (d.loanPurpose) setLoanPurpose(d.loanPurpose);
      if (d.principalAmount) setPrincipalAmount(d.principalAmount);
      if (d.tenureMonths) setTenureMonths(d.tenureMonths);
      if (typeof d.consentGranted === 'boolean') setConsentGranted(d.consentGranted);
    }
  });

  const collectionDraftValue = React.useMemo(() => ({
    collAccountNo, collBorrowerName, collAmount, collMode, collUtr, collNotes
  }), [collAccountNo, collBorrowerName, collAmount, collMode, collUtr, collNotes]);
  const collectionDirty = Boolean(collAccountNo || collBorrowerName || collUtr || collNotes);
  const { hasRestoredDraft: hasCollectionDraft, lastSavedAt: collectionSavedAt, clearDraft: clearCollectionDraft } = useFormDraft({
    formKey: 'field_collection',
    value: collectionDraftValue,
    skipRestore: hasUrlAccount,
    enabled: collectionDirty,
    onRestore: (d: any) => {
      if (d.collAccountNo) setCollAccountNo(d.collAccountNo);
      if (d.collBorrowerName) setCollBorrowerName(d.collBorrowerName);
      if (d.collAmount) setCollAmount(d.collAmount);
      if (d.collMode) setCollMode(d.collMode);
      if (d.collUtr) setCollUtr(d.collUtr);
      if (d.collNotes) setCollNotes(d.collNotes);
    }
  });

  // Live Applications State
  const [liveApplications, setLiveApplications] = useState<any[]>([]);
  const [isLoadingApps, setIsLoadingApps] = useState(false);
  const [officerSession, setOfficerSession] = useState<{ staffNumber?: string; username?: string }>({});
  const [fieldNotice, setFieldNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [cifChecking, setCifChecking] = useState(false);
  const [matchedCif, setMatchedCif] = useState<string | null>(null);
  const [ageQuick, setAgeQuick] = useState('');
  const { lang } = useLanguage();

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
  const [gatewayConfig, setGatewayConfig] = useState<GatewayConfig>(DEFAULT_GATEWAY_CONFIG);
  const [copiedFieldUpi, setCopiedFieldUpi] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  const handleSyncQueue = async () => {
    if (isSyncing) return;
    try {
      setIsSyncing(true);
      setSyncSummary(null);
      const res = await syncPendingQueue();
      if (res.isLocked) {
        setSyncSummary('A sync operation is already running in background.');
      } else if (res.syncedCount > 0 || res.failedCount > 0) {
        setSyncSummary(
          `Synced ${res.syncedCount} item(s) to CBS cloud.${res.failedCount > 0 ? ` ${res.failedCount} item(s) failed with errors (inspect queue).` : ''}`
        );
        fetchOfficerApplications();
      } else {
        setSyncSummary('Queue is clean. All field records are fully synchronized.');
      }
    } catch (err: any) {
      console.error('Queue sync failed:', err);
      setSyncSummary(`Queue sync failed: ${err?.message || 'Network communication error'}`);
    } finally {
      setIsSyncing(false);
      setOfflineQueue(getOfflineQueue());
    }
  };

  React.useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    setOfflineQueue(getOfflineQueue());

    const handleOnline = () => {
      setIsOnline(true);
      handleSyncQueue();
    };
    const handleOffline = () => setIsOnline(false);
    const handleQueueUpdated = () => setOfflineQueue(getOfflineQueue());
    const handleStorageError = (e: any) => {
      setStorageError(e?.detail?.message || 'Browser storage limit exceeded. Offline items cannot be saved.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('nbfc_offline_queue_updated', handleQueueUpdated);
    window.addEventListener('nbfc_storage_quota_error', handleStorageError as EventListener);

    const handleConfigUpdate = () => {
      setInstConfig(getInstitutionConfigSync());
    };
    const handleGatewayUpdate = () => {
      setGatewayConfig(getGatewayConfigSync());
    };
    window.addEventListener('nbfc_config_updated', handleConfigUpdate);
    window.addEventListener('nbfc_gateway_config_updated', handleGatewayUpdate);
    window.addEventListener('storage', handleGatewayUpdate);
    getInstitutionConfigAsync().then(setInstConfig).catch(() => {});
    getGatewayConfigAsync().then(setGatewayConfig).catch(() => {});

    try {
      const sess = localStorage.getItem('nbfc_staff_session');
      if (sess) {
        const parsed = JSON.parse(sess);
        setOfficerSession(parsed);
      }
    } catch {}

    fetchOfficerApplications();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('nbfc_offline_queue_updated', handleQueueUpdated);
      window.removeEventListener('nbfc_storage_quota_error', handleStorageError as EventListener);
      window.removeEventListener('nbfc_config_updated', handleConfigUpdate);
      window.removeEventListener('nbfc_gateway_config_updated', handleGatewayUpdate);
      window.removeEventListener('storage', handleGatewayUpdate);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
    };
  }, []);

  const stopCameraStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraStreamReady(false);
  };

  const closeCameraModal = () => {
    cameraModalOpenRef.current = false;
    stopCameraStream();
    setShowCameraModal(false);
    setCameraError(null);
  };

  const openSelfieCamera = async () => {
    setSelfieError(null);
    setCameraError(null);
    setCameraStreamReady(false);
    cameraModalOpenRef.current = true;
    setShowCameraModal(true);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live browser camera is unavailable on this device. Use "Choose / Native Camera" below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      if (!cameraModalOpenRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        if (videoRef.current.videoWidth > 0) {
          setCameraStreamReady(true);
        }
      }
    } catch (err: any) {
      if (!cameraModalOpenRef.current) return;
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access or use "Choose / Native Camera" below.'
          : err?.name === 'NotFoundError'
          ? 'No camera device detected. Use "Choose / Native Camera" below to upload a selfie.'
          : err?.message || 'Unable to start live camera. Use "Choose / Native Camera" below.';
      setCameraError(msg);
    }
  };

  const handleSnapSelfie = () => {
    if (!videoRef.current || !cameraStreamReady) {
      setCameraError('Camera stream is not ready yet. Please wait a moment or upload a photo.');
      return;
    }
    try {
      const { dataUrl, approxKb } = captureVideoFrameToDataUrl(videoRef.current);
      setSelfieDataUrl(dataUrl);
      setSelfieMeta({ approxKb });
      setSelfieError(null);
      closeCameraModal();
    } catch (err: any) {
      setCameraError(err?.message || 'Failed to capture selfie frame.');
    }
  };

  const handleSelfieFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSelfieError(null);
    setIsProcessingSelfie(true);
    try {
      const res = await processKycFile(file, false);
      setSelfieDataUrl(res.dataUrl);
      setSelfieMeta({ approxKb: res.approxKb });
      closeCameraModal();
    } catch (err: any) {
      setSelfieError(err?.message || 'Failed to process selfie image.');
    } finally {
      setIsProcessingSelfie(false);
    }
  };

  const handleIdProofFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIdProofError(null);
    setIsProcessingIdProof(true);
    try {
      const res = await processKycFile(file, true);
      setIdProofDataUrl(res.dataUrl);
      setIdProofMeta({ fileName: res.fileName, isPdf: res.isPdf, approxKb: res.approxKb });
    } catch (err: any) {
      setIdProofError(err?.message || 'Failed to process masked ID proof.');
    } finally {
      setIsProcessingIdProof(false);
    }
  };

  const currentLoanConfig = LoanPurposeLabels[loanPurpose];
  const calculatedEmi = calculateEMI(principalAmount, currentLoanConfig.defaultRate, tenureMonths);

  const resetOnboardingForm = () => {
    setFullName('');
    setPhone('');
    setDob('');
    setGender(Gender.FEMALE);
    setAddressLine('');
    setPincode('');
    setState('Karnataka');
    setAadhaarLast4('');
    setConsentGranted(false);
    setSelfieDataUrl('');
    setSelfieMeta(null);
    setSelfieError(null);
    setIdProofDataUrl('');
    setIdProofMeta(null);
    setIdProofError(null);
    setMatchedCif(null);
    setAgeQuick('');
    clearOnboardingDraft();
  };

  const handleCheckFieldCif = async () => {
    const clean = phone.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(clean)) {
      setFieldNotice({ type: 'error', message: 'Enter a valid 10-digit Indian mobile number (6-9) to check existing CIF.' });
      return;
    }
    setCifChecking(true);
    setFieldNotice(null);
    try {
      const res = await fetch(`/api/accounts/lookup?phone=${clean}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.success && data.found && data.customer) {
        const c = data.customer;
        setMatchedCif(c.cif_number || 'EXISTING');
        if (c.full_name) setFullName(c.full_name);
        if (c.dob) setDob(c.dob);
        if (c.gender && ['MALE', 'FEMALE', 'OTHER'].includes(c.gender)) setGender(c.gender as Gender);
        if (c.address_line) setAddressLine(c.address_line);
        if (c.pincode) setPincode(String(c.pincode).replace(/\D/g, '').slice(0, 6));
        if (c.state) setState(c.state);
        setFieldNotice({
          type: 'success',
          message: `Existing Customer CIF ${c.cif_number} loaded (${c.full_name}). Enter last 4 Aadhaar digits & loan terms to continue.`
        });
      } else {
        setMatchedCif(null);
        setFieldNotice({ type: 'info', message: 'No existing CIF found for this mobile number. Proceed with new onboarding.' });
      }
    } catch {
      setFieldNotice({ type: 'error', message: 'Unable to reach CIF lookup service right now. Continue offline or retry.' });
    } finally {
      setCifChecking(false);
    }
  };

  const handleQuickAgeChange = (rawAge: string) => {
    const digits = rawAge.replace(/\D/g, '').slice(0, 2);
    setAgeQuick(digits);
    const ageNum = parseInt(digits, 10);
    if (!Number.isNaN(ageNum) && ageNum >= 18 && ageNum <= 95) {
      const yr = new Date().getFullYear() - ageNum;
      setDob(`${yr}-01-01`);
    }
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFieldNotice(null);
    const trimmedName = fullName.trim();
    if (!/^[a-zA-Z\s.'-]{2,70}$/.test(trimmedName)) {
      setFieldNotice({ type: 'error', message: 'Customer Full Name must be 2 to 70 characters (letters, spaces, dots, apostrophes, hyphens only).' });
      return;
    }
    const cleanPhone = phone.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setFieldNotice({ type: 'error', message: 'Mobile number must be a valid 10-digit Indian mobile number starting with 6-9.' });
      return;
    }
    const cleanPincode = pincode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanPincode)) {
      setFieldNotice({ type: 'error', message: 'PIN Code must be exactly 6 digits.' });
      return;
    }
    const cleanAadhaarLast4 = aadhaarLast4.replace(/\D/g, '');
    if (!/^\d{4}$/.test(cleanAadhaarLast4)) {
      setFieldNotice({ type: 'error', message: 'UIDAI Compliance: Enter the exact last 4 digits of the Masked Aadhaar.' });
      return;
    }
    if (selfieError || idProofError) {
      setFieldNotice({ type: 'error', message: 'Please resolve the KYC selfie or masked ID proof upload error before submitting.' });
      return;
    }
    if (!consentGranted) {
      setFieldNotice({ type: 'error', message: 'DPDP Act statutory consent is required before submitting the application.' });
      return;
    }
    setIsSubmitting(true);

    let activeOfficer = '202015';
    try {
      const sess = localStorage.getItem('nbfc_staff_session');
      if (sess) {
        const parsed = JSON.parse(sess);
        if (parsed.staffNumber) activeOfficer = parsed.staffNumber;
      }
    } catch {}

    const payload = {
      borrowerName: trimmedName,
      phone: cleanPhone,
      dob: dob || undefined,
      gender,
      address: `${addressLine.trim()}, ${cleanPincode}`,
      pincode: cleanPincode,
      state: state.trim(),
      maskedAadhaar: `XXXX-XXXX-${cleanAadhaarLast4}`,
      selfieDataUrl: selfieDataUrl || undefined,
      idProofDataUrl: idProofDataUrl || undefined,
      idProofFileName: idProofMeta?.fileName || undefined,
      product: currentLoanConfig.title,
      principal: principalAmount,
      interestRate: currentLoanConfig.defaultRate,
      tenureMonths,
      branchCode: '2020',
      makerId: activeOfficer,
      emiAmount: calculatedEmi
    };

    // If offline, enqueue directly without network call
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const queued = enqueueLoanApplication(payload);
      if (queued.lastError) {
        setIsSubmitting(false);
        setFieldNotice({ type: 'error', message: `Offline Storage Error: ${queued.lastError}` });
        return;
      }
      resetOnboardingForm();
      clearOnboardingDraft(); setSubmitSuccess(true);
      setIsSubmitting(false);
      setOfflineQueue(getOfflineQueue());
      setFieldNotice({
        type: 'info',
        message: `Offline Mode: Application saved to rural offline queue (${queued.id}). It will auto-sync to CBS when network returns.`
      });
      return;
    }

    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_APPLICATION',
          ...payload
        })
      });

      let data: any = {};
      try {
        data = await res.json();
      } catch {
        data = { success: false, message: `Server returned HTTP ${res.status}` };
      }

      if (!res.ok || !data.success) {
        const errorMsg = data.message || `Server rejected application (HTTP ${res.status})`;
        // If explicit HTTP 4xx validation error, surface message to officer immediately so they can fix input
        if (res.status >= 400 && res.status < 500) {
          setFieldNotice({ type: 'error', message: `Application Validation Notice: ${errorMsg}. Please review input fields.` });
          setIsSubmitting(false);
          return;
        }

        // For 5xx or server-side transient failures, enqueue offline with explicit error attached
        const queued = enqueueLoanApplication(payload, errorMsg);
        if (queued.lastError?.startsWith('CRITICAL:')) {
          setIsSubmitting(false);
          setFieldNotice({ type: 'error', message: `Offline Storage Error: ${queued.lastError}` });
          return;
        }
        resetOnboardingForm();
        clearOnboardingDraft(); setSubmitSuccess(true);
        setIsSubmitting(false);
        setOfflineQueue(getOfflineQueue());
        setFieldNotice({
          type: 'info',
          message: `Server Error (${res.status}): ${errorMsg}. Application saved to offline queue (${queued.id}) for automatic retry.`
        });
        return;
      }

      resetOnboardingForm();
      setIsSubmitting(false);
      clearOnboardingDraft(); setSubmitSuccess(true);
      fetchOfficerApplications();
    } catch (err: any) {
      console.warn('Network error during application submission, saving offline:', err);
      const networkErrMsg = err?.message || 'Network disconnected';
      const queued = enqueueLoanApplication(payload, networkErrMsg);
      if (queued.lastError?.startsWith('CRITICAL:')) {
        setIsSubmitting(false);
        setFieldNotice({ type: 'error', message: `Offline Storage Error: ${queued.lastError}` });
        return;
      }
      resetOnboardingForm();
      setIsSubmitting(false);
      clearOnboardingDraft(); setSubmitSuccess(true);
      setOfflineQueue(getOfflineQueue());
      setFieldNotice({
        type: 'info',
        message: `Network disconnected: ${networkErrMsg}. Application safely stored in offline queue (${queued.id}) and will auto-sync upon reconnection.`
      });
    }
  };

  const handleSubmitCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (collSubmitting) return;
    if (!collAccountNo.trim()) {
      setFieldError('Please enter or select a valid 16-digit CBS Account Number.'); window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!Number.isFinite(collAmount) || collAmount <= 0) {
      setFieldError('Please enter a positive collection amount.'); window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    // Statutory Section 269ST cap on cash receipts
    if (collMode === 'CASH' && collAmount > 200000) {
      setFieldError('Statutory Violation: Cash receipts cannot exceed ₹2,00,000 under Section 269ST of the Income Tax Act.'); window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (collMode === 'UPI' && (!collUtr || collUtr.trim().length < 12)) {
      setFieldError('Statutory UPI Verification: Please enter the 12-digit bank UTR number for UPI collection.'); window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setFieldError('');
    setCollSubmitting(true);
    let activeOfficer = officerSession.staffNumber || '202015';

    const payload = {
      accountNumber: collAccountNo.trim(),
      borrowerName: collBorrowerName.trim() || 'Rural Borrower',
      amount: collAmount,
      mode: collMode,
      utr: collMode === 'UPI' ? collUtr.trim() : `CASH-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      officerStaffNumber: activeOfficer,
      notes: collNotes.trim()
    };

    // If offline, enqueue directly
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const receipt = enqueueCollectionReceipt(payload);
      clearCollectionDraft(); setActiveReceipt(receipt);
      setCollSubmitting(false);
      setOfflineQueue(getOfflineQueue());
      setCollAmount(4607);
      setCollUtr('');
      setCollNotes('');
      return;
    }

    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountNumber: payload.accountNumber,
          amount: payload.amount,
          txnType: 'CREDIT',
          mode: payload.mode,
          utrNumber: payload.utr,
          isPendingCash: payload.mode === 'CASH',
          remarks: `Doorstep rural collection by Staff #${payload.officerStaffNumber}. ${payload.notes || ''}`.trim(),
          notes: `Doorstep rural collection by Staff #${payload.officerStaffNumber}. ${payload.notes || ''}`.trim()
        })
      });

      let data: any = {};
      try {
        data = await res.json();
      } catch {
        data = { success: false, message: `Server returned HTTP ${res.status}` };
      }

      if (!res.ok || !data.success) {
        const errorMsg = data.message || `Server rejected collection (HTTP ${res.status})`;
        // If client error (4xx: account does not exist or validation error), surface to officer immediately
        if (res.status >= 400 && res.status < 500) {
          setFieldError(`Collection Error: ${errorMsg} — Please check the account number and amount.`); window.scrollTo({ top: 0, behavior: 'smooth' });
          setCollSubmitting(false);
          return;
        }

        // For server 5xx or transient issue, enqueue offline with explicit error
        const receipt = enqueueCollectionReceipt(payload, errorMsg);
        if (receipt.lastError?.startsWith('CRITICAL:')) {
          setCollSubmitting(false);
          setFieldError(`Offline Storage Error: ${receipt.lastError}`);
          return;
        }
        clearCollectionDraft(); setActiveReceipt(receipt);
        setCollSubmitting(false);
        setOfflineQueue(getOfflineQueue());
        setCollAmount(4607);
        setCollUtr('');
        setCollNotes('');
        setFieldError(`Server Error (${res.status}): ${errorMsg}. Collection receipt ${receipt.receiptNumber} safely saved offline.`);
        return;
      }

      // Online success: build immediate receipt view
      const receipt: QueuedCollectionReceipt = {
        id: `TXN-${data.transaction?.id || Date.now()}`,
        type: 'COLLECTION_RECEIPT',
        timestamp: new Date().toISOString(),
        status: 'SYNCED',
        retryCount: 0,
        receiptNumber: `REC-${Date.now().toString().slice(-8)}`,
        payload,
        syncedResult: {
          transactionId: data.transaction?.id || '',
          balanceAfter: data.transaction?.balance_after || 0
        }
      };

      clearCollectionDraft(); setActiveReceipt(receipt);
      setCollSubmitting(false);
      setCollAmount(4607);
      setCollUtr('');
      setCollNotes('');
      fetchOfficerApplications();
    } catch (err: any) {
      console.warn('Network error on collection, enqueuing offline:', err);
      const networkErrMsg = err?.message || 'Network disconnected';
      const receipt = enqueueCollectionReceipt(payload, networkErrMsg);
      if (receipt.lastError?.startsWith('CRITICAL:')) {
        setCollSubmitting(false);
        setFieldError(`Offline Storage Error: ${receipt.lastError}`);
        return;
      }
      clearCollectionDraft(); setActiveReceipt(receipt);
      setCollSubmitting(false);
      setOfflineQueue(getOfflineQueue());
      setCollAmount(4607);
      setCollUtr('');
      setCollNotes('');
      setFieldError(`Network disconnected (${networkErrMsg}). Collection receipt ${receipt.receiptNumber} safely saved in offline ledger.`);
    }
  };

  const handleOpenUpiQr = () => {
    if (!collAccountNo.trim()) {
      setFieldError('Please select or enter a borrower Account Number before generating a UPI QR.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const uri = generateUpiUri({
      vpa: instConfig.upiVpa || 'ggycollect@icici',
      payeeName: instConfig.upiPayeeName || instConfig.organizationName || 'GGY Finance Ltd',
      amount: collAmount || qrAmount,
      transactionRef: `UPI${Date.now().toString().slice(-8)}`,
      accountNumber: collAccountNo.trim()
    });
    setActiveUpiUri(uri);
    setShowQrModal(true);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Storage Quota Warning Banner */}
      {storageError && (
        <div className="bg-red-50 border-2 border-red-500 p-4 rounded-2xl flex items-start justify-between gap-3 text-red-950 shadow-sm animate-in fade-in">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-sm">Critical Offline Storage Alert</p>
              <p className="text-xs text-red-800 mt-0.5">{storageError}</p>
              <p className="text-[11px] text-red-700 mt-1">Please free up browser storage. Newly enqueued records may be lost on page reload if device storage is exhausted.</p>
            </div>
          </div>
          <button
            onClick={() => setStorageError(null)}
            className="text-xs font-bold text-red-700 hover:text-red-900 underline shrink-0 cursor-pointer"
          >
            Acknowledge
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-terracotta-600 bg-terracotta-50 px-2.5 py-1 rounded-full border border-terracotta-100 mb-2">
            <Smartphone className="w-3.5 h-3.5" />
            <span>Field Officer Mode • Maker Persona</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-forest-900">Doorstep Customer Onboarding</h2>
          <p className="text-xs text-forest-900/85 mt-0.5">Captures customer KYC with UIDAI Aadhaar masking & DPDP consent.</p>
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

      {/* Live Connectivity & Rural PWA Sync Bar */}
      <div className="bg-sandstone-50 px-5 py-3 rounded-2xl border border-clay flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          {isOnline ? (
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              <span>Online • CBS Cloud Active</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 bg-amber-50 px-3 py-1 rounded-full border border-amber-300">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>
              <WifiOff className="w-3.5 h-3.5 text-amber-600" />
              <span>Offline Mode • Rural Cache Active</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowQueueModal(true)}
            className="flex items-center gap-1.5 text-xs font-bold text-forest-900 bg-sandstone-200 hover:bg-sandstone-300 px-3 py-1 rounded-full border border-clay transition-all cursor-pointer"
          >
            <Database className="w-3.5 h-3.5 text-terracotta-600" />
            <span>Sync Queue ({offlineQueue.filter((q) => q.status === 'PENDING' || q.status === 'FAILED').length} Pending)</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {syncSummary && (
            <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200">
              {syncSummary}
            </span>
          )}
          <button
            type="button"
            onClick={handleSyncQueue}
            disabled={isSyncing || !isOnline || offlineQueue.filter((q) => q.status === 'PENDING' || q.status === 'FAILED').length === 0}
            className="px-3 py-1.5 bg-forest-800 hover:bg-forest-900 disabled:opacity-40 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-terracotta-400' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Cloud Now'}</span>
          </button>
        </div>
      </div>

      {/* Sub-Tab Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-clay pb-2">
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
          onClick={() => setActiveSubTab('COLLECTIONS')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 ${
            activeSubTab === 'COLLECTIONS'
              ? 'bg-forest-800 text-white shadow-xs'
              : 'text-forest-800 hover:bg-sandstone-200'
          }`}
        >
          <Receipt className="w-3.5 h-3.5 text-terracotta-400" />
          <span>Doorstep Collections &amp; Offline Ledger</span>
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
          <span>My Submissions &amp; 4-Eyes Status Tracker</span>
        </button>
      </div>

      {activeSubTab === 'TRACKER' && (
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
                <span className="text-[11px] font-mono text-forest-900/85">{liveApplications.length} Applications</span>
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
                <div className="p-8 text-center text-forest-900/80">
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
                        <span className={`inline-flex items-center gap-1 font-bold text-[11px] px-2 py-0.5 rounded-full ${
                          app.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800'
                            : (app.status === 'PENDING_APPROVAL' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-800')
                        }`}>
                          {app.status === 'ACTIVE' ? <CheckCircle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                          <span>{app.status === 'ACTIVE' ? 'Approved & Active' : (app.status === 'PENDING_APPROVAL' ? 'Pending Authorizer Review' : app.status)}</span>
                        </span>
                      </div>
                      <p className="font-bold text-forest-900 mt-1">{app.borrowerName} • {app.product}</p>
                      <p className="text-[11px] text-forest-900/85">
                        Sanction: ₹{app.principal.toLocaleString('en-IN')} • Submitted: {app.createdAt ? new Date(app.createdAt).toISOString().slice(0, 16).replace('T', ' ') : 'Today'}
                      </p>
                      <p className={`text-[11px] mt-0.5 ${app.status === 'ACTIVE' ? 'text-emerald-800' : 'text-amber-800'}`}>
                        {app.status === 'ACTIVE'
                          ? `Sanctioned by Authorizer: ${app.checkerName || 'Branch Manager'} (Disbursed via Core Banking Transfer)`
                          : `Authorizer Queue: ${app.checkerName || 'Branch Authorizer'} (Awaiting 4-Eyes KYC & Aadhaar audit)`}
                      </p>
                    </div>
                    <div className="text-right text-[11px] text-forest-900/80 font-medium">
                      KYC: <strong>{app.maskedAadhaar || 'Verified'}</strong>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'COLLECTIONS' && (
        <div className="space-y-6">
          <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs space-y-4">
            <div className="border-b border-clay/60 pb-3 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-terracotta-500" />
                  <span>Doorstep Loan Repayment Collection (Offline Ledger)</span>
                </h3>
                <p className="text-xs text-forest-900/85">
                  Record field cash or UPI collections in rural clusters with zero cellular connectivity. Issues immediate statutory digital receipts.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {isWebhookConfigured(gatewayConfig) && (
                  <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-full border border-emerald-300 flex items-center gap-1">
                    <Webhook className="w-3 h-3 text-emerald-700" />
                    <span>Webhook Live Dispatch</span>
                  </span>
                )}
                <span className="text-[11px] font-bold text-forest-800 bg-sandstone-200 px-3 py-1 rounded-full border border-clay">
                  Staff #{officerSession.staffNumber || '202015'} • Branch 2020
                </span>
              </div>
            </div>

            <form onSubmit={handleSubmitCollection} className="space-y-4">
              <DraftBanner hasRestoredDraft={hasCollectionDraft} lastSavedAt={collectionSavedAt} onClear={() => { setCollAccountNo(''); setCollBorrowerName(''); setCollAmount(4607); setCollUtr(''); setCollNotes(''); clearCollectionDraft(); }} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                {/* Account Number */}
                <div className="sm:col-span-2">
                  <label className="block font-bold text-forest-900 mb-1">
                    16-Digit CBS Account Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={collAccountNo}
                    onChange={(e) => setCollAccountNo(e.target.value.replace(/\D/g, ''))}
                    placeholder="e.g. 2020520000000010"
                    maxLength={16}
                    className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono font-bold focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                  />
                  {liveApplications.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-forest-900/80 font-semibold">Active Loans:</span>
                      {liveApplications.filter((a) => a.status === 'ACTIVE').slice(0, 3).map((acc) => (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => {
                            setCollAccountNo(acc.accountNumber);
                            setCollBorrowerName(acc.borrowerName || acc.customerName || 'Rural Borrower');
                            if (acc.emiAmount) setCollAmount(Number(acc.emiAmount));
                            setPreVisitSmsRef('');
                          }}
                          className="text-[11px] bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 px-2 py-0.5 rounded-md font-mono border border-clay transition-all cursor-pointer"
                        >
                          {acc.accountNumber} ({acc.borrowerName || acc.customerName || 'Borrower'})
                        </button>
                      ))}
                      {collAccountNo && (
                        <button
                          type="button"
                          disabled={sendingPreVisitSms}
                          onClick={handleSendPreVisitSms}
                          className="text-[11px] bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-0.5 rounded-md font-bold transition-all cursor-pointer disabled:opacity-50"
                        >
                          {sendingPreVisitSms ? 'Sending...' : preVisitSmsRef ? `Pre-Visit SMS Sent (${preVisitSmsRef})` : 'Send Pre-Visit SMS (KA 2025)'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Borrower Name */}
                <div>
                  <label className="block font-bold text-forest-900 mb-1">
                    Borrower Full Name
                  </label>
                  <input
                    type="text"
                    value={collBorrowerName}
                    onChange={(e) => setCollBorrowerName(e.target.value)}
                    placeholder="e.g. Anandi Devi Gowda"
                    className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                  />
                </div>

                {/* Amount */}
                <div>
                  <label className="block font-bold text-forest-900 mb-1">
                    Collection Amount (INR) *
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 text-forest-900/80 font-bold">₹</span>
                    <input
                      type="number"
                      required
                      min={1}
                      max={200000}
                      value={collAmount}
                      onChange={(e) => setCollAmount(Number(e.target.value))}
                      className="w-full pl-7 pr-3 p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono font-bold focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                    />
                  </div>
                  <div className="flex gap-1.5 mt-1.5">
                    {[4607, 5018, 5448].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setCollAmount(amt)}
                        className="text-[11px] bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 px-2 py-0.5 rounded-md font-mono border border-clay cursor-pointer"
                      >
                        ₹{amt.toLocaleString('en-IN')}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Payment Mode */}
                <div>
                  <label className="block font-bold text-forest-900 mb-1">
                    Payment Mode *
                  </label>
                  <select
                    value={collMode}
                    onChange={(e) => setCollMode(e.target.value as 'CASH' | 'UPI')}
                    className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-bold focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                  >
                    <option value="CASH">Cash Collection (Doorstep)</option>
                    <option value="UPI">UPI Transfer / Static QR</option>
                  </select>
                </div>

                {/* UPI UTR if UPI */}
                {collMode === 'UPI' && (
                  <div>
                    <label className="block font-bold text-forest-900 mb-1">
                      12-Digit Bank UPI Reference / UTR *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={12}
                      value={collUtr}
                      onChange={(e) => setCollUtr(e.target.value.replace(/\D/g, ''))}
                      placeholder="e.g. 431289123456"
                      className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono font-bold focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                    />
                  </div>
                )}

                {/* Notes */}
                <div className="sm:col-span-2">
                  <label className="block font-bold text-forest-900 mb-1">
                    Field Notes (Cluster / Village Landmark)
                  </label>
                  <input
                    type="text"
                    value={collNotes}
                    onChange={(e) => setCollNotes(e.target.value)}
                    placeholder="e.g. Collected at Maddur milk cooperative society"
                    className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
                  />
                </div>
              </div>

              {/* Statutory Note */}
              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                <Shield className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Income Tax Act Sec 269ST &amp; RBI Compliance:</strong> Cash receipts are strictly limited to ₹2,00,000 per borrower per day. Receipts recorded offline are cryptographically tagged and queued for reconciliation.
                </span>
              </div>

              <button
                type="submit"
                disabled={collSubmitting}
                className="w-full py-3 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50"
              >
                {collSubmitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-terracotta-400" />
                    <span>Recording Doorstep Repayment...</span>
                  </>
                ) : (
                  <>
                    <Receipt className="w-4 h-4 text-terracotta-400" />
                    <span>Record Doorstep Collection &amp; Issue Receipt</span>
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Offline & Queued Collections Table */}
          <div className="bg-sandstone-50 rounded-3xl border border-clay shadow-xs overflow-hidden">
            <div className="p-4 border-b border-clay bg-sandstone-200/60 font-bold text-xs text-forest-900 flex justify-between items-center">
              <span className="flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-terracotta-600" />
                <span>Recent Field Collections on this Device</span>
              </span>
              <span className="text-[11px] font-mono text-forest-900/85">
                {offlineQueue.filter((q) => q.type === 'COLLECTION_RECEIPT').length} Collections Logged
              </span>
            </div>

            <div className="divide-y divide-clay/40 text-xs">
              {offlineQueue.filter((q) => q.type === 'COLLECTION_RECEIPT').length === 0 ? (
                <div className="p-6 text-center text-forest-900/80">
                  <p className="font-bold text-forest-900">No Offline Collections Stored</p>
                  <p className="mt-1">Doorstep repayments logged while offline will appear here and sync to CBS automatically.</p>
                </div>
              ) : (
                offlineQueue
                  .filter((q): q is QueuedCollectionReceipt => q.type === 'COLLECTION_RECEIPT')
                  .map((item) => (
                    <div key={item.id} className="p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 hover:bg-sandstone-100/50">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-forest-900">{item.receiptNumber}</span>
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            item.status === 'SYNCED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.status === 'SYNCING'
                              ? 'bg-blue-100 text-blue-800 animate-pulse'
                              : 'bg-amber-100 text-amber-800'
                          }`}>
                            {item.status}
                          </span>
                          <span className="text-[11px] font-bold uppercase bg-sandstone-200 px-2 py-0.5 rounded text-forest-800">
                            {item.payload.mode}
                          </span>
                        </div>
                        <p className="text-[11px] text-forest-900/85 mt-1">
                          Account: <span className="font-mono font-bold">{item.payload.accountNumber}</span> • Borrower: <strong>{item.payload.borrowerName}</strong>
                        </p>
                      </div>
                      <div className="text-right">
                        <div className="text-sm font-bold text-terracotta-600">
                          ₹{item.payload.amount.toLocaleString('en-IN')}
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveReceipt(item)}
                          className="mt-1 text-[11px] text-forest-800 underline font-semibold hover:text-forest-900 cursor-pointer"
                        >
                          View Receipt
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {fieldError && (<div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs font-bold text-red-700 flex items-center justify-between"><span>{fieldError}</span><button type="button" onClick={() => setFieldError('')} aria-label="Dismiss error"><X className="w-4 h-4" /></button></div>)}
      {activeSubTab === 'ONBOARDING' && (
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
        <DraftBanner hasRestoredDraft={hasOnboardingDraft} lastSavedAt={onboardingSavedAt} onClear={() => { resetOnboardingForm(); setFieldNotice({ type: 'info', message: 'Onboarding form cleared.' }); }} />
        {fieldNotice && (
          <div
            className={`p-3.5 rounded-2xl border text-xs flex items-start justify-between gap-3 ${
              fieldNotice.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : fieldNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <span className="font-semibold">{fieldNotice.message}</span>
            <button
              type="button"
              onClick={() => setFieldNotice(null)}
              className="p-0.5 rounded hover:bg-black/5 shrink-0 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div className="border-b border-clay/60 pb-4">
          <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-terracotta-500" />
            <span>{lang === 'kn' ? '1. ಗ್ರಾಹಕರ ವೈಯಕ್ತಿಕ ವಿವರ (Customer Profile)' : '1. Customer Personal Profile'}</span>
          </h3>
          <p className="text-xs text-forest-900/85">Legal identification as per Indian KYC Master Directions.</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-bold text-forest-900 mb-1">Customer Full Name (as per Govt ID)</label>
            <input
              type="text"
              required
              maxLength={70}
              value={fullName}
              onChange={(e) => setFullName(e.target.value.replace(/[^a-zA-Z\s.'-]/g, ''))}
              placeholder="e.g. Smt. Renukamma Siddaramaiah"
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">
              {lang === 'kn' ? 'ಮೊಬೈಲ್ ಸಂಖ್ಯೆ (Mobile 10-Digit)' : 'Mobile Number (Indian 10-Digit)'}
            </label>
            <div className="flex gap-2">
              <input
                type="tel"
                required
                maxLength={10}
                pattern="[6-9][0-9]{9}"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value.replace(/\D/g, '').slice(0, 10));
                  setMatchedCif(null);
                }}
                placeholder="9845012345"
                className="flex-1 p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono focus:ring-2 focus:ring-terracotta-500 outline-hidden"
              />
              <button
                type="button"
                onClick={handleCheckFieldCif}
                disabled={cifChecking || !isOnline}
                title="Auto-fill returning customer by mobile number"
                className="px-3 py-2 rounded-xl bg-forest-800 hover:bg-forest-900 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{cifChecking ? 'Checking...' : 'Check CIF'}</span>
              </button>
            </div>
            {matchedCif && (
              <p className="text-[11px] font-semibold text-emerald-700 mt-1">
                ✓ Linked to existing CIF: {matchedCif}
              </p>
            )}
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">
              {lang === 'kn' ? 'ಜನ್ಮ ದಿನಾಂಕ / ವಯಸ್ಸು (Date of Birth)' : 'Date of Birth (or Quick Age)'}
            </label>
            <div className="flex gap-2">
              <input
                type="date"
                required
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="flex-1 p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={ageQuick}
                onChange={(e) => handleQuickAgeChange(e.target.value)}
                placeholder="Age"
                title="Type age (18-95) to auto-fill birth year"
                className="w-16 p-2.5 bg-sandstone-100 border border-clay rounded-xl text-center font-mono text-forest-900 focus:ring-2 focus:ring-terracotta-500 outline-hidden"
              />
            </div>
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
              pattern="[0-9]{6}"
              value={pincode}
              onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="571428"
              className="w-full p-2.5 bg-sandstone-100 border border-clay rounded-xl text-forest-900 font-mono focus:ring-2 focus:ring-terracotta-500 outline-hidden"
            />
          </div>

          <div>
            <label className="block font-bold text-forest-900 mb-1">State</label>
            <input
              type="text"
              required
              maxLength={60}
              value={state}
              onChange={(e) => setState(e.target.value.replace(/[<>{}]/g, ''))}
              placeholder="Karnataka"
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
            <p className="text-xs text-forest-900/85">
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

          {/* Live KYC Selfie & Masked ID Proof Capture */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            {/* Capture Live Customer Selfie */}
            <div className="border-2 border-dashed border-clay rounded-2xl p-4 text-center bg-sandstone-100/50 hover:bg-sandstone-100 transition-all flex flex-col justify-between">
              <input
                ref={selfieFileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="user"
                onChange={handleSelfieFileSelected}
                className="hidden"
              />
              {selfieDataUrl ? (
                <div className="space-y-2">
                  <img
                    src={selfieDataUrl}
                    alt="Captured customer selfie preview"
                    className="w-24 h-24 object-cover rounded-2xl mx-auto border border-emerald-300 shadow-xs"
                  />
                  <p className="text-xs font-bold text-emerald-800">Customer Selfie Captured</p>
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Ready for AES-256-GCM vault ({selfieMeta?.approxKb ?? 0} KB)
                  </p>
                  <div className="flex justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={openSelfieCamera}
                      className="px-2.5 py-1 rounded-lg bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 text-[11px] font-bold cursor-pointer"
                    >
                      Retake
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelfieDataUrl('');
                        setSelfieMeta(null);
                        setSelfieError(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <button
                    type="button"
                    onClick={openSelfieCamera}
                    disabled={isProcessingSelfie}
                    className="w-full cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-6 h-6 text-terracotta-500 mx-auto mb-2" />
                    <p className="text-xs font-bold text-forest-900">
                      {isProcessingSelfie ? 'Processing Selfie...' : 'Capture Live Customer Selfie'}
                    </p>
                    <p className="text-[11px] text-forest-900/80 mt-0.5">Will be AES-256-GCM encrypted in vault</p>
                    <span className="inline-block mt-2 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      ✓ Open Field Camera
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => selfieFileInputRef.current?.click()}
                    disabled={isProcessingSelfie}
                    className="mt-2 block mx-auto text-[11px] font-semibold text-forest-800 underline hover:text-terracotta-600 cursor-pointer"
                  >
                    Or upload selfie photo
                  </button>
                </div>
              )}
              {selfieError && (
                <p className="mt-2 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                  {selfieError}
                </p>
              )}
            </div>

            {/* Scan Masked ID Proof */}
            <div className="border-2 border-dashed border-clay rounded-2xl p-4 text-center bg-sandstone-100/50 hover:bg-sandstone-100 transition-all flex flex-col justify-between">
              <input
                ref={idProofFileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                capture="environment"
                onChange={handleIdProofFileSelected}
                className="hidden"
              />
              {idProofDataUrl ? (
                <div className="space-y-2">
                  {idProofMeta?.isPdf ? (
                    <div className="w-24 h-24 rounded-2xl mx-auto border border-emerald-300 bg-emerald-50 flex flex-col items-center justify-center p-2">
                      <FileCheck2 className="w-8 h-8 text-emerald-700" />
                      <span className="text-[11px] font-bold text-emerald-800 mt-1">PDF Attached</span>
                    </div>
                  ) : (
                    <img
                      src={idProofDataUrl}
                      alt="Scanned masked ID proof preview"
                      className="w-32 h-24 object-cover rounded-2xl mx-auto border border-emerald-300 shadow-xs"
                    />
                  )}
                  <p className="text-xs font-bold text-emerald-800 truncate px-2">
                    {idProofMeta?.fileName || 'Masked ID Proof Attached'}
                  </p>
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Ready for AES-256-GCM vault ({idProofMeta?.approxKb ?? 0} KB)
                  </p>
                  <div className="flex justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => idProofFileInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 text-[11px] font-bold cursor-pointer"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIdProofDataUrl('');
                        setIdProofMeta(null);
                        setIdProofError(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => idProofFileInputRef.current?.click()}
                  disabled={isProcessingIdProof}
                  className="w-full cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-6 h-6 text-terracotta-500 mx-auto mb-2" />
                  <p className="text-xs font-bold text-forest-900">
                    {isProcessingIdProof ? 'Processing ID Proof...' : 'Scan Masked ID Proof'}
                  </p>
                  <p className="text-[11px] text-forest-900/80 mt-0.5">Aadhaar card / Voter ID / Ration card (JPG, PNG, PDF)</p>
                  <span className="inline-block mt-2 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                    ✓ Scan / Upload Document
                  </span>
                </button>
              )}
              {idProofError && (
                <p className="mt-2 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                  {idProofError}
                </p>
              )}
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
            <p className="text-xs text-forest-900/85">Select the intended rural livelihood purpose and amount.</p>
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
                min="10000"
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
              <p className="text-2xl font-bold text-white">₹{calculatedEmi.toLocaleString('en-IN')} <span className="text-xs font-normal text-sandstone-300">/ month</span></p>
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

        <div className="flex flex-col sm:flex-row gap-3">
          <button type="button" onClick={() => { resetOnboardingForm(); setFieldNotice({ type: 'info', message: 'Form cleared.' }); }} className="sm:w-40 py-3.5 border border-clay bg-white hover:bg-sandstone-100 text-forest-900 font-bold rounded-2xl text-xs cursor-pointer">Clear Form</button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="flex-1 py-3.5 bg-forest-800 hover:bg-forest-900 text-sandstone-50 font-bold rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 text-sm disabled:opacity-50"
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
        </div>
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

            <h4 className="font-bold text-lg text-forest-900">Scan to Repay via UPI</h4>
            <p className="text-xs text-forest-900/85">
              Dynamic NPCI Universal QR for PhonePe, GPay, Paytm, or BHIM.
            </p>

            <div className="p-3 bg-sandstone-100 rounded-xl border border-clay">
              <div className="text-xs text-forest-900/85">Repayment Amount:</div>
              <div className="text-2xl font-bold text-terracotta-600">₹{(collAmount || qrAmount).toLocaleString('en-IN')}</div>
              <div className="text-[11px] text-forest-900/80 mt-1">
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
                <p className="text-xs font-bold text-forest-900">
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

      {/* Statutory Digital Receipt Modal */}
      {activeReceipt && (
        <div className="fixed inset-0 bg-forest-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-sandstone-50 max-w-md w-full rounded-3xl p-6 border border-clay shadow-2xl space-y-4 text-center">
            <div className="flex justify-between items-center border-b border-clay/60 pb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-forest-800 flex items-center gap-1.5">
                <Receipt className="w-3.5 h-3.5 text-terracotta-600" />
                <span>Statutory Repayment Receipt</span>
              </span>
              <button
                onClick={() => setActiveReceipt(null)}
                className="text-forest-800 hover:text-terracotta-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="w-12 h-12 bg-emerald-100 rounded-full flex items-center justify-center mx-auto text-emerald-700">
              <CheckCircle className="w-6 h-6" />
            </div>

            <div>
              <span className="text-xs text-forest-900/85 block">Amount Collected</span>
              <div className="text-3xl font-bold text-forest-900 mt-0.5">
                ₹{activeReceipt.payload.amount.toLocaleString('en-IN')}
              </div>
              <div className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full border border-clay bg-sandstone-200">
                <span className={`w-2 h-2 rounded-full ${activeReceipt.status === 'SYNCED' ? 'bg-emerald-500' : 'bg-amber-500'}`}></span>
                <span>{activeReceipt.status === 'SYNCED' ? 'Live Settled to CBS Ledger' : 'Stored in Rural Offline Queue'}</span>
              </div>
            </div>

            <div className="bg-sandstone-100 p-4 rounded-2xl border border-clay text-left space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-forest-900/80 font-semibold">Receipt Number:</span>
                <span className="font-mono font-bold text-forest-900">{activeReceipt.receiptNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-forest-900/80 font-semibold">Account Number:</span>
                <span className="font-mono font-bold text-forest-900">{activeReceipt.payload.accountNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-forest-900/80 font-semibold">Borrower Name:</span>
                <span className="font-bold text-forest-900">{activeReceipt.payload.borrowerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-forest-900/80 font-semibold">Payment Mode:</span>
                <span className="font-bold uppercase text-forest-900">
                  {activeReceipt.payload.mode} {activeReceipt.payload.utr ? `(UTR: ${activeReceipt.payload.utr})` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-forest-900/80 font-semibold">Field Officer:</span>
                <span className="font-bold text-forest-900">Staff #{activeReceipt.payload.officerStaffNumber}</span>
              </div>
            </div>

            {/* DLT SMS Copy Box (Conditionally Visible if SMS / WhatsApp Configured) */}
            {isAnyCommunicationConfigured(gatewayConfig) && (
              <div className="p-3 bg-white rounded-xl border border-clay text-left">
                <span className="text-[11px] font-bold uppercase text-forest-900/80 block mb-1">
                  TRAI DLT Notice Transcript ({gatewayConfig.sms.senderHeader || 'GGYFIN'})
                </span>
                <p className="text-[11px] font-mono text-forest-900 bg-sandstone-50 p-2 rounded-lg select-all border border-clay/60">
                  {generateOfflineReceiptText(activeReceipt)}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                      navigator.clipboard.writeText(generateOfflineReceiptText(activeReceipt));
                      setCopiedReceiptText(true);
                      setTimeout(() => setCopiedReceiptText(false), 2500);
                    }
                  }}
                  className="mt-2 w-full py-1.5 bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer border border-clay"
                >
                  {copiedReceiptText ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedReceiptText ? 'Receipt Text Copied!' : 'Copy Receipt SMS / WhatsApp Text'}</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setActiveReceipt(null)}
              className="w-full py-2.5 bg-forest-800 text-white rounded-xl text-xs font-bold hover:bg-forest-900 cursor-pointer shadow-sm"
            >
              Close Receipt
            </button>
          </div>
        </div>
      )}

      {/* Rural Offline Sync Queue Review Modal */}
      {showQueueModal && (
        <div className="fixed inset-0 bg-forest-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-sandstone-50 max-w-xl w-full rounded-3xl p-6 border border-clay shadow-2xl space-y-4">
            <div className="flex justify-between items-start border-b border-clay/60 pb-3">
              <div>
                <h3 className="font-bold text-base text-forest-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-terracotta-600" />
                  <span>Rural Field Offline Sync Queue</span>
                </h3>
                <p className="text-xs text-forest-900/85 mt-0.5">
                  Items stored in device storage while offline. Auto-synchronizes with CBS cloud upon reconnection.
                </p>
              </div>
              <button
                onClick={() => setShowQueueModal(false)}
                className="p-1.5 rounded-full hover:bg-sandstone-200 text-forest-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Queue Counter Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center text-xs">
              <div className="p-2.5 bg-sandstone-100 rounded-xl border border-clay">
                <span className="text-[11px] text-forest-900/80 font-semibold uppercase block">Total Items</span>
                <span className="text-base font-bold text-forest-900">{offlineQueue.length}</span>
              </div>
              <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-200">
                <span className="text-[11px] text-amber-800/60 font-semibold uppercase block">Pending</span>
                <span className="text-base font-bold text-amber-800">
                  {offlineQueue.filter((q) => q.status === 'PENDING' || q.status === 'FAILED').length}
                </span>
              </div>
              <div className="p-2.5 bg-emerald-50 rounded-xl border border-emerald-200">
                <span className="text-[11px] text-emerald-800/60 font-semibold uppercase block">Synced</span>
                <span className="text-base font-bold text-emerald-800">
                  {offlineQueue.filter((q) => q.status === 'SYNCED').length}
                </span>
              </div>
            </div>

            {/* Queue Items List */}
            <div className="max-h-60 overflow-y-auto divide-y divide-clay/40 bg-sandstone-100/50 rounded-2xl border border-clay">
              {offlineQueue.length === 0 ? (
                <div className="p-8 text-center text-forest-900/80 text-xs">
                  <p className="font-bold text-forest-900">Offline Queue is Clean</p>
                  <p className="mt-1">Zero pending items. All field applications and collections are synchronized with the cloud CBS.</p>
                </div>
              ) : (
                offlineQueue.map((item) => (
                  <div key={item.id} className="p-3 text-xs flex justify-between items-center hover:bg-sandstone-100">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-forest-900">{item.id}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          item.status === 'SYNCED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : item.status === 'SYNCING'
                            ? 'bg-blue-100 text-blue-800 animate-pulse'
                            : 'bg-amber-100 text-amber-800'
                        }`}>
                          {item.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-forest-900/85 mt-0.5">
                        {item.type === 'LOAN_APPLICATION'
                          ? `Loan: ${item.payload.borrowerName} • ₹${item.payload.principal.toLocaleString('en-IN')}`
                          : `Collection: ${item.payload.accountNumber} • ₹${item.payload.amount.toLocaleString('en-IN')} (${item.payload.mode})`}
                      </p>
                      {item.lastError && (
                        <p className="text-[11px] text-red-600 font-medium mt-0.5">Error: {item.lastError}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        removeOfflineItem(item.id);
                        setOfflineQueue(getOfflineQueue());
                      }}
                      className="text-[11px] text-terracotta-600 hover:text-terracotta-800 underline font-semibold cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-clay">
              <button
                type="button"
                onClick={() => {
                  clearSyncedItems();
                  setOfflineQueue(getOfflineQueue());
                }}
                className="text-xs text-forest-900/85 hover:text-forest-900 underline font-semibold cursor-pointer"
              >
                Clear Synced Records
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowQueueModal(false)}
                  className="px-4 py-2 bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleSyncQueue}
                  disabled={isSyncing || !isOnline || offlineQueue.filter((q) => q.status === 'PENDING' || q.status === 'FAILED').length === 0}
                  className="px-4 py-2 bg-forest-800 hover:bg-forest-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-terracotta-400' : ''}`} />
                  <span>{isSyncing ? 'Syncing...' : 'Sync Pending Items'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Live Selfie Camera Modal */}
      {showCameraModal && (
        <div className="fixed inset-0 bg-forest-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-sandstone-50 rounded-3xl p-5 max-w-md w-full border border-clay shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-clay/60 pb-3">
              <div className="flex items-center gap-2">
                <Camera className="w-5 h-5 text-terracotta-600" />
                <h3 className="font-bold text-sm text-forest-900">Capture Live Customer Selfie</h3>
              </div>
              <button
                type="button"
                onClick={closeCameraModal}
                className="p-1.5 rounded-xl bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 cursor-pointer"
                aria-label="Close camera modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {cameraError ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                <p className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Camera Access Notice</span>
                </p>
                <p>{cameraError}</p>
              </div>
            ) : (
              <div className="relative rounded-2xl overflow-hidden bg-forest-950 aspect-video flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={() => {
                    if (videoRef.current && videoRef.current.videoWidth > 0) {
                      setCameraStreamReady(true);
                    }
                  }}
                  className="w-full h-full object-cover"
                />
                {!cameraStreamReady && (
                  <div className="absolute inset-0 flex items-center justify-center text-xs text-sandstone-200 font-semibold">
                    Starting camera preview...
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-between items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => selfieFileInputRef.current?.click()}
                className="px-3 py-2 rounded-xl border border-clay bg-sandstone-100 hover:bg-sandstone-200 text-forest-900 text-xs font-bold cursor-pointer"
              >
                Choose / Native Camera
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={closeCameraModal}
                  className="px-3 py-2 rounded-xl bg-sandstone-200 hover:bg-sandstone-300 text-forest-900 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSnapSelfie}
                  disabled={!cameraStreamReady || !!cameraError}
                  className="px-4 py-2 rounded-xl bg-forest-800 hover:bg-forest-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Camera className="w-4 h-4 text-terracotta-400" />
                  <span>Snap Photo</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
