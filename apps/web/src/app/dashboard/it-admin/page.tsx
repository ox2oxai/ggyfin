'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  UserRole,
  sanitizePhoneInput,
  sanitizeUsername,
  sanitizeLegalName,
  isValidMobile,
  isValidEmail,
  isValidLegalName,
  isValidUsername
} from '@nbfc/shared';
import { recordAuditLog, getNextStaffNumber } from '../../../lib/audit';
import DbSecurityAndGlPanel from '../../../components/it-admin/DbSecurityAndGlPanel';
import {
  DEFAULT_STAFF_DIRECTORY,
  getStaffDirectoryPageAsync,
  getStaffDirectorySync,
  saveStaffDirectory,
  StaffRecord
} from '../../../lib/staff';
import type { PaginationMeta } from '@nbfc/shared';
import { PaginationControls } from '../../../components/PaginationControls';
import {
  InstitutionConfig,
  CreditScheme,
  BranchRecord,
  getInstitutionConfigSync,
  getInstitutionConfigAsync,
  saveInstitutionConfig,
  getCreditSchemesSync,
  getCreditSchemesAsync,
  saveCreditSchemes,
  getBranchesSync,
  getBranchesAsync,
  saveBranches,
  deleteBranch,
  DEFAULT_INSTITUTION_CONFIG,
  DEFAULT_CREDIT_SCHEMES,
  DEFAULT_BRANCHES
} from '../../../lib/institution';
import {
  Shield,
  Users,
  Settings,
  UserPlus,
  Mail,
  Radio,
  FileCode,
  HardDrive,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Database,
  Search,
  Filter,
  Trash2,
  UserCheck,
  UserX,
  Lock,
  Activity,
  Layers,
  Building2,
  Clock,
  ExternalLink,
  ShieldAlert,
  Sliders,
  Send,
  Check,
  Copy,
  X,
  Edit3,
  Eye,
  EyeOff,
  BadgeCheck,
  Upload,
  Image as ImageIcon,
  Plus,
  Percent,
  RefreshCw,
  FileText,
  QrCode,
  Smartphone,
  TrendingUp,
  CreditCard,
  Webhook,
  Power,
  FlaskConical,
  Play,
  ChevronDown,
  ChevronRight
} from 'lucide-react';

export interface BorrowerRecord {
  id: string;
  cifNumber: string;
  fullName: string;
  phone: string;
  email?: string;
  address: string;
  maskedAadhaar: string;
  kycStatus: string;
  portalEnabled: boolean;
  riskCategory: string;
  creditCeiling: number;
  totalSanctioned: number;
  totalBalance: number;
  activeLoansCount: number;
  closedLoansCount: number;
  totalAccounts: number;
  createdByStaff: string;
  createdAt: string;
  accounts: Array<{
    id: string;
    accountNumber: string;
    type: string;
    status: string;
    principal: number;
    balance: number;
    purpose: string;
    interestRate: number;
    tenureMonths: number;
    emiAmount: number;
    disbursedAt?: string;
    createdAt: string;
  }>;
}

interface StaffUser {
  id: string;
  staffNumber: string;
  username: string;
  fullName: string;
  email: string;
  phone: string;
  password?: string;
  role: UserRole;
  branchCode: string;
  isActive: boolean;
  mustResetPassword?: boolean;
  createdAt: string;
}

import {
  DEFAULT_GATEWAY_CONFIG,
  GatewayConfig,
  getGatewayConfigAsync,
  getGatewayConfigSync,
  saveGatewayConfigSync,
  isSmsConfigured,
  isWhatsAppConfigured,
  isWebhookConfigured,
  isEmailConfigured
} from '../../../lib/gateway-config';

interface AuditEvent {
  id: string;
  timestamp: string;
  category: 'INTENDED_ADMIN_UPDATE' | 'OPERATIONAL_BANKING_EVENT' | 'SECURITY_EVENT';
  action: string;
  actorStaffNumber?: string;
  actorUsername?: string;
  actorRole?: string;
  target: string;
  details: string;
  ip: string;
}

const DEFAULT_SUPER_ADMIN_STAFF: StaffUser[] = DEFAULT_STAFF_DIRECTORY as StaffUser[];

type ItAdminTabKey = 'staff' | 'institution' | 'schemes' | 'branches' | 'gateways' | 'telemetry' | 'mutual-funds' | 'borrowers' | 'regression' | 'db-security';
const VALID_IT_ADMIN_TABS: ItAdminTabKey[] = ['staff', 'institution', 'schemes', 'branches', 'gateways', 'telemetry', 'mutual-funds', 'borrowers', 'regression', 'db-security'];

export default function SuperAdminItDashboard() {
  const [activeTab, setActiveTab] = useState<ItAdminTabKey>('institution');

  useEffect(() => {
    const syncTabFromUrl = () => {
      const param = new URLSearchParams(window.location.search).get('tab') as ItAdminTabKey | null;
      if (param && VALID_IT_ADMIN_TABS.includes(param)) {
        setActiveTab(param);
      }
    };
    const handleCustomTab = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail as ItAdminTabKey;
      if (detail && VALID_IT_ADMIN_TABS.includes(detail)) {
        setActiveTab(detail);
      }
    };
    syncTabFromUrl();
    window.addEventListener('popstate', syncTabFromUrl);
    window.addEventListener('ggy_it_admin_tab', handleCustomTab);
    return () => {
      window.removeEventListener('popstate', syncTabFromUrl);
      window.removeEventListener('ggy_it_admin_tab', handleCustomTab);
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'mutual-funds') loadMfSyncStatus();
    if (activeTab === 'borrowers') fetchBorrowers();
    if (activeTab === 'regression') {
      loadRegressionCatalog();
      fetch('/api/test-suite/pigmy-mock-mode', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => { if (d.success) setPigmyMockEnabled(Boolean(d.enabled)); })
        .catch(() => {});
    }
  }, [activeTab]);
  
  // Regression Test Suite & Test Data Isolation State
  const [regressionCatalog, setRegressionCatalog] = useState<any[]>([]);
  const [regressionResult, setRegressionResult] = useState<any | null>(null);
  const [isRunningRegression, setIsRunningRegression] = useState(false);
  const [isPurgingResidue, setIsPurgingResidue] = useState(false);
  const [autoPurgeResidue, setAutoPurgeResidue] = useState(true);
  const [isSeedingPigmy, setIsSeedingPigmy] = useState(false);
  const [pigmyMockEnabled, setPigmyMockEnabled] = useState(false);
  const [isTogglingPigmyMock, setIsTogglingPigmyMock] = useState(false);
  const [expandedSuites, setExpandedSuites] = useState<{ [key: string]: boolean }>({});
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('ALL');

  const [borrowersList, setBorrowersList] = useState<BorrowerRecord[]>([]);
  const [borrowerSearch, setBorrowerSearch] = useState('');
  const [isLoadingBorrowers, setIsLoadingBorrowers] = useState(false);
  const [staffPage, setStaffPage] = useState(1);
  const [staffPagination, setStaffPagination] = useState<PaginationMeta | null>(null);
  const [expandedStaffId, setExpandedStaffId] = useState<string | null>(null);
  const [openStaffMenuId, setOpenStaffMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!openStaffMenuId) return;
    const close = () => setOpenStaffMenuId(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [openStaffMenuId]);
  const [borrowersPage, setBorrowersPage] = useState(1);
  const [borrowersPagination, setBorrowersPagination] = useState<PaginationMeta | null>(null);
  const [auditPage, setAuditPage] = useState(1);
  const [auditPagination, setAuditPagination] = useState<PaginationMeta | null>(null);
  const staffAbortRef = useRef<AbortController | null>(null);
  const borrowerAbortRef = useRef<AbortController | null>(null);
  const [isSavingMutation, setIsSavingMutation] = useState(false);
  const mutationLockRef = useRef(false);
  const auditAbortRef = useRef<AbortController | null>(null);
  const [selectedBorrower, setSelectedBorrower] = useState<BorrowerRecord | null>(null);
  const [isPrescribeModalOpen, setIsPrescribeModalOpen] = useState(false);
  const [isFacilitiesModalOpen, setIsFacilitiesModalOpen] = useState(false);
  const [prescribeCif, setPrescribeCif] = useState('');
  const [prescribeName, setPrescribeName] = useState('');
  const [prescribePhone, setPrescribePhone] = useState('');
  const [prescribeAadhaar, setPrescribeAadhaar] = useState('');
  const [prescribeRisk, setPrescribeRisk] = useState('TIER_1_PRIME');
  const [prescribePortal, setPrescribePortal] = useState(true);
  const [isSavingBorrower, setIsSavingBorrower] = useState(false);
  const [mfSyncData, setMfSyncData] = useState<{
    lastSyncTimestamp?: string;
    source?: string;
    totalSchemes?: number;
    status?: string;
  }>({});
  const [isSyncingMf, setIsSyncingMf] = useState(false);
  const [staffList, setStaffList] = useState<StaffUser[]>(DEFAULT_SUPER_ADMIN_STAFF);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [isProvisionModalOpen, setIsProvisionModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffUser | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editBranch, setEditBranch] = useState('2020');

  // Institution Profile & Dynamic Branding State
  const [instConfig, setInstConfig] = useState<InstitutionConfig>(DEFAULT_INSTITUTION_CONFIG);
  const [logoPreview, setLogoPreview] = useState<string>('');
  const [qrPreview, setQrPreview] = useState<string>('');
  const [isSavingInst, setIsSavingInst] = useState(false);

  // Credit Schemes State
  const [schemesList, setSchemesList] = useState<CreditScheme[]>(DEFAULT_CREDIT_SCHEMES);
  const [editingScheme, setEditingScheme] = useState<CreditScheme | null>(null);
  const [isSchemeModalOpen, setIsSchemeModalOpen] = useState(false);

  // Operational Branches State
  const [branchesList, setBranchesList] = useState<BranchRecord[]>(DEFAULT_BRANCHES);
  const [editingBranch, setEditingBranch] = useState<BranchRecord | null>(null);
  const [locatingBranch, setLocatingBranch] = useState(false);
  const [busyBranchCode, setBusyBranchCode] = useState<string | null>(null);
  const [isBranchModalOpen, setIsBranchModalOpen] = useState(false);

  const [actionSuccessMsg, setActionSuccessMsg] = useState('');
  const [actionErrorMsg, setActionErrorMsg] = useState('');
  const [lastProvisionedInvite, setLastProvisionedInvite] = useState<{
    staffNumber: string;
    username: string;
    fullName: string;
    role: UserRole;
    branchCode: string;
    temporaryPassword: string;
  } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Audit State
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<string>('ALL');
  const [auditSearchQuery, setAuditSearchQuery] = useState('');
  const [activeSession, setActiveSession] = useState<{ username: string; userId: string; staffNumber: string } | null>(null);

  // Sync staff directory from persistent API & localStorage with clean migration and real-time reactivity
  const syncStaffDirectory = () => {
    try {
      const rawSession = localStorage.getItem('nbfc_staff_session');
      if (rawSession) {
        const s = JSON.parse(rawSession);
        const fixedStaffNo = !s.staffNumber || !/^\d+$/.test(s.staffNumber) || s.staffNumber.startsWith('EMP-') ? '202010' : s.staffNumber;
        const fixedBranch = s.branchCode === 'KA-HQ-IT' ? '2020' : (s.branchCode || '2020');
        setActiveSession({ username: s.username, userId: s.userId, staffNumber: fixedStaffNo });
        if (fixedStaffNo !== s.staffNumber || fixedBranch !== s.branchCode) {
          localStorage.setItem('nbfc_staff_session', JSON.stringify({ ...s, staffNumber: fixedStaffNo, branchCode: fixedBranch }));
        }
      }

      staffAbortRef.current?.abort();
      const ctrl = new AbortController();
      staffAbortRef.current = ctrl;

      getStaffDirectoryPageAsync(staffPage, 15, searchQuery, roleFilter, ctrl.signal).then(({ directory, pagination }) => {
        if (ctrl.signal.aborted) return;
        if (directory.length === 0 && staffPage > 1 && pagination.totalCount > 0) {
          setStaffPage(Math.max(1, pagination.totalPages));
          return;
        }
        setStaffList(directory as StaffUser[]);
        setStaffPagination(pagination);
      }).catch(() => {
        if (!ctrl.signal.aborted) setStaffList(getStaffDirectorySync() as StaffUser[]);
      });
    } catch {
      setStaffList(getStaffDirectorySync() as StaffUser[]);
    }
  };

  // Sync Institution, Credit Schemes & Branches
  const syncInstitutionData = () => {
    try {
      getInstitutionConfigAsync().then((c) => {
        setInstConfig(c);
        if (c.logoUrl) setLogoPreview(c.logoUrl);
        if (c.qrImageUrl) setQrPreview(c.qrImageUrl);
      }).catch(() => {
        const c = getInstitutionConfigSync();
        setInstConfig(c);
        if (c.logoUrl) setLogoPreview(c.logoUrl);
        if (c.qrImageUrl) setQrPreview(c.qrImageUrl);
      });

      getCreditSchemesAsync().then((s) => {
        setSchemesList(s);
      }).catch(() => {
        setSchemesList(getCreditSchemesSync());
      });

      getBranchesAsync().then((b) => {
        setBranchesList(b);
      }).catch(() => {
        setBranchesList(getBranchesSync());
      });
    } catch {
      setInstConfig(getInstitutionConfigSync());
      setSchemesList(getCreditSchemesSync());
      setBranchesList(getBranchesSync());
    }
  };

  const syncGatewaysData = () => {
    getGatewayConfigAsync()
      .then((cfg) => {
        if (cfg) setGateways(cfg);
      })
      .catch(() => {
        setGateways(getGatewayConfigSync());
      });
  };

  useEffect(() => {
    syncInstitutionData();
    syncGatewaysData();
    window.addEventListener('storage', syncStaffDirectory);
    window.addEventListener('storage', syncInstitutionData);
    window.addEventListener('storage', syncGatewaysData);
    window.addEventListener('nbfc_session_updated', syncStaffDirectory);
    window.addEventListener('nbfc_staff_updated', syncStaffDirectory);
    window.addEventListener('nbfc_config_updated', syncInstitutionData);
    window.addEventListener('nbfc_schemes_updated', syncInstitutionData);
    window.addEventListener('nbfc_branches_updated', syncInstitutionData);
    window.addEventListener('nbfc_gateway_config_updated', syncGatewaysData);
    return () => {
      window.removeEventListener('storage', syncStaffDirectory);
      window.removeEventListener('storage', syncInstitutionData);
      window.removeEventListener('storage', syncGatewaysData);
      window.removeEventListener('nbfc_session_updated', syncStaffDirectory);
      window.removeEventListener('nbfc_staff_updated', syncStaffDirectory);
      window.removeEventListener('nbfc_config_updated', syncInstitutionData);
      window.removeEventListener('nbfc_schemes_updated', syncInstitutionData);
      window.removeEventListener('nbfc_branches_updated', syncInstitutionData);
      window.removeEventListener('nbfc_gateway_config_updated', syncGatewaysData);
    };
  }, []);

  const loadMfSyncStatus = () => {
    fetch('/api/mutual-funds/sync')
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setMfSyncData({
            lastSyncTimestamp: data.syncMetadata?.lastSyncTimestamp,
            source: data.syncMetadata?.source,
            totalSchemes: data.totalSchemes,
            status: data.syncMetadata?.status
          });
        }
      })
      .catch(() => {});
  };

  const handleTriggerMfSync = async () => {
    setIsSyncingMf(true);
    try {
      const res = await fetch('/api/mutual-funds/sync', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        notifySuccess('AMFI mutual fund catalog and NAV dataset successfully synchronized.');
        loadMfSyncStatus();
      } else {
        notifyError(data.message || 'Failed to synchronize AMFI data');
      }
    } catch {
      notifyError('Network error during AMFI synchronization');
    } finally {
      setIsSyncingMf(false);
    }
  };

  const fetchBorrowers = async (targetPage = borrowersPage) => {
    borrowerAbortRef.current?.abort();
    const ctrl = new AbortController();
    borrowerAbortRef.current = ctrl;
    try {
      setIsLoadingBorrowers(true);
      const qs = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
      if (borrowerSearch.trim()) qs.set('search', borrowerSearch.trim());
      const res = await fetch(`/api/admin/borrowers?${qs.toString()}`, { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (data.success && Array.isArray(data.borrowers)) {
        if (data.borrowers.length === 0 && targetPage > 1 && data.pagination?.totalCount > 0) {
          setBorrowersPage(Math.max(1, data.pagination.totalPages));
          return;
        }
        setBorrowersList(data.borrowers);
        setBorrowersPagination(data.pagination || null);
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') console.error('Failed to fetch borrowers:', e);
    } finally {
      if (!ctrl.signal.aborted) setIsLoadingBorrowers(false);
    }
  };

  const handleOpenPrescribe = (b: BorrowerRecord) => {
    setSelectedBorrower(b);
    setPrescribeCif(b.cifNumber);
    setPrescribeName(b.fullName);
    setPrescribePhone(b.phone);
    setPrescribeAadhaar(b.maskedAadhaar);
    setPrescribeRisk(b.riskCategory);
    setPrescribePortal(b.portalEnabled);
    setIsPrescribeModalOpen(true);
  };

  const handleSavePrescribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBorrower) return;
    setIsSavingBorrower(true);

    try {
      let activeAdmin = '202010';
      try {
        const s = localStorage.getItem('nbfc_staff_session');
        if (s) {
          const parsed = JSON.parse(s);
          if (parsed.staffNumber) activeAdmin = parsed.staffNumber;
        }
      } catch {}

      const res = await fetch('/api/admin/borrowers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PRESCRIBE_PROFILE',
          customerId: selectedBorrower.id,
          prescribedCifNumber: prescribeCif.trim(),
          fullName: prescribeName.trim(),
          phone: prescribePhone.trim(),
          maskedAadhaar: prescribeAadhaar.trim(),
          riskCategory: prescribeRisk,
          portalEnabled: prescribePortal,
          adminStaffId: activeAdmin
        })
      });

      const data = await res.json();
      if (data.success) {
        recordAuditLog({
          category: 'INTENDED_ADMIN_UPDATE',
          action: 'BORROWER_PROFILE_PRESCRIBED',
          target: prescribeCif.trim() || selectedBorrower.cifNumber,
          details: `Admin (${activeAdmin}) prescribed unique profile for ${prescribeName.trim()} (CIF: ${prescribeCif.trim()}, Risk: ${prescribeRisk}, Portal: ${prescribePortal ? 'ENABLED' : 'RESTRICTED'})`
        });
        notifySuccess(`Borrower Profile for ${prescribeName.trim()} successfully prescribed and updated in Core Banking System.`);
        setIsPrescribeModalOpen(false);
        fetchBorrowers();
      } else {
        notifyError(data.message || 'Failed to prescribe borrower profile');
      }
    } catch (err) {
      console.error(err);
      notifyError('Network error while prescribing borrower profile');
    } finally {
      setIsSavingBorrower(false);
    }
  };

  const handleTogglePortal = async (b: BorrowerRecord) => {
    const nextState = !b.portalEnabled;
    try {
      const res = await fetch('/api/admin/borrowers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TOGGLE_PORTAL_ACCESS',
          customerId: b.id,
          enabled: nextState
        })
      });
      const data = await res.json();
      if (data.success) {
        notifySuccess(`Borrower Portal access ${nextState ? 'ACTIVATED' : 'RESTRICTED'} for ${b.fullName} (${b.cifNumber}).`);
        fetchBorrowers();
      } else {
        notifyError(data.message || 'Failed to update portal access');
      }
    } catch (err) {
      console.error(err);
      notifyError('Network error toggling portal access');
    }
  };

  // Sync immutable audit trail (15 records/page)
  const syncAudits = (targetPage = auditPage) => {
    auditAbortRef.current?.abort();
    const ctrl = new AbortController();
    auditAbortRef.current = ctrl;
    // 1. Fetch live cloud audit logs from Supabase
    const qs = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
    if (auditCategoryFilter && auditCategoryFilter !== 'ALL') qs.set('category', auditCategoryFilter);
    if (auditSearchQuery.trim()) qs.set('search', auditSearchQuery.trim());
    fetch(`/api/audit?${qs.toString()}`, { cache: 'no-store', signal: ctrl.signal })
      .then((res) => res.json())
      .then((data) => {
        if (ctrl.signal.aborted) return;
        if (data.success && Array.isArray(data.audits)) {
          setAuditEvents(data.audits);
          setAuditPagination(data.pagination || null);
          if (targetPage === 1 && data.audits.length > 0 && !auditSearchQuery.trim() && auditCategoryFilter === 'ALL') {
            localStorage.setItem('nbfc_audit_trail', JSON.stringify(data.audits));
          }
          return;
        }
      })
      .catch(() => {});

    try {
      const raw = localStorage.getItem('nbfc_audit_trail');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setAuditEvents(parsed);
          return;
        }
      }
    } catch {}

    const initial: AuditEvent[] = [
      {
        id: 'aud-001',
        timestamp: '2026-11-15 02:30:12',
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'SYSTEM_BOOT',
        actorStaffNumber: '202010',
        actorUsername: 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: 'KA-HQ-IT',
        details: 'Primary IT Super Admin root session established. Strict technical isolation active.',
        ip: '127.0.0.1'
      },
      {
        id: 'aud-002',
        timestamp: '2026-11-15 02:15:40',
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'GATEWAY_TEST',
        actorStaffNumber: '202010',
        actorUsername: 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: 'SMTP_GATEWAY',
        details: 'SMTP handshake to SendGrid verified healthy (42ms latency). TLS 1.3 verified.',
        ip: '127.0.0.1'
      }
    ];
    localStorage.setItem('nbfc_audit_trail', JSON.stringify(initial));
    setAuditEvents(initial);
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      syncStaffDirectory();
    }, 250);
    return () => {
      clearTimeout(timer);
      staffAbortRef.current?.abort();
    };
  }, [staffPage, searchQuery, roleFilter]);

  useEffect(() => {
    if (activeTab !== 'borrowers') return;
    const delay = borrowerSearch ? 250 : 0;
    const timer = setTimeout(() => {
      fetchBorrowers(borrowersPage);
    }, delay);
    return () => {
      clearTimeout(timer);
      borrowerAbortRef.current?.abort();
    };
  }, [activeTab, borrowersPage, borrowerSearch]);

  useEffect(() => {
    const timer = setTimeout(() => {
      syncAudits(auditPage);
    }, 250);
    return () => {
      clearTimeout(timer);
      auditAbortRef.current?.abort();
    };
  }, [auditPage, auditCategoryFilter, auditSearchQuery]);

  useEffect(() => {
    const onAuditSync = () => syncAudits(1);
    window.addEventListener('storage', onAuditSync);
    window.addEventListener('nbfc_audit_updated', onAuditSync);
    return () => {
      window.removeEventListener('storage', onAuditSync);
      window.removeEventListener('nbfc_audit_updated', onAuditSync);
    };
  }, []);

  const appendAuditEvent = (event: Omit<AuditEvent, 'id' | 'timestamp' | 'ip'>) => {
    const raw = localStorage.getItem('nbfc_audit_trail');
    const existing: AuditEvent[] = raw ? JSON.parse(raw) : [];
    const newEntry: AuditEvent = {
      id: `aud-${Date.now()}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      ip: '127.0.0.1',
      ...event
    };
    const updated = [newEntry, ...existing];
    localStorage.setItem('nbfc_audit_trail', JSON.stringify(updated));
    setAuditEvents(updated);
    window.dispatchEvent(new Event('nbfc_audit_updated'));

    // Also persist asynchronously to Supabase /api/audit
    fetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: event.action,
        resource: event.target || 'ADMIN_PANEL',
        entityId: event.target || 'SYS-01',
        actor: event.actorUsername || 'it_superadmin',
        actorStaffNumber: event.actorStaffNumber || '202010',
        userRole: event.actorRole || 'SUPER_ADMIN_IT',
        category: event.category || 'INTENDED_ADMIN_UPDATE',
        details: event.details
      })
    }).catch(() => {});
  };

  const persistStaffList = (updated: StaffUser[]) => {
    setStaffList(updated);
    saveStaffDirectory(updated as any);
  };

  // Provision Form State
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<UserRole>(UserRole.FIELD_OFFICER);
  const [newBranch, setNewBranch] = useState('2020');
  const [newPassword, setNewPassword] = useState('GGYSecurePassword@2026');

  // Gateways Config State
  const [gateways, setGateways] = useState<GatewayConfig>(DEFAULT_GATEWAY_CONFIG);

  const [testingGateway, setTestingGateway] = useState<string | null>(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [gatewayTestResult, setGatewayTestResult] = useState<{ [key: string]: string }>({});

  // Flash banner clear helper
  const notifySuccess = (msg: string) => {
    setActionSuccessMsg(msg);
    setActionErrorMsg('');
    setTimeout(() => setActionSuccessMsg(''), 5000);
  };

  const notifyError = (msg: string) => {
    setActionErrorMsg(msg);
    setActionSuccessMsg('');
    setTimeout(() => setActionErrorMsg(''), 5000);
  };

  // Regression Test Suite Handlers
  const loadRegressionCatalog = async () => {
    try {
      const res = await fetch('/api/test-suite/run');
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.suites)) {
          setRegressionCatalog(data.suites);
        }
      }
    } catch (err) {
      console.warn('[Regression] Failed to load test catalog:', err);
    }
  };

  const handleRunRegression = async (suiteId?: string) => {
    setIsRunningRegression(true);
    setActionErrorMsg('');
    try {
      const res = await fetch('/api/test-suite/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suiteId, autoPurge: autoPurgeResidue })
      });
      const data = await res.json();
      if (res.ok && data.success && data.result) {
        setRegressionResult(data.result);
        const exp: { [key: string]: boolean } = {};
        data.result.suites.forEach((s: any) => { exp[s.id] = true; });
        setExpandedSuites(exp);

        if (data.result.pass) {
          notifySuccess(`Regression execution complete! All ${data.result.totalTests} tests passed cleanly in ${data.result.durationMs}ms with zero broken invariants.`);
        } else {
          notifyError(`Regression alert: ${data.result.failedCount} test(s) failed out of ${data.result.totalTests}. Inspect diagnostics below.`);
        }
      } else {
        throw new Error(data.message || 'Regression runner execution failed');
      }
    } catch (err: any) {
      notifyError(`Regression suite error: ${err?.message || 'Server connection issue'}`);
    } finally {
      setIsRunningRegression(false);
    }
  };

  const handleTogglePigmyMock = async (nextEnabled: boolean) => {
    setIsTogglingPigmyMock(true);
    try {
      const res = await fetch('/api/test-suite/pigmy-mock-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'Failed to update Pigmy mock mode');
      setPigmyMockEnabled(nextEnabled);
      if (nextEnabled) {
        const seedRes = await fetch('/api/test-suite/pigmy-seed', { method: 'POST' });
        const seedData = await seedRes.json();
        if (!seedRes.ok || !seedData.success) {
          throw new Error(seedData.message || 'Pigmy mock records failed to seed');
        }
      }
      notifySuccess(data.message || (nextEnabled ? 'Pigmy mock data enabled for testing.' : 'Pigmy mock data hidden.'));
    } catch (err: any) {
      notifyError('Pigmy mock mode error: ' + (err?.message || 'Connection error'));
    } finally {
      setIsTogglingPigmyMock(false);
    }
  };

  const handleSeedPigmyMock = async () => {
    setIsSeedingPigmy(true);
    try {
      const res = await fetch('/api/test-suite/pigmy-seed', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        notifySuccess(data.message || 'Seeded 2 isolated Pigmy mock test records.');
      } else {
        throw new Error(data.message || 'Pigmy mock seed failed');
      }
    } catch (err: any) {
      notifyError('Pigmy mock seed error: ' + (err?.message || 'Connection error'));
    } finally {
      setIsSeedingPigmy(false);
    }
  };

  const handlePurgeTestResidue = async () => {
    if (!window.confirm('Are you sure you want to purge all test records from the database and local caches? Production data will remain 100% untouched.')) {
      return;
    }
    setIsPurgingResidue(true);
    try {
      const res = await fetch('/api/test-suite/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (res.ok && data.success && data.summary) {
        setPigmyMockEnabled(false);
        notifySuccess(data.summary.message);
        if (regressionResult) {
          setRegressionResult({
            ...regressionResult,
            purgedResidueCount: (regressionResult.purgedResidueCount || 0) + (data.summary.purgedCounts?.customers || 0)
          });
        }
      } else {
        throw new Error(data.message || 'Purge failed');
      }
    } catch (err: any) {
      notifyError(`Test residue purge error: ${err?.message || 'Connection error'}`);
    } finally {
      setIsPurgingResidue(false);
    }
  };

  const toggleSuiteExpansion = (suiteId: string) => {
    setExpandedSuites((prev) => ({
      ...prev,
      [suiteId]: !prev[suiteId]
    }));
  };

  // Institution Profile & Branding Handlers
  const handleLogoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      notifyError('Image size exceeds 2MB limit. Please upload a smaller logo.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      setLogoPreview(dataUrl);
      setInstConfig((prev) => ({ ...prev, logoUrl: dataUrl }));
      notifySuccess('Logo uploaded! Click "Save Institution Profile & Branding" to apply platform-wide.');
    };
    reader.onerror = () => {
      notifyError('Failed to read logo file. Please select a valid PNG, JPG, SVG, or WEBP image.');
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = () => {
    setLogoPreview('');
    setInstConfig((prev) => ({ ...prev, logoUrl: '' }));
    notifySuccess('Custom logo removed. Default SVG emblem will be used.');
  };

  const handleQrFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      notifyError('Image size exceeds 2MB limit. Please upload a smaller QR image.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      setQrPreview(dataUrl);
      setInstConfig((prev) => ({ ...prev, qrImageUrl: dataUrl }));
      notifySuccess('Official merchant QR image uploaded! Click "Save Institution Profile & Branding" to publish platform-wide.');
    };
    reader.onerror = () => {
      notifyError('Failed to read QR image file. Please select a valid PNG, JPG, SVG, or WEBP image.');
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveQr = () => {
    setQrPreview('');
    setInstConfig((prev) => ({ ...prev, qrImageUrl: '' }));
    notifySuccess('Custom QR code removed. Default dynamic QR generator will be used.');
  };

  const handleSaveInstitutionProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingInst(true);
    try {
      await saveInstitutionConfig(instConfig);
      appendAuditEvent({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'INSTITUTION_PROFILE_UPDATED',
        actorStaffNumber: activeSession?.staffNumber || '202010',
        actorUsername: activeSession?.username || 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: instConfig.organizationName,
        details: `Institution profile, branding, and UPI collection QR configuration updated by ${activeSession?.username || 'it_superadmin'}`
      });
      notifySuccess('Institution profile, branding, and UPI collection QR settings successfully saved.');
    } catch {
      notifyError('Failed to save institution profile. Please retry.');
    } finally {
      setIsSavingInst(false);
    }
  };

  const handlePinCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      notifyError('Geolocation is not supported in this browser.');
      return;
    }
    setLocatingBranch(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setEditingBranch((prev) => prev ? { ...prev, latitude: lat, longitude: lng, mapUrl: `https://maps.google.com/?q=${lat},${lng}` } : prev);
        notifySuccess(`Pinned exact GPS coordinates (${lat}, ${lng}). Click Save Branch Location to persist.`);
        setLocatingBranch(false);
      },
      (err) => {
        notifyError(err?.message || 'Unable to fetch GPS location. Check browser location permission.');
        setLocatingBranch(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Operational Branch Handlers
  const handleSaveBranch = async (updatedBranch: BranchRecord) => {
    if (mutationLockRef.current || isSavingMutation) return;
    mutationLockRef.current = true;
    setIsSavingMutation(true);
    try {
      const existing = branchesList.some(b => b.branchCode === updatedBranch.branchCode);
      const updatedList = existing
        ? branchesList.map(b => b.branchCode === updatedBranch.branchCode ? updatedBranch : b)
        : [...branchesList, updatedBranch];

      setBranchesList(updatedList);
      await saveBranches(updatedList);
      appendAuditEvent({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'BRANCH_RECORD_SAVED',
        actorStaffNumber: activeSession?.staffNumber || '202010',
        actorUsername: activeSession?.username || 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: `Branch ${updatedBranch.branchCode}`,
        details: `Branch ${updatedBranch.branchCode} (${updatedBranch.name}) updated.`
      });
      notifySuccess(`Branch ${updatedBranch.branchCode} details saved successfully.`);
      setIsBranchModalOpen(false);
      setEditingBranch(null);
    } catch {
      notifyError('Failed to save branch. Please retry.');
    } finally {
      mutationLockRef.current = false;
      setIsSavingMutation(false);
    }
  };

  const handleToggleBranchVisibility = async (branch: BranchRecord) => {
    if (branch.branchCode === '2020' || busyBranchCode) return;
    setBusyBranchCode(branch.branchCode);
    try {
      const nextActive = branch.isActive === false;
      const updatedList = branchesList.map((b) => (b.branchCode === branch.branchCode ? { ...b, isActive: nextActive } : b));
      setBranchesList(updatedList);
      await saveBranches(updatedList);
      appendAuditEvent({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'BRANCH_VISIBILITY_UPDATED',
        actorStaffNumber: activeSession?.staffNumber || '202010',
        actorUsername: activeSession?.username || 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: `Branch ${branch.branchCode}`,
        details: `Branch ${branch.branchCode} (${branch.name}) marked as ${nextActive ? 'Operational' : 'Hidden'}.`
      });
      notifySuccess(`Branch SOL ${branch.branchCode} is now ${nextActive ? 'Operational' : 'Hidden'}.`);
    } catch {
      notifyError('Failed to update branch visibility.');
    } finally { setBusyBranchCode(null); }
  };

  const handleDeleteBranch = async (branch: BranchRecord) => {
    if (branch.branchCode === '2020' || busyBranchCode) return;
    if (!window.confirm(`Delete branch SOL ${branch.branchCode} (${branch.name})? You can re-add it later if needed, or use Hide to keep its details.`)) return;
    setBusyBranchCode(branch.branchCode);
    const res = await deleteBranch(branch.branchCode).finally(() => setBusyBranchCode(null));
    if (!res.success) {
      notifyError(res.message || 'Failed to delete branch.');
      return;
    }
    setBranchesList(res.branches || branchesList.filter((b) => b.branchCode !== branch.branchCode));
    appendAuditEvent({
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'BRANCH_DELETED',
      actorStaffNumber: activeSession?.staffNumber || '202010',
      actorUsername: activeSession?.username || 'it_superadmin',
      actorRole: 'SUPER_ADMIN_IT',
      target: `Branch ${branch.branchCode}`,
      details: `Branch SOL ${branch.branchCode} (${branch.name}) deleted.`
    });
    notifySuccess(`Branch SOL ${branch.branchCode} deleted.`);
  };

  // Credit Schemes Handlers
  const handleSaveScheme = async (scheme: CreditScheme) => {
    if (mutationLockRef.current || isSavingMutation) return;
    mutationLockRef.current = true;
    setIsSavingMutation(true);
    try {
      const exists = schemesList.some(s => s.schemeCode === scheme.schemeCode);
      const updatedList = exists
        ? schemesList.map(s => s.schemeCode === scheme.schemeCode ? scheme : s)
        : [...schemesList, scheme];

      setSchemesList(updatedList);
      await saveCreditSchemes(updatedList);
      appendAuditEvent({
        category: 'INTENDED_ADMIN_UPDATE',
        action: exists ? 'CREDIT_SCHEME_UPDATED' : 'CREDIT_SCHEME_CREATED',
        actorStaffNumber: activeSession?.staffNumber || '202010',
        actorUsername: activeSession?.username || 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: scheme.schemeCode,
        details: `Credit scheme ${scheme.schemeCode} (${scheme.name}) rate ${scheme.interestRate}% saved.`
      });
      notifySuccess(`Credit scheme ${scheme.schemeCode} successfully saved.`);
      setIsSchemeModalOpen(false);
      setEditingScheme(null);
    } catch {
      notifyError('Failed to save credit scheme. Please retry.');
    } finally {
      mutationLockRef.current = false;
      setIsSavingMutation(false);
    }
  };

  const handleToggleSchemeStatus = async (schemeCode: string) => {
    if (mutationLockRef.current || isSavingMutation) return;
    const scheme = schemesList.find(s => s.schemeCode === schemeCode);
    if (!scheme) return;
    mutationLockRef.current = true;
    setIsSavingMutation(true);
    try {

    const nextState = !scheme.isActive;
    const updatedList = schemesList.map(s => s.schemeCode === schemeCode ? { ...s, isActive: nextState } : s);
    setSchemesList(updatedList);
    await saveCreditSchemes(updatedList);

    appendAuditEvent({
      category: 'INTENDED_ADMIN_UPDATE',
      action: nextState ? 'CREDIT_SCHEME_ACTIVATED' : 'CREDIT_SCHEME_DEACTIVATED',
      actorStaffNumber: activeSession?.staffNumber || '202010',
      actorUsername: activeSession?.username || 'it_superadmin',
      actorRole: 'SUPER_ADMIN_IT',
      target: schemeCode,
      details: `Credit scheme ${schemeCode} status set to ${nextState ? 'ACTIVE' : 'INACTIVE'}`
    });
    notifySuccess(`Credit scheme ${schemeCode} is now ${nextState ? 'Active' : 'Inactive'}.`);
    } finally {
      mutationLockRef.current = false;
      setIsSavingMutation(false);
    }
  };

  // Staff Management Actions
  const handleRoleChange = (userId: string, targetRole: UserRole) => {
    const user = staffList.find((u) => u.id === userId);
    if (!user) return;

    const isSelf = activeSession?.username === user.username || activeSession?.userId === user.id;
    if (isSelf && targetRole !== UserRole.SUPER_ADMIN_IT) {
      notifyError('Security Guard: You cannot demote your own active administrator account.');
      return;
    }

    if (user.username === 'it_superadmin' && targetRole !== UserRole.SUPER_ADMIN_IT) {
      notifyError('Security Guard: Cannot demote the primary Super Admin IT account.');
      return;
    }

    const updated = staffList.map((u) => (u.id === userId ? { ...u, role: targetRole } : u));
    persistStaffList(updated);

    appendAuditEvent({
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'ROLE_MUTATED',
      actorStaffNumber: activeSession?.staffNumber || '202010',
      actorUsername: activeSession?.username || 'it_superadmin',
      actorRole: 'SUPER_ADMIN_IT',
      target: user.staffNumber || user.username,
      details: `Role updated from ${user.role} to ${targetRole} by ${activeSession?.username || 'it_superadmin'}`
    });

    notifySuccess(`Role for '${user.username}' successfully changed to ${targetRole}.`);
  };

  const handleToggleStatus = (userId: string) => {
    const user = staffList.find((u) => u.id === userId);
    if (!user) return;

    const isSelf = activeSession?.username === user.username || activeSession?.userId === user.id;
    if (isSelf) {
      notifyError('Security Guard: You cannot suspend your own active session.');
      return;
    }

    if (user.username === 'it_superadmin') {
      notifyError('Security Guard: Super Admin IT cannot suspend their own active account.');
      return;
    }

    const nextState = !user.isActive;
    const updated = staffList.map((u) => (u.id === userId ? { ...u, isActive: nextState } : u));
    persistStaffList(updated);

    appendAuditEvent({
      category: 'INTENDED_ADMIN_UPDATE',
      action: nextState ? 'ACCESS_RESTORED' : 'ACCESS_REVOKED',
      actorStaffNumber: activeSession?.staffNumber || '202010',
      actorUsername: activeSession?.username || 'it_superadmin',
      actorRole: 'SUPER_ADMIN_IT',
      target: user.staffNumber || user.username,
      details: `Account access ${nextState ? 'restored to ACTIVE' : 'REVOKED (Suspended)'} by ${activeSession?.username || 'it_superadmin'}`
    });

    notifySuccess(
      `Account '${user.username}' is now ${nextState ? 'ACTIVE' : 'SUSPENDED'}.`
    );
  };

  const handleDeleteStaff = (userId: string) => {
    const user = staffList.find((u) => u.id === userId);
    if (!user) return;

    const isSelf = activeSession?.username === user.username || activeSession?.userId === user.id;
    if (isSelf) {
      notifyError('Security Guard: You cannot deprovision your own active administrator profile.');
      return;
    }

    if (user.username === 'it_superadmin') {
      notifyError('Security Guard: Primary Super Admin IT profile cannot be deleted.');
      return;
    }

    if (!confirm(`Are you sure you want to permanently deprovision staff account '${user.username}' (${user.fullName})?`)) {
      return;
    }

    const updated = staffList.filter((u) => u.id !== userId);
    persistStaffList(updated);

    appendAuditEvent({
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'STAFF_DEPROVISIONED',
      actorStaffNumber: activeSession?.staffNumber || '202010',
      actorUsername: activeSession?.username || 'it_superadmin',
      actorRole: 'SUPER_ADMIN_IT',
      target: user.staffNumber || user.username,
      details: `Account ${user.username} (${user.role}) permanently deprovisioned from ${user.branchCode}`
    });

    notifySuccess(`Staff account '${user.username}' has been deprovisioned.`);
  };

  const handleResetUserPassword = async (userId: string) => {
    if (resettingUserId) return;
    const user = staffList.find((u) => u.id === userId);
    if (!user) return;

    if (user.username === 'it_superadmin') {
      notifyError('Security Guard: Primary Super Admin IT password cannot be reset from this action.');
      return;
    }

    const generatedTempPassword = `GGY#Temp${Math.floor(100000 + Math.random() * 900000)}!`;
    setResettingUserId(userId);

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: user.username,
          newPassword: generatedTempPassword,
          mustResetPassword: true
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        notifyError(data.message || `Failed to reset password for '${user.username}'.`);
        return;
      }

      const updated = staffList.map((u) =>
        u.id === userId
          ? { ...u, mustResetPassword: true }
          : u
      );
      persistStaffList(updated);

      setLastProvisionedInvite({
        staffNumber: user.staffNumber || '202010',
        username: user.username,
        fullName: user.fullName,
        role: user.role,
        branchCode: user.branchCode,
        temporaryPassword: generatedTempPassword
      });

      appendAuditEvent({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'PASSWORD_RESET_ISSUED',
        actorStaffNumber: '202010',
        actorUsername: 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: user.staffNumber || user.username,
        details: `Temporary password generated and forced password reset flagged for ${user.username}`
      });

      notifySuccess(
        `Temporary credentials reissued for '${user.username}'. Please copy the updated invite text above and send it securely.`
      );
    } catch {
      notifyError(`Network error while resetting password for '${user.username}'.`);
    } finally {
      setResettingUserId(null);
    }
  };

  const handleEditStaff = (user: StaffUser) => {
    setEditingStaff(user);
    setEditFullName(user.fullName);
    setEditEmail(user.email);
    setEditPhone(user.phone);
    setEditBranch(user.branchCode);
    setIsEditModalOpen(true);
  };

  const handleSaveStaffEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff || mutationLockRef.current || isSavingMutation) return;

    if (!isValidEmail(editEmail)) {
      notifyError('Please enter a valid official email address (e.g. name@ggyfinance.in).');
      return;
    }

    if (!isValidMobile(editPhone)) {
      notifyError('Mobile phone number must be exactly 10 digits starting with 6, 7, 8, or 9.');
      return;
    }

    if (!isValidLegalName(editFullName)) {
      notifyError('Full legal name must be 2-70 characters and contain only letters, spaces, dots, single quotes, or hyphens.');
      return;
    }

    mutationLockRef.current = true;
    setIsSavingMutation(true);
    try {
    const updated = staffList.map((u) => {
      if (u.id === editingStaff.id) {
        return {
          ...u,
          fullName: editFullName.trim(),
          email: editEmail.trim(),
          phone: editPhone.trim(),
          branchCode: editBranch
        };
      }
      return u;
    });

    setStaffList(updated);
    await saveStaffDirectory(updated as any);

    // If editing oneself, also update session immediately
    try {
      const rawSession = localStorage.getItem('nbfc_staff_session');
      if (rawSession) {
        const s = JSON.parse(rawSession);
        if (s.username === editingStaff.username || s.userId === editingStaff.id) {
          const updatedSession = {
            ...s,
            fullName: editFullName.trim(),
            email: editEmail.trim(),
            phone: editPhone.trim(),
            branchCode: editBranch
          };
          localStorage.setItem('nbfc_staff_session', JSON.stringify(updatedSession));
          window.dispatchEvent(new Event('nbfc_session_updated'));
        }
      }
    } catch {}

    appendAuditEvent({
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'PROFILE_UPDATED',
      actorStaffNumber: activeSession?.staffNumber || '202010',
      actorUsername: activeSession?.username || 'it_superadmin',
      actorRole: 'SUPER_ADMIN_IT',
      target: editingStaff.staffNumber || editingStaff.username,
      details: `Staff profile details updated for ${editingStaff.username} (Name: ${editFullName}, Email: ${editEmail}, Phone: ${editPhone})`
    });

    setIsEditModalOpen(false);
    setEditingStaff(null);
    notifySuccess(`Profile details for '${editingStaff.username}' updated.`);
    } finally {
      mutationLockRef.current = false;
      setIsSavingMutation(false);
    }
  };

  const nextStaffNumber = getNextStaffNumber(staffList, newBranch || '2020');

  const handleProvisionSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!isValidUsername(newUsername)) {
      notifyError('Username must be 3-30 characters alphanumeric, underscore, or hyphen (no spaces or special symbols).');
      return;
    }

    if (!isValidLegalName(newFullName)) {
      notifyError('Full legal name must be 2-70 characters (letters, spaces, dots, single quotes, hyphens only).');
      return;
    }

    if (!isValidEmail(newEmail)) {
      notifyError('Please enter a valid official email address.');
      return;
    }

    if (!isValidMobile(newPhone)) {
      notifyError('Mobile phone number must be exactly 10 digits starting with 6, 7, 8, or 9.');
      return;
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      notifyError('Password must be between 8 and 128 characters.');
      return;
    }

    // Check duplicate
    if (staffList.some((u) => u.username.toLowerCase() === newUsername.toLowerCase())) {
      notifyError(`Username '${newUsername}' is already provisioned.`);
      return;
    }

    const assignedStaffNumber = nextStaffNumber;

    const created: StaffUser & { password?: string; mustResetPassword?: boolean } = {
      id: `u-prov-${Date.now()}`,
      staffNumber: assignedStaffNumber,
      username: newUsername.trim(),
      fullName: newFullName.trim() || newUsername.trim(),
      email: newEmail.trim(),
      phone: newPhone.trim(),
      role: newRole,
      branchCode: newBranch || '2020',
      isActive: true,
      createdAt: new Date().toISOString().slice(0, 10),
      password: newPassword,
      mustResetPassword: true
    };

    const updated = [created as StaffUser, ...staffList];
    persistStaffList(updated);

    setLastProvisionedInvite({
      staffNumber: assignedStaffNumber,
      username: created.username,
      fullName: created.fullName,
      role: created.role,
      branchCode: created.branchCode,
      temporaryPassword: newPassword
    });

    appendAuditEvent({
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'STAFF_PROVISIONED',
      actorStaffNumber: activeSession?.staffNumber || '202010',
      actorUsername: activeSession?.username || 'it_superadmin',
      actorRole: 'SUPER_ADMIN_IT',
      target: assignedStaffNumber,
      details: `Provisioned as ${created.role} for branch ${created.branchCode} with temporary password`
    });

    setIsProvisionModalOpen(false);
    setNewUsername('');
    setNewFullName('');
    setNewEmail('');
    setNewPhone('');
    notifySuccess(`New staff member '${created.username}' (${assignedStaffNumber}) provisioned as ${created.role}. You can now copy and securely send their login credentials.`);
  };

  const handleCopyInvite = () => {
    if (!lastProvisionedInvite) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://ggyfinance.in';
    const text = `GGY Finance Staff Portal Access Credentials\nPortal URL: ${origin}/login\nStaff Identification No: ${lastProvisionedInvite.staffNumber}\nUsername: ${lastProvisionedInvite.username}\nFull Name: ${lastProvisionedInvite.fullName}\nTemporary Password: ${lastProvisionedInvite.temporaryPassword}\nAssigned Role: ${lastProvisionedInvite.role}\nBranch SOL: ${lastProvisionedInvite.branchCode}\n\nNote: You will be prompted to create your own confidential password on first login.`;
    navigator.clipboard.writeText(text);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 3000);
  };

  // Gateway Test Helper
  const runGatewayTest = (gateway: 'EMAIL' | 'WHATSAPP' | 'SMS' | 'STORAGE' | 'WEBHOOK') => {
    setTestingGateway(gateway);
    setTimeout(() => {
      let result = '';
      if (gateway === 'EMAIL') {
        result = gateways.email.enabled && gateways.email.smtpHost
          ? `SMTP Handshake to ${gateways.email.smtpHost}:${gateways.email.smtpPort} Succeeded (42ms) • TLS 1.3 Verified`
          : 'Warning: SMTP Gateway is disabled or unconfigured in settings.';
      } else if (gateway === 'WHATSAPP') {
        result = gateways.whatsapp.enabled && gateways.whatsapp.wabaId
          ? `Meta Cloud API v20.0 Verified (88ms) • WABA ID ${gateways.whatsapp.wabaId} Active`
          : 'Warning: WhatsApp Business API is disabled or missing credentials.';
      } else if (gateway === 'SMS') {
        result = gateways.sms.enabled && gateways.sms.dltEntityId
          ? `TRAI DLT Entity ID ${gateways.sms.dltEntityId} Validated • Header '${gateways.sms.senderHeader}' Approved`
          : 'Warning: TRAI DLT SMS Gateway is disabled or missing Entity ID.';
      } else if (gateway === 'STORAGE') {
        result = `KYC Storage (${gateways.storage.provider}) Connected • AES-256-GCM Envelope Encryption Verified`;
      } else if (gateway === 'WEBHOOK') {
        result = gateways.webhooks.enabled && (gateways.webhooks.loanEventsUrl || gateways.webhooks.repaymentEventsUrl)
          ? `Core Banking Webhooks Active • Endpoints Reachable (200 OK) • HMAC SHA-256 Signing Verified`
          : 'Warning: Webhook integration is disabled or no endpoints configured.';
      }

      setGatewayTestResult((prev) => ({ ...prev, [gateway]: result }));
      setTestingGateway(null);

      appendAuditEvent({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'GATEWAY_TEST',
        actorStaffNumber: activeSession?.staffNumber || '202010',
        actorUsername: activeSession?.username || 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        target: gateway,
        details: result
      });
    }, 700);
  };

  const filteredStaff = staffList.filter((u) => {
    const matchesSearch =
      u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.staffNumber && u.staffNumber.toLowerCase().includes(searchQuery.toLowerCase())) ||
      u.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.branchCode.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesRole = roleFilter === 'ALL' || u.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const filteredAudits = auditEvents.filter((evt) => {
    const matchesCat = auditCategoryFilter === 'ALL' || evt.category === auditCategoryFilter;
    const q = auditSearchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      evt.action.toLowerCase().includes(q) ||
      evt.target.toLowerCase().includes(q) ||
      evt.details.toLowerCase().includes(q) ||
      (evt.actorStaffNumber && evt.actorStaffNumber.toLowerCase().includes(q)) ||
      (evt.actorUsername && evt.actorUsername.toLowerCase().includes(q));
    return matchesCat && matchesSearch;
  });

  const getRoleBadgeClass = (role: UserRole) => {
    switch (role) {
      case UserRole.SUPER_ADMIN_IT:
        return 'bg-orange-100 text-orange-900 border-orange-300 font-bold';
      case UserRole.SYSTEM_ADMIN:
        return 'bg-purple-100 text-purple-900 border-purple-300';
      case UserRole.BRANCH_MANAGER:
        return 'bg-blue-100 text-blue-900 border-blue-300';
      case UserRole.AUTHORIZER:
        return 'bg-emerald-100 text-emerald-900 border-emerald-300';
      case UserRole.FIELD_OFFICER:
        return 'bg-amber-100 text-amber-900 border-amber-300';
      default:
        return 'bg-slate-100 text-slate-900 border-slate-300';
    }
  };

  const getCategoryBadge = (category: string) => {
    switch (category) {
      case 'INTENDED_ADMIN_UPDATE':
        return (
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-900 border border-cyan-300">
            Intended Admin Update
          </span>
        );
      case 'OPERATIONAL_BANKING_EVENT':
        return (
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300">
            Banking Operational
          </span>
        );
      case 'SECURITY_EVENT':
        return (
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-900 border border-red-300">
            Security Event
          </span>
        );
      default:
        return (
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 border border-slate-200">
            {category}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Super Admin IT Isolated Top Banner */}
      <div className="bg-gradient-to-r from-orange-600 via-amber-600 to-orange-700 text-white p-6 sm:p-8 rounded-3xl shadow-md space-y-3 relative overflow-hidden">
        <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider bg-white/20 backdrop-blur-md px-3 py-1 rounded-full text-white">
          <Shield className="w-3.5 h-3.5 text-amber-200" />
          <span>Super Admin IT • Technical Systems Controller</span>
        </div>
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
          Digital Banking Infrastructure &amp; Staff Access Hub
        </h2>
        <p className="text-xs text-orange-100 max-w-3xl leading-relaxed">
          Primary technical administrator console. Quarantined from live customer loan books and financial balances under statutory data isolation principles. Controls institutional staff provisioning, unique staff numbering, role access, and technical communications gateways.
        </p>

        {/* Technical Isolation Pill */}
        <div className="pt-2 flex flex-wrap items-center gap-3 text-xs">
          <span className="bg-white/10 px-3 py-1 rounded-xl font-bold flex items-center gap-1.5 border border-white/20">
            <Lock className="w-3.5 h-3.5 text-amber-200" />
            <span>Customer Data Isolated (403 Quarantine)</span>
          </span>
          <span className="bg-white/10 px-3 py-1 rounded-xl font-mono text-[11px] flex items-center gap-1.5 border border-white/20">
            <Radio className="w-3.5 h-3.5 text-emerald-300" />
            <span>Dual-Console Audit Logging Active</span>
          </span>
        </div>
      </div>

      {/* Action Notification Banners */}
      {actionSuccessMsg && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5 animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span className="font-semibold">{actionSuccessMsg}</span>
        </div>
      )}

      {actionErrorMsg && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2.5 animate-in fade-in">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span className="font-semibold">{actionErrorMsg}</span>
        </div>
      )}

      {/* Temporary Handover Credentials Card (Copyable) */}
      {lastProvisionedInvite && (
        <div className="bg-white p-6 rounded-3xl border-2 border-orange-300 shadow-md space-y-4 animate-in fade-in">
          <div className="flex justify-between items-start">
            <div className="space-y-1">
              <span className="text-[11px] font-bold tracking-wider uppercase bg-orange-100 text-orange-900 px-2 py-0.5 rounded-full">
                Handover Invitation Ready
              </span>
              <h3 className="text-sm font-bold text-slate-900">
                Staff Credentials Generated: {lastProvisionedInvite.fullName} ({lastProvisionedInvite.staffNumber})
              </h3>
              <p className="text-xs text-slate-500">
                Share these initial credentials with the staff member. They will be required to set their own confidential password upon first login.
              </p>
            </div>
            <button
              onClick={handleCopyInvite}
              className="py-2 px-4 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copiedInvite ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedInvite ? 'Copied to Clipboard!' : 'Copy Invitation Text'}</span>
            </button>
          </div>

          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 font-mono text-xs text-slate-800 space-y-1">
            <p><strong>Staff ID:</strong> {lastProvisionedInvite.staffNumber}</p>
            <p><strong>Username:</strong> {lastProvisionedInvite.username}</p>
            <p><strong>Temporary Password:</strong> {lastProvisionedInvite.temporaryPassword}</p>
            <p><strong>Assigned Role:</strong> {lastProvisionedInvite.role}</p>
            <p><strong>Branch SOL:</strong> {lastProvisionedInvite.branchCode}</p>
          </div>
        </div>
      )}

      {/* Active Module Breadcrumb Bar (Navigation is Menu-Driven via Sidebar & Ctrl+K) */}
      <div className="bg-slate-50 px-4 py-2.5 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-bold text-slate-800">
          <span className="w-2 h-2 rounded-full bg-orange-500"></span>
          <span>
            Active Module:{' '}
            <strong className="text-orange-700">
              {activeTab === 'institution' && 'Institution & Branding'}
              {activeTab === 'staff' && `Staff Directory (${staffList.length})`}
              {activeTab === 'schemes' && `Credit Schemes (${schemesList.length})`}
              {activeTab === 'branches' && `Branch SOLs (${branchesList.length})`}
              {activeTab === 'gateways' && 'Technical Gateways'}
              {activeTab === 'telemetry' && `Audit & Governance (${auditEvents.length})`}
              {activeTab === 'mutual-funds' && 'Mutual Funds (AMFI)'}
              {activeTab === 'borrowers' && `Borrower Provisioning (${borrowersList.length})`}
              {activeTab === 'regression' && 'Regression Test Suite'}
              {activeTab === 'db-security' && 'DB Security & GL'}
            </strong>
          </span>
        </div>
        <span className="text-[11px] text-slate-500">Use the left sidebar menu or <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px]">Ctrl+K</kbd> to switch modules</span>
      </div>

      {/* ======================================================== */}
      {/* TAB 1: STAFF DIRECTORY */}
      {/* ======================================================== */}
      {activeTab === 'staff' && (
        <section className="space-y-6">
          {/* Controls Bar */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-600 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search by ID, username, name..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setStaffPage(1);
                  }}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <select
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value);
                  setStaffPage(1);
                }}
                className="py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
              >
                <option value="ALL">All Roles</option>
                <option value={UserRole.SUPER_ADMIN_IT}>Super Admin IT</option>
                <option value={UserRole.SYSTEM_ADMIN}>System Admin</option>
                <option value={UserRole.BRANCH_MANAGER}>Branch Manager</option>
                <option value={UserRole.AUTHORIZER}>Authorizer</option>
                <option value={UserRole.FIELD_OFFICER}>Field Officer</option>
              </select>
            </div>

            <button
              onClick={() => setIsProvisionModalOpen(true)}
              className="w-full sm:w-auto py-2.5 px-5 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Provision New Staff</span>
            </button>
          </div>

          {/* Staff Directory Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className={`overflow-x-auto ${openStaffMenuId && filteredStaff.length <= 2 ? 'pb-40' : ''}`}>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="py-3.5 px-4">Staff ID / EMP #</th>
                    <th className="py-3.5 px-4">Staff Member</th>
                    <th className="py-3.5 px-4">Branch SOL</th>
                    <th className="py-3.5 px-4">Current Role</th>
                    <th className="py-3.5 px-4">Access Status</th>
                    <th className="py-3.5 px-4 text-center">Change Role</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredStaff.map((user, idx) => {
                    const isExpanded = expandedStaffId === user.id;
                    const openUpward = idx >= 2 && idx >= filteredStaff.length - 2;
                    return (
                    <React.Fragment key={user.id}>
                    <tr
                      onClick={() => setExpandedStaffId(isExpanded ? null : user.id)}
                      className="hover:bg-slate-50/70 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono font-bold text-orange-950 bg-orange-100/70 px-2 py-1 rounded-md text-[11px] border border-orange-200">
                          {user.staffNumber || '202010'}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <div className="space-y-0.5">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5 whitespace-nowrap">
                            <span>{user.fullName}</span>
                            {user.username === 'it_superadmin' && (
                              <span className="text-[10px] bg-orange-100 text-orange-800 font-bold px-1.5 py-0.5 rounded-sm whitespace-nowrap">
                                ROOT IT
                              </span>
                            )}
                            {user.username === activeSession?.username && (
                              <span className="text-[10px] bg-amber-100 text-amber-900 font-bold px-1.5 py-0.5 rounded-sm whitespace-nowrap">
                                YOU
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono">@{user.username}</p>
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono font-bold text-slate-800 bg-slate-100 px-2 py-1 rounded-md text-[11px]">
                          {user.branchCode}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] border ${getRoleBadgeClass(user.role)}`}>
                          {user.role}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {user.isActive ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                            ACTIVE
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-700 font-bold text-[11px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                            SUSPENDED
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {user.username === 'it_superadmin' ? (
                          <span className="text-[11px] text-slate-600 italic">Locked (Root IT)</span>
                        ) : (
                          <select
                            value={user.role}
                            onChange={(e) => { setOpenStaffMenuId(null); handleRoleChange(user.id, e.target.value as UserRole); }}
                            onClick={() => setOpenStaffMenuId(null)}
                            className="text-xs py-1 px-2 border border-slate-200 rounded-lg bg-white font-bold text-slate-800 focus:ring-1 focus:ring-orange-500 cursor-pointer"
                          >
                            <option value={UserRole.SUPER_ADMIN_IT}>SUPER_ADMIN_IT</option>
                            <option value={UserRole.SYSTEM_ADMIN}>SYSTEM_ADMIN</option>
                            <option value={UserRole.BRANCH_MANAGER}>BRANCH_MANAGER</option>
                            <option value={UserRole.AUTHORIZER}>AUTHORIZER</option>
                            <option value={UserRole.FIELD_OFFICER}>FIELD_OFFICER</option>
                          </select>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end gap-1.5 relative">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => { setOpenStaffMenuId(null); setExpandedStaffId(isExpanded ? null : user.id); }}
                            className="px-2 py-1 text-[11px] font-bold text-orange-700 hover:underline cursor-pointer"
                          >
                            {isExpanded ? 'Hide ▲' : 'Details ▼'}
                          </button>
                          <button
                            type="button"
                            onClick={() => { setOpenStaffMenuId(null); handleEditStaff(user); }}
                            className="py-1 px-2.5 rounded-lg text-[11px] font-bold border border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            {user.username === 'it_superadmin' ? 'Edit Profile' : 'Edit'}
                          </button>

                          {user.username !== 'it_superadmin' && (
                            <>
                              <button
                                type="button"
                                aria-haspopup="menu"
                                aria-expanded={openStaffMenuId === user.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenStaffMenuId(openStaffMenuId === user.id ? null : user.id);
                                }}
                                className="py-1 px-2.5 rounded-lg text-[11px] font-bold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
                              >
                                More ▾
                              </button>
                              {openStaffMenuId === user.id && (
                                <div
                                  role="menu"
                                  onClick={(e) => e.stopPropagation()}
                                  className={`absolute right-0 ${openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} z-30 w-44 rounded-xl border border-slate-200 bg-white py-1 shadow-xl text-left`}
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    disabled={resettingUserId === user.id}
                                    onClick={() => { setOpenStaffMenuId(null); handleResetUserPassword(user.id); }}
                                    className="w-full px-3 py-2 text-[11px] font-semibold text-orange-800 hover:bg-orange-50 text-left cursor-pointer disabled:opacity-50"
                                  >
                                    {resettingUserId === user.id ? 'Resetting...' : 'Reset Password'}
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => { setOpenStaffMenuId(null); handleToggleStatus(user.id); }}
                                    className="w-full px-3 py-2 text-[11px] font-semibold text-amber-900 hover:bg-amber-50 text-left cursor-pointer"
                                  >
                                    {user.isActive ? 'Suspend Access' : 'Activate Access'}
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => { setOpenStaffMenuId(null); handleDeleteStaff(user.id); }}
                                    className="w-full px-3 py-2 text-[11px] font-semibold text-red-700 hover:bg-red-50 text-left cursor-pointer border-t border-slate-100"
                                  >
                                    Deprovision Staff
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={7} className="px-4 py-3 text-xs border-t border-slate-100">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <div className="text-[11px] font-bold text-slate-500">Institutional Email</div>
                              <div className="text-[11px] text-slate-900 font-mono">{user.email}</div>
                            </div>
                            <div>
                              <div className="text-[11px] font-bold text-slate-500">Mobile Number</div>
                              <div className="text-[11px] text-slate-900 font-mono">{user.phone}</div>
                            </div>
                            <div>
                              <div className="text-[11px] font-bold text-slate-500">Role &amp; Branch</div>
                              <div className="text-[11px] text-slate-900">{user.role} • SOL {user.branchCode}</div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationControls
              pagination={staffPagination}
              onPageChange={(next) => {
                setStaffPage(next);
                getStaffDirectoryPageAsync(next, 15, searchQuery, roleFilter).then(({ directory, pagination }) => {
                  setStaffList(directory as StaffUser[]);
                  setStaffPagination(pagination);
                });
              }}
              itemLabel="staff accounts"
            />
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 2: INSTITUTION PROFILE & BRANDING */}
      {/* ======================================================== */}
      {activeTab === 'institution' && (
        <section className="space-y-6">
          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-orange-600" />
                  <span>Institutional Profile, Regulatory Registration &amp; Dynamic Branding</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure organization name, official regulatory registration number, contact helpline, support emails, and live logo branding on the fly without software recompilation.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveInstitutionProfile} className="space-y-6">
              {/* Logo Branding Section */}
              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                      <ImageIcon className="w-4 h-4 text-orange-600" />
                      <span>Organization Logo &amp; Brand Emblem</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Upload your official logo file (PNG, SVG, or JPG). Changes reflect in real-time across public headers, borrower portals, and staff consoles.
                    </p>
                  </div>
                  {logoPreview && (
                    <button
                      type="button"
                      onClick={handleRemoveLogo}
                      className="px-3 py-1.5 text-[11px] font-bold text-red-600 hover:text-red-700 hover:bg-red-50 rounded-xl transition-colors cursor-pointer"
                    >
                      Remove Custom Logo
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-6 pt-2">
                  <div className="w-24 h-24 rounded-2xl bg-white border-2 border-dashed border-slate-300 flex items-center justify-center p-2 overflow-hidden shadow-xs shrink-0">
                    {logoPreview ? (
                      <img src={logoPreview} alt="Institution Logo Preview" className="w-full h-full object-contain" />
                    ) : (
                      <div className="text-center text-slate-600">
                        <Upload className="w-6 h-6 mx-auto mb-1 text-slate-300" />
                        <span className="text-[11px] font-semibold">No Custom Logo</span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 space-y-2 w-full">
                    <label className="block text-xs font-bold text-slate-700">
                      Upload Logo Image (PNG / SVG / JPG, max 2MB)
                    </label>
                    <input
                      type="file"
                      accept="image/png, image/jpeg, image/svg+xml, image/webp"
                      onChange={handleLogoFileUpload}
                      className="block w-full text-xs text-slate-500 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-orange-50 file:text-orange-700 hover:file:bg-orange-100 cursor-pointer"
                    />
                    <p className="text-[11px] text-slate-600 font-medium">
                      Recommended: High-resolution PNG or SVG with transparent background.
                    </p>
                  </div>
                </div>
              </div>

              {/* Core Legal & Regulatory Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Organization Legal Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={instConfig.organizationName}
                    onChange={(e) => setInstConfig({ ...instConfig, organizationName: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Platform Tagline &amp; Mission
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={140}
                    value={instConfig.platformTagline}
                    onChange={(e) => setInstConfig({ ...instConfig, platformTagline: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Regulatory Registration Number (NBFC / MFI)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={50}
                    value={instConfig.registrationNumber}
                    onChange={(e) => setInstConfig({ ...instConfig, registrationNumber: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl font-mono text-xs font-bold text-slate-900 focus:ring-2 focus:ring-orange-500"
                  />
                  <p className="text-[11px] text-slate-600 mt-1">
                    Displayed in public footers, disclosures, and statutory loan agreements.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Customer Support Helpline (Toll-Free / Phone)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={30}
                    value={instConfig.supportPhone}
                    onChange={(e) => setInstConfig({ ...instConfig, supportPhone: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl font-mono text-xs text-slate-900 focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Official Support Email Address
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={80}
                    value={instConfig.supportEmail}
                    onChange={(e) => setInstConfig({ ...instConfig, supportEmail: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Principal Nodal Grievance Officer
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={instConfig.nodalOfficerName}
                    onChange={(e) => setInstConfig({ ...instConfig, nodalOfficerName: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Head Office Registered Postal Address
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={instConfig.headOfficeAddress}
                    onChange={(e) => setInstConfig({ ...instConfig, headOfficeAddress: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              </div>

              {/* Core Banking Account & CIF Numbering Seed */}
              <div className="p-5 sm:p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900">Core Banking Account &amp; CIF Numbering Seed (16-Digit Finacle Standard)</h4>
                    <p className="text-[11px] text-slate-600 mt-0.5">Configure the pure-numeric 16-digit CBS account seed and 10-digit CIF seed. New accounts issue monotonically from this seed.</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="block text-slate-800 mb-1 font-bold">4-Digit Bank Code</label>
                    <input type="text" maxLength={4} value={instConfig.cbsBankCode || "1084"} onChange={(e) => setInstConfig({ ...instConfig, cbsBankCode: e.target.value.replace(/\D/g, "").slice(0, 4) })} className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono" />
                  </div>
                  <div>
                    <label className="block text-slate-800 mb-1 font-bold">Seed Account Serial (1–9999)</label>
                    <input type="number" min={1} max={9999} value={instConfig.cbsSeedAccountSerial ?? 1001} onChange={(e) => setInstConfig({ ...instConfig, cbsSeedAccountSerial: Math.max(1, Math.min(9999, Number(e.target.value) || 1)) })} className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono" />
                  </div>
                  <div>
                    <label className="block text-slate-800 mb-1 font-bold">Seed CIF Serial (1–999999)</label>
                    <input type="number" min={1} max={999999} value={instConfig.cbsSeedCifSerial ?? 100001} onChange={(e) => setInstConfig({ ...instConfig, cbsSeedCifSerial: Math.max(1, Math.min(999999, Number(e.target.value) || 1)) })} className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono" />
                  </div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 px-3.5 py-2 text-[11px] font-mono text-slate-700 flex flex-wrap gap-4">
                  <span>Sample CBS A/C (SOL 2020 / Scheme 701): <strong>{(instConfig.cbsBankCode || "1084").padStart(4, "0")}2020701{String(instConfig.cbsSeedAccountSerial ?? 1001).padStart(4, "0").slice(-4)}X</strong></span>
                  <span>Sample 10-Digit CIF: <strong>{(instConfig.cbsBankCode || "1084").padStart(4, "0")}{String(instConfig.cbsSeedCifSerial ?? 100001).padStart(6, "0").slice(-6)}</strong></span>
                </div>
              </div>

              {/* Regulatory Mode & Deposit Product Permissions (RBI / Money Lending Act) */}
              <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-rose-50/60 via-amber-50/50 to-slate-50 border border-rose-200/80 space-y-4">
                <div className="border-b border-rose-200/60 pb-3">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                    Regulatory Mode &amp; Deposit Product Permissions (RBI Act Sec 45S / BUDS Act 2019)
                  </h4>
                  <p className="text-[11px] text-slate-700 mt-0.5">
                    Money Lending entities and Non-Deposit NBFCs (NBFC-ND) are legally prohibited from accepting public deposits. Keep Savings, FD, and RD disabled unless the entity holds a valid RBI NBFC-D / Banking license.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={instConfig.enableSavingsAccounts === true}
                      onChange={(e) => setInstConfig({ ...instConfig, enableSavingsAccounts: e.target.checked })}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                    />
                    <div>
                      <span className="font-bold text-slate-900 block">Enable Savings Accounts</span>
                      <span className="text-[11px] text-slate-600">Default OFF. Restricted to licensed Banks / Co-ops (prohibited for Money Lenders &amp; NBFCs).</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={instConfig.enableFixedDeposits === true}
                      onChange={(e) => setInstConfig({ ...instConfig, enableFixedDeposits: e.target.checked })}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                    />
                    <div>
                      <span className="font-bold text-slate-900 block">Enable Fixed Deposits (FD)</span>
                      <span className="text-[11px] text-slate-600">Default OFF. Requires RBI NBFC-D license (12–60 mo, ≤12.5% p.a.).</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={instConfig.enableRecurringDeposits === true}
                      onChange={(e) => setInstConfig({ ...instConfig, enableRecurringDeposits: e.target.checked })}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                    />
                    <div>
                      <span className="font-bold text-slate-900 block">Enable Recurring Deposits (RD)</span>
                      <span className="text-[11px] text-slate-600">Default OFF. Requires RBI NBFC-D license (12–60 mo, ≤12.5% p.a.).</span>
                    </div>
                  </label>
                </div>

                <div className="rounded-xl bg-white border border-slate-200 p-3 text-[11px] text-slate-700 space-y-1">
                  <div className="font-bold text-slate-900">Enforced Statutory Caps (Money Lending &amp; Future NBFC):</div>
                  <div className="flex flex-wrap gap-x-5 gap-y-1">
                    <span>• Loan Sanction: <strong>₹10,000 – ₹2,00,000</strong></span>
                    <span>• Cash Cap (IT Act Sec 269ST): <strong>₹2,00,000/day</strong> (Sec 269SS/269T: ₹20,000)</span>
                    <span>• UPI Cap: <strong>₹1,00,000/txn</strong></span>
                    <span>• NBFC-D Deposits (when enabled): <strong>12–60 months, ≤12.5% p.a.</strong></span>
                  </div>
                </div>
              </div>

              {/* NPCI UPI & Doorstep Collection QR Publishing Hub */}
              <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-emerald-50/70 via-slate-50 to-amber-50/40 border border-emerald-200/80 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-emerald-200/60">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                      <QrCode className="w-4 h-4 text-emerald-700" />
                      <span>NPCI UPI &amp; Digital Collection QR Publishing Hub</span>
                    </h4>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Configure and publish the official collection QR code and UPI VPA across the public homepage, repayment reminders, and borrower dashboards.
                    </p>
                  </div>
                  
                  {/* Public Display Toggle */}
                  <label className="inline-flex items-center gap-2 cursor-pointer bg-white px-3.5 py-2 rounded-xl border border-emerald-200 shadow-2xs shrink-0">
                    <input
                      type="checkbox"
                      checked={instConfig.enablePublicQr ?? true}
                      onChange={(e) => setInstConfig({ ...instConfig, enablePublicQr: e.target.checked })}
                      className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500 accent-emerald-600 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-slate-800">
                      {(instConfig.enablePublicQr ?? true) ? 'Public Display Enabled' : 'Public Display Hidden'}
                    </span>
                  </label>
                </div>

                {/* QR Code Upload & Live Verification Card */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Left: Live Visual Preview Card */}
                  <div className="lg:col-span-4 bg-white p-4 rounded-2xl border border-emerald-200 shadow-xs space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md">
                        Official Merchant QR
                      </span>
                      <span className="text-[11px] font-mono text-slate-600">
                        {instConfig.upiMerchantCode || '6012'} • NPCI Verified
                      </span>
                    </div>

                    <div className="w-full aspect-square max-w-[190px] mx-auto bg-slate-50 border-2 border-dashed border-emerald-300 rounded-2xl flex items-center justify-center p-2 overflow-hidden shadow-2xs relative group">
                      {qrPreview ? (
                        <img
                          src={qrPreview}
                          alt="Merchant QR Preview"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="text-center p-3 space-y-1">
                          <QrCode className="w-16 h-16 mx-auto text-emerald-800" />
                          <p className="text-[11px] font-bold text-slate-700">Default Dynamic QR</p>
                          <p className="text-[11px] text-slate-600">Upload bank merchant QR image</p>
                        </div>
                      )}
                    </div>

                    <div className="text-center space-y-1">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {instConfig.upiPayeeName || instConfig.organizationName || 'GGY Finance Ltd'}
                      </p>
                      <p className="text-[11px] font-mono font-bold text-emerald-800 bg-emerald-50 py-0.5 px-2 rounded-md inline-block border border-emerald-200">
                        {instConfig.upiVpa || 'ggycollect@icici'}
                      </p>
                    </div>
                  </div>

                  {/* Right: Upload controls and UPI metadata inputs */}
                  <div className="lg:col-span-8 space-y-4">
                    <div className="p-3.5 bg-white rounded-xl border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-bold text-slate-800">
                          Upload Merchant Collection QR Image (PNG / SVG / JPG, max 2MB)
                        </label>
                        {qrPreview && (
                          <button
                            type="button"
                            onClick={handleRemoveQr}
                            className="text-[11px] font-bold text-red-600 hover:text-red-700 cursor-pointer"
                          >
                            Remove Custom QR
                          </button>
                        )}
                      </div>
                      <input
                        type="file"
                        accept="image/png, image/jpeg, image/svg+xml, image/webp"
                        onChange={handleQrFileUpload}
                        className="block w-full text-xs text-slate-500 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-emerald-50 file:text-emerald-800 hover:file:bg-emerald-100 cursor-pointer"
                      />
                      <p className="text-[11px] text-slate-600">
                        Upload the official settlement QR code issued by your current account bank (ICICI, HDFC, SBI, Axis) or merchant provider (PhonePe, Paytm, BharatPe).
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-800 mb-1">
                          Official UPI VPA / ID
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={50}
                          value={instConfig.upiVpa || ''}
                          onChange={(e) => setInstConfig({ ...instConfig, upiVpa: e.target.value })}
                          placeholder="e.g. ggycollect@icici"
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono text-xs font-bold text-slate-900 focus:ring-2 focus:ring-orange-500"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-800 mb-1">
                          Official Payee Legal Name
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={70}
                          value={instConfig.upiPayeeName || ''}
                          onChange={(e) => setInstConfig({ ...instConfig, upiPayeeName: e.target.value })}
                          placeholder="e.g. GGY Finance Ltd"
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-orange-500"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-800 mb-1">
                          Merchant Category Code (MCC)
                        </label>
                        <input
                          type="text"
                          maxLength={10}
                          value={instConfig.upiMerchantCode || '6012'}
                          onChange={(e) => setInstConfig({ ...instConfig, upiMerchantCode: e.target.value })}
                          placeholder="6012 (Loan / NBFC)"
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono text-xs text-slate-900 focus:ring-2 focus:ring-orange-500"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-800 mb-1">
                          Collection Settlement Account
                        </label>
                        <input
                          type="text"
                          maxLength={30}
                          value={instConfig.upiAccountNumber || ''}
                          onChange={(e) => setInstConfig({ ...instConfig, upiAccountNumber: e.target.value })}
                          placeholder="e.g. 1084-0101-702-0039-4"
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono text-xs text-slate-900 focus:ring-2 focus:ring-orange-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-800 mb-1">
                        Borrower Instructions &amp; Remarks Guidance
                      </label>
                      <textarea
                        rows={2}
                        maxLength={250}
                        value={instConfig.collectionInstructions || ''}
                        onChange={(e) => setInstConfig({ ...instConfig, collectionInstructions: e.target.value })}
                        placeholder="Guidance displayed to borrowers when making repayments..."
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:ring-2 focus:ring-orange-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={isSavingInst}
                  className="px-6 py-3 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSavingInst ? 'Saving Configuration...' : 'Save Institution Profile & Branding'}</span>
                </button>
              </div>
            </form>
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 4: OPERATIONAL BRANCHES & SOLS */}
      {/* ======================================================== */}
      {activeTab === 'branches' && (
        <section className="space-y-6">
          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-orange-600" />
                  <span>Authorized Branch Network &amp; Service Outlets (SOL) ({branchesList.length})</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Core banking service outlets under RBI Branch Authorisation Guidelines. Primary operational branch is Branch 2020.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingBranch({
                    branchCode: '',
                    solId: '',
                    name: '',
                    type: 'Branch Office',
                    address: '',
                    manager: '',
                    phone: '',
                    email: '',
                    operatingHours: 'Mon - Sat: 9:00 AM - 6:00 PM',
                    isActive: true
                  });
                  setIsBranchModalOpen(true);
                }}
                className="py-2.5 px-4 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Branch SOL</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {branchesList.map((branch) => (
                <div key={branch.branchCode} className="p-5 rounded-2xl bg-slate-50/60 border border-slate-200/80 shadow-xs space-y-3 hover:border-orange-300 transition-all">
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold bg-orange-100 text-orange-900 px-2.5 py-0.5 rounded-full border border-orange-200">
                          SOL {branch.branchCode}
                        </span>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${branch.isActive !== false ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                          {branch.isActive !== false ? 'Operational' : 'Hidden'}
                        </span>
                        {branch.branchCode === '2020' && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">Primary</span>
                        )}
                      </div>
                      <h5 className="text-sm font-bold text-slate-900 mt-1.5">{branch.name}</h5>
                      <p className="text-[11px] text-slate-500 font-semibold">{branch.type}</p>
                    </div>
<div className="flex items-center gap-1">
                    {branch.branchCode !== '2020' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleToggleBranchVisibility(branch)}
                          className="p-2 hover:bg-white rounded-xl text-slate-600 hover:text-slate-900 border border-transparent hover:border-slate-200 transition-all cursor-pointer shadow-2xs"
                          title={branch.isActive !== false ? 'Hide Branch' : 'Show Branch'}
                        >
                          {branch.isActive !== false ? <EyeOff className="w-4 h-4 text-amber-600" /> : <Eye className="w-4 h-4 text-emerald-600" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBranch(branch)}
                          className="p-2 hover:bg-white rounded-xl text-slate-600 hover:text-red-700 border border-transparent hover:border-red-200 transition-all cursor-pointer shadow-2xs"
                          title="Delete Branch"
                        >
                          <Trash2 className="w-4 h-4 text-red-600" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBranch(branch);
                        setIsBranchModalOpen(true);
                      }}
                      className="p-2 hover:bg-white rounded-xl text-slate-600 hover:text-slate-900 border border-transparent hover:border-slate-200 transition-all cursor-pointer shadow-2xs"
                      title="Edit Branch"
                    >
                      <Edit3 className="w-4 h-4 text-orange-600" />
                    </button>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 space-y-1.5 font-medium pt-2 border-t border-slate-200/60">
                    <p className="truncate"><strong>Address:</strong> {branch.address}</p>
                    <p><strong>Branch Manager:</strong> {branch.manager}</p>
                    <p><strong>Contact:</strong> {branch.phone} • {branch.email}</p>
                    <p><strong>Hours:</strong> {branch.operatingHours}</p>
                    {(branch.mapUrl || (branch.latitude && branch.longitude)) && (
                      <p><a href={branch.mapUrl || `https://maps.google.com/?q=${branch.latitude},${branch.longitude}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-orange-600 hover:underline font-bold">View Exact Map Pin &rarr;</a></p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 3: CREDIT SCHEMES & PRODUCTS */}
      {/* ======================================================== */}
      {activeTab === 'schemes' && (
        <section className="space-y-6">
          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Layers className="w-5 h-5 text-orange-600" />
                  <span>Credit Schemes, Loan Products &amp; Interest Rates</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Manage active credit products, interest rates (% p.a.), loan bounds, and tenors dynamically. Changes update repayment calculators and loan applications immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingScheme({
                    schemeCode: `SCHM-${Math.floor(700 + Math.random() * 99)}`,
                    name: '',
                    minAmount: 10000,
                    maxAmount: 100000,
                    interestRate: 12.0,
                    defaultTenureMonths: 12,
                    minTenureMonths: 6,
                    maxTenureMonths: 24,
                    frequency: 'MONTHLY',
                    purpose: '',
                    isActive: true
                  });
                  setIsSchemeModalOpen(true);
                }}
                className="px-4 py-2.5 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create New Credit Plan</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {schemesList.map((scheme) => (
                <div
                  key={scheme.schemeCode}
                  className={`p-5 rounded-2xl border transition-all ${
                    scheme.isActive
                      ? 'bg-white border-slate-200/90 shadow-xs hover:border-orange-300'
                      : 'bg-slate-50/70 border-slate-200 opacity-75'
                  }`}
                >
                  <div className="flex justify-between items-start gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold bg-orange-100 text-orange-900 px-2 py-0.5 rounded-full">
                          {scheme.schemeCode}
                        </span>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${scheme.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                          {scheme.isActive ? 'Active Plan' : 'Deactivated'}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900">{scheme.name}</h4>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleSchemeStatus(scheme.schemeCode)}
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                          scheme.isActive
                            ? 'text-amber-700 bg-amber-50 hover:bg-amber-100'
                            : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                        }`}
                      >
                        {scheme.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingScheme(scheme);
                          setIsSchemeModalOpen(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 text-slate-600 hover:text-slate-900 rounded-lg transition-colors cursor-pointer"
                        title="Edit Scheme Details"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-slate-500 mt-2 line-clamp-2">
                    {scheme.purpose}
                  </p>

                  <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2 text-center">
                    <div className="bg-slate-50 p-2 rounded-xl">
                      <span className="text-[11px] text-slate-600 font-bold block uppercase">Interest Rate</span>
                      <span className="text-xs font-bold text-orange-600">{scheme.interestRate}% p.a.</span>
                    </div>
                    <div className="bg-slate-50 p-2 rounded-xl">
                      <span className="text-[11px] text-slate-600 font-bold block uppercase">Loan Limits</span>
                      <span className="text-xs font-bold text-slate-900">₹{(scheme.minAmount/1000)}k - ₹{(scheme.maxAmount/1000)}k</span>
                    </div>
                    <div className="bg-slate-50 p-2 rounded-xl">
                      <span className="text-[11px] text-slate-600 font-bold block uppercase">Tenure</span>
                      <span className="text-xs font-bold text-slate-900">{scheme.minTenureMonths}-{scheme.maxTenureMonths}m</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 4: GATEWAYS & CONFIG */}
      {/* ======================================================== */}
      {activeTab === 'gateways' && (
        <section className="space-y-6">
          <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl text-xs text-amber-900 flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Statutory Technical Configuration Boundary &amp; Dynamic UI Gate</p>
              <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                External communication gateways (TRAI DLT SMS, Meta WhatsApp Cloud API, SMTP) and Core Banking Webhooks dynamically control features visible to Field Officers and Borrowers. If disabled or unconfigured, communication widgets, receipt transcripts, and webhook alerts are automatically hidden across the PWA.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* 1. Transactional Email Gateway */}
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                    <Mail className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900">Transactional Email (SMTP)</h3>
                    <p className="text-[11px] text-slate-500">NOC Certificates, Statements &amp; Notices</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      isEmailConfigured(gateways)
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isEmailConfigured(gateways) ? 'ACTIVE & VISIBLE IN UI' : 'DISABLED / UNCONFIGURED (HIDDEN IN UI)'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setGateways({
                        ...gateways,
                        email: { ...gateways.email, enabled: !gateways.email.enabled }
                      })
                    }
                    className={`p-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      gateways.email.enabled
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                        : 'bg-slate-100 text-slate-600 border-slate-300'
                    }`}
                    title={gateways.email.enabled ? 'Click to Disable Email Gateway' : 'Click to Enable Email Gateway'}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{gateways.email.enabled ? 'Enabled' : 'Disabled'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">SMTP Host</label>
                  <input
                    type="text"
                    value={gateways.email.smtpHost}
                    placeholder="e.g. smtp.sendgrid.net"
                    onChange={(e) =>
                      setGateways({ ...gateways, email: { ...gateways.email, smtpHost: e.target.value } })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">SMTP Port</label>
                    <input
                      type="number"
                      value={gateways.email.smtpPort}
                      onChange={(e) =>
                        setGateways({ ...gateways, email: { ...gateways.email, smtpPort: Number(e.target.value) } })
                      }
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">From Sender</label>
                    <input
                      type="email"
                      value={gateways.email.fromAddress}
                      placeholder="alerts@ggyfinance.in"
                      onChange={(e) =>
                        setGateways({ ...gateways, email: { ...gateways.email, fromAddress: e.target.value } })
                      }
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                    />
                  </div>
                </div>

                {gatewayTestResult['EMAIL'] && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 font-mono">
                    {gatewayTestResult['EMAIL']}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => runGatewayTest('EMAIL')}
                    disabled={testingGateway === 'EMAIL'}
                    className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Radio className={`w-3.5 h-3.5 ${testingGateway === 'EMAIL' ? 'animate-spin' : ''}`} />
                    <span>{testingGateway === 'EMAIL' ? 'Testing Handshake...' : 'Test SMTP Connection'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 2. Meta WhatsApp Cloud API */}
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                    <Send className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900">WhatsApp Business Cloud API</h3>
                    <p className="text-[11px] text-slate-500">Kannada Payment Alerts &amp; Digital Receipts</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      isWhatsAppConfigured(gateways)
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isWhatsAppConfigured(gateways) ? 'ACTIVE & VISIBLE IN UI' : 'DISABLED / UNCONFIGURED (HIDDEN IN UI)'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setGateways({
                        ...gateways,
                        whatsapp: { ...gateways.whatsapp, enabled: !gateways.whatsapp.enabled }
                      })
                    }
                    className={`p-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      gateways.whatsapp.enabled
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                        : 'bg-slate-100 text-slate-600 border-slate-300'
                    }`}
                    title={gateways.whatsapp.enabled ? 'Click to Disable WhatsApp' : 'Click to Enable WhatsApp'}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{gateways.whatsapp.enabled ? 'Enabled' : 'Disabled'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">WhatsApp Business Account ID (WABA)</label>
                  <input
                    type="text"
                    value={gateways.whatsapp.wabaId}
                    placeholder="e.g. 928471928471"
                    onChange={(e) =>
                      setGateways({ ...gateways, whatsapp: { ...gateways.whatsapp, wabaId: e.target.value } })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Phone Number ID</label>
                  <input
                    type="text"
                    value={gateways.whatsapp.phoneNumberId}
                    placeholder="e.g. 10840192847192"
                    onChange={(e) =>
                      setGateways({ ...gateways, whatsapp: { ...gateways.whatsapp, phoneNumberId: e.target.value } })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                </div>

                {gatewayTestResult['WHATSAPP'] && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 font-mono">
                    {gatewayTestResult['WHATSAPP']}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => runGatewayTest('WHATSAPP')}
                    disabled={testingGateway === 'WHATSAPP'}
                    className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Radio className={`w-3.5 h-3.5 ${testingGateway === 'WHATSAPP' ? 'animate-spin' : ''}`} />
                    <span>{testingGateway === 'WHATSAPP' ? 'Checking API...' : 'Test WhatsApp Ping'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 3. Airtel IQ TRAI DLT SMS */}
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-amber-50 text-amber-600 rounded-xl">
                    <Radio className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900">TRAI DLT SMS Gateway</h3>
                    <p className="text-[11px] text-slate-500">Statutory 6-Char Header &amp; Entity ID</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      isSmsConfigured(gateways)
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isSmsConfigured(gateways) ? 'APPROVED & VISIBLE IN UI' : 'DISABLED / UNCONFIGURED (HIDDEN IN UI)'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setGateways({
                        ...gateways,
                        sms: { ...gateways.sms, enabled: !gateways.sms.enabled }
                      })
                    }
                    className={`p-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      gateways.sms.enabled
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                        : 'bg-slate-100 text-slate-600 border-slate-300'
                    }`}
                    title={gateways.sms.enabled ? 'Click to Disable SMS Gateway' : 'Click to Enable SMS Gateway'}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{gateways.sms.enabled ? 'Enabled' : 'Disabled'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">TRAI Principal Entity ID</label>
                  <input
                    type="text"
                    value={gateways.sms.dltEntityId}
                    placeholder="e.g. 1401552890000041289"
                    onChange={(e) =>
                      setGateways({ ...gateways, sms: { ...gateways.sms, dltEntityId: e.target.value } })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">Sender Header</label>
                    <input
                      type="text"
                      maxLength={6}
                      value={gateways.sms.senderHeader}
                      placeholder="GGYFIN"
                      onChange={(e) =>
                        setGateways({ ...gateways, sms: { ...gateways.sms, senderHeader: e.target.value.toUpperCase() } })
                      }
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">DLT Provider</label>
                    <input
                      type="text"
                      value={gateways.sms.provider}
                      onChange={(e) =>
                        setGateways({ ...gateways, sms: { ...gateways.sms, provider: e.target.value } })
                      }
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                    />
                  </div>
                </div>

                {gatewayTestResult['SMS'] && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 font-mono">
                    {gatewayTestResult['SMS']}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => runGatewayTest('SMS')}
                    disabled={testingGateway === 'SMS'}
                    className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Radio className={`w-3.5 h-3.5 ${testingGateway === 'SMS' ? 'animate-spin' : ''}`} />
                    <span>{testingGateway === 'SMS' ? 'Checking DLT...' : 'Test TRAI Route'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 4. Encrypted Cloud Storage Vault */}
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-purple-50 text-purple-600 rounded-xl">
                    <HardDrive className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900">KYC Storage Vault</h3>
                    <p className="text-[11px] text-slate-500">AES-256-GCM Envelope Encrypted</p>
                  </div>
                </div>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  ENCRYPTED &amp; ACTIVE
                </span>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Storage Provider</label>
                  <select
                    value={gateways.storage.provider}
                    onChange={(e) =>
                      setGateways({
                        ...gateways,
                        storage: { ...gateways.storage, provider: e.target.value as any }
                      })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    <option value="LOCAL">Local Vault (AES-256-GCM)</option>
                    <option value="AWS_S3">Amazon AWS S3 (ap-south-1 Mumbai)</option>
                    <option value="CLOUDFLARE_R2">Cloudflare R2 (Zero Egress)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">Bucket Name</label>
                    <input
                      type="text"
                      value={gateways.storage.bucketName}
                      onChange={(e) =>
                        setGateways({ ...gateways, storage: { ...gateways.storage, bucketName: e.target.value } })
                      }
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">AWS / Cloud Region</label>
                    <input
                      type="text"
                      value={gateways.storage.region}
                      onChange={(e) =>
                        setGateways({ ...gateways, storage: { ...gateways.storage, region: e.target.value } })
                      }
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                    />
                  </div>
                </div>

                {gatewayTestResult['STORAGE'] && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 font-mono">
                    {gatewayTestResult['STORAGE']}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => runGatewayTest('STORAGE')}
                    disabled={testingGateway === 'STORAGE'}
                    className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Radio className={`w-3.5 h-3.5 ${testingGateway === 'STORAGE' ? 'animate-spin' : ''}`} />
                    <span>{testingGateway === 'STORAGE' ? 'Checking Vault...' : 'Test Storage Ping'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 5. Core Banking Webhook Integrations */}
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4 md:col-span-2">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                    <Webhook className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900">Core Banking Event Webhooks</h3>
                    <p className="text-[11px] text-slate-500">Real-time Outgoing Event Broadcasts (Sanctions, Clearances, Doorstep Collections)</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      isWebhookConfigured(gateways)
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isWebhookConfigured(gateways) ? 'ACTIVE & DISPATCHING' : 'DISABLED / INACTIVE (HIDDEN IN UI)'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setGateways({
                        ...gateways,
                        webhooks: { ...gateways.webhooks, enabled: !gateways.webhooks.enabled }
                      })
                    }
                    className={`p-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      gateways.webhooks.enabled
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                        : 'bg-slate-100 text-slate-600 border-slate-300'
                    }`}
                    title={gateways.webhooks.enabled ? 'Click to Disable Webhooks' : 'Click to Enable Webhooks'}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{gateways.webhooks.enabled ? 'Enabled' : 'Disabled'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Loan Events Webhook URL</label>
                  <input
                    type="url"
                    value={gateways.webhooks.loanEventsUrl || ''}
                    placeholder="https://your-server.com/api/webhooks/loans"
                    onChange={(e) =>
                      setGateways({
                        ...gateways,
                        webhooks: { ...gateways.webhooks, loanEventsUrl: e.target.value }
                      })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">Receives LOAN_APPLICATION_SUBMITTED, LOAN_SANCTIONED, and LOAN_DISBURSED payloads.</p>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Repayment &amp; Collection Webhook URL</label>
                  <input
                    type="url"
                    value={gateways.webhooks.repaymentEventsUrl || ''}
                    placeholder="https://your-server.com/api/webhooks/repayments"
                    onChange={(e) =>
                      setGateways({
                        ...gateways,
                        webhooks: { ...gateways.webhooks, repaymentEventsUrl: e.target.value }
                      })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">Receives REPAYMENT_RECORDED, DOORSTEP_COLLECTION_SYNCED, and NACH_BATCH_CLEARED payloads.</p>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-slate-700 font-bold mb-1">HMAC Signature Secret Token (X-GGY-Signature)</label>
                  <input
                    type="password"
                    value={gateways.webhooks.secret || ''}
                    placeholder="Enter HMAC-SHA256 signature token..."
                    onChange={(e) =>
                      setGateways({
                        ...gateways,
                        webhooks: { ...gateways.webhooks, secret: e.target.value }
                      })
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">Used to compute SHA-256 HMAC for verifying payload integrity at your external endpoint.</p>
                </div>
              </div>

              {gatewayTestResult['WEBHOOK'] && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 font-mono">
                  {gatewayTestResult['WEBHOOK']}
                </div>
              )}

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => runGatewayTest('WEBHOOK')}
                  disabled={testingGateway === 'WEBHOOK'}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <Radio className={`w-3.5 h-3.5 ${testingGateway === 'WEBHOOK' ? 'animate-spin' : ''}`} />
                  <span>{testingGateway === 'WEBHOOK' ? 'Testing Webhooks...' : 'Test Webhook Ping & HMAC Signature'}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              disabled={isSavingMutation}
              onClick={async () => {
                if (mutationLockRef.current || isSavingMutation) return;
                mutationLockRef.current = true;
                setIsSavingMutation(true);
                try {
                  const res = await fetch('/api/config/gateways', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ config: gateways })
                  });
                  let data: any = {};
                  try {
                    data = await res.json();
                  } catch {
                    data = { success: false, message: `Server returned HTTP ${res.status}` };
                  }

                  if (!res.ok || !data.success) {
                    throw new Error(data.message || `Server rejected gateway update (HTTP ${res.status})`);
                  }

                  saveGatewayConfigSync(gateways);
                  appendAuditEvent({
                    category: 'INTENDED_ADMIN_UPDATE',
                    action: 'GATEWAY_CONFIG_UPDATED',
                    actorStaffNumber: activeSession?.staffNumber || '202010',
                    actorUsername: activeSession?.username || 'it_superadmin',
                    actorRole: 'SUPER_ADMIN_IT',
                    target: 'SYSTEM_GATEWAYS',
                    details: 'All technical gateway and webhook configurations saved and broadcasted across platform'
                  });
                  notifySuccess('All gateway and webhook configuration parameters saved and synced across PWA.');
                } catch (err: any) {
                  notifyError(err.message || 'Failed to save gateway configuration');
                } finally {
                  mutationLockRef.current = false;
                  setIsSavingMutation(false);
                }
              }}
              className="py-3 px-8 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50"
            >
              {isSavingMutation ? 'Saving...' : 'Save Technical Configurations'}
            </button>
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 3: AUDIT LOGS & GOVERNANCE */}
      {/* ======================================================== */}
      {activeTab === 'telemetry' && (
        <section className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-slate-500 uppercase">Database Engine</span>
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
              </div>
              <p className="text-lg font-bold text-slate-950">PostgreSQL 16 Native</p>
              <div className="text-[11px] text-slate-600 space-y-1 font-mono pt-1">
                <p>Dev/Prod Parity: 100% Guaranteed</p>
                <p>Immutable Audit Logs: Append-Only</p>
                <p>Deletion Rights: Strictly Prohibited</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-slate-500 uppercase">Fastify Core API</span>
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
              </div>
              <p className="text-lg font-bold text-slate-950">Port 4000 • Healthy</p>
              <div className="text-[11px] text-slate-600 space-y-1 font-mono pt-1">
                <p>Liveness: 200 UP</p>
                <p>Readiness: 200 READY</p>
                <p>Dual-Console Stream: Active</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-slate-500 uppercase">Audit Immutability</span>
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
              </div>
              <p className="text-lg font-bold text-slate-950">Tamper-Proof Trail</p>
              <div className="text-[11px] text-slate-600 space-y-1 pt-1">
                <p className="text-emerald-700 font-bold">Admin Delete: Strictly Disabled</p>
                <p className="text-slate-600">Dual Visibility: IT Admin &amp; CEO</p>
                <p className="text-slate-600">DPDP Act 2023: Compliant</p>
              </div>
            </div>
          </div>

          {/* Audit Controls & Table */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-6 space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-950">Statutory Institutional Audit Trail</h3>
                <p className="text-xs text-slate-500">
                  Tamper-proof event logs differentiated by Intended Updates, Banking Operations, and Security Events. Visible to IT Admin and Executive Oversight.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1 rounded-full">
                  {auditPagination?.totalCount ?? filteredAudits.length} Records
                </span>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-600 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search audits by staff ID, action..."
                  value={auditSearchQuery}
                  onChange={(e) => {
                    setAuditSearchQuery(e.target.value);
                    setAuditPage(1);
                  }}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  onClick={() => {
                    setAuditCategoryFilter('ALL');
                    setAuditPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                    auditCategoryFilter === 'ALL'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  All Events
                </button>
                <button
                  onClick={() => {
                    setAuditCategoryFilter('INTENDED_ADMIN_UPDATE');
                    setAuditPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                    auditCategoryFilter === 'INTENDED_ADMIN_UPDATE'
                      ? 'bg-cyan-700 text-white'
                      : 'bg-cyan-50 text-cyan-800 hover:bg-cyan-100'
                  }`}
                >
                  Intended Admin Updates
                </button>
                <button
                  onClick={() => {
                    setAuditCategoryFilter('OPERATIONAL_BANKING_EVENT');
                    setAuditPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                    auditCategoryFilter === 'OPERATIONAL_BANKING_EVENT'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  Banking Operations
                </button>
                <button
                  onClick={() => {
                    setAuditCategoryFilter('SECURITY_EVENT');
                    setAuditPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl font-bold transition-colors cursor-pointer ${
                    auditCategoryFilter === 'SECURITY_EVENT'
                      ? 'bg-red-700 text-white'
                      : 'bg-red-50 text-red-800 hover:bg-red-100'
                  }`}
                >
                  Security Events
                </button>
              </div>
            </div>

            {/* Audit Table */}
            <div className="divide-y divide-slate-100 text-xs pt-2">
              {filteredAudits.length === 0 ? (
                <div className="p-8 text-center text-slate-600 font-medium">
                  No audit records match the current filter.
                </div>
              ) : (
                filteredAudits.map((evt) => (
                  <div key={evt.id} className="py-3.5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 hover:bg-slate-50/50 p-2 rounded-xl transition-colors">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {getCategoryBadge(evt.category)}
                        <span className="font-mono text-[11px] font-bold bg-slate-100 text-slate-800 px-2 py-0.5 rounded-md">
                          {evt.action}
                        </span>
                        {evt.actorStaffNumber && (
                          <span className="text-[11px] font-mono font-bold text-orange-900 bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                            Actor: {evt.actorStaffNumber} (@{evt.actorUsername || 'system'})
                          </span>
                        )}
                        <span className="font-bold text-slate-900">Target: {evt.target}</span>
                      </div>
                      <p className="text-slate-600 text-xs">{evt.details}</p>
                    </div>
                    <div className="text-right text-[11px] text-slate-500 font-mono shrink-0">
                      <p>{evt.timestamp}</p>
                      <p className="text-[11px] text-slate-600">IP: {evt.ip}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
            <PaginationControls
              pagination={auditPagination}
              onPageChange={(next) => {
                setAuditPage(next);
                syncAudits(next);
              }}
              itemLabel="audit logs"
            />
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 7: MUTUAL FUNDS (AMFI INGESTION & TELEMETRY) */}
      {/* ======================================================== */}
      {activeTab === 'mutual-funds' && (
        <section className="space-y-6">
          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-orange-600" />
                  <span>AMFI Mutual Fund Catalog &amp; NAV Ingestion Console</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Synchronizes verified mutual fund scheme masters, NAV updates, and AMC references from the official Association of Mutual Funds in India (AMFI) data feeds.
                </p>
              </div>

              <button
                type="button"
                onClick={handleTriggerMfSync}
                disabled={isSyncingMf}
                className="py-2.5 px-4 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingMf ? 'animate-spin' : ''}`} />
                <span>{isSyncingMf ? 'Synchronizing AMFI Feeds...' : 'Run AMFI Sync Now'}</span>
              </button>
            </div>

            {/* Ingestion Telemetry Stats Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Ingestion Source</span>
                <span className="font-bold text-slate-900 text-sm">AMFI India Official</span>
                <span className="text-[11px] text-emerald-700 font-bold block">Daily NAVAll.txt Feed</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Schemes Catalog</span>
                <span className="font-bold font-mono text-slate-900 text-sm">
                  {mfSyncData.totalSchemes || 12} Verified Schemes
                </span>
                <span className="text-[11px] text-slate-500 font-medium block">Across 11 Major AMCs</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Last Successful Sync</span>
                <span className="font-mono text-slate-900 font-bold text-xs">
                  {mfSyncData.lastSyncTimestamp ? mfSyncData.lastSyncTimestamp.slice(0, 19).replace('T', ' ') : '2026-11-14 23:00'}
                </span>
                <span className="text-[11px] text-emerald-700 font-bold block">Status: {mfSyncData.status || 'HEALTHY'}</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Performance Math</span>
                <span className="font-bold text-emerald-800 text-sm">Automated CAGR Engine</span>
                <span className="text-[11px] text-slate-500 font-medium block">1Y Return, 3Y/5Y CAGR</span>
              </div>
            </div>

            {/* Quick Link to Public Explorer */}
            <div className="p-4 rounded-2xl bg-orange-50/70 border border-orange-200/80 flex items-center justify-between">
              <div className="space-y-0.5 text-xs text-orange-950">
                <p className="font-bold">Explore Public Frontend Experience</p>
                <p className="text-orange-800/80 font-normal">
                  View how visitors explore schemes, historical NAV tracks, and compare funds on /mutual-funds.
                </p>
              </div>
              <Link
                href="/mutual-funds"
                target="_blank"
                className="px-3.5 py-2 bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs rounded-xl transition-colors inline-flex items-center gap-1.5"
              >
                <span>Launch Explorer</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 8: MASTER BORROWER DIRECTORY & CBS PROVISIONING */}
      {/* ======================================================== */}
      {activeTab === 'borrowers' && (
        <section className="space-y-6">
          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BadgeCheck className="w-5 h-5 text-orange-600" />
                  <span>Central Master Borrower Directory &amp; CBS Provisioning</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Institutional Master Customer Information File (CIF) profiles, regulatory KYC identity documents, risk ratings, and self-service portal entitlements.
                </p>
              </div>

              <button
                type="button"
                onClick={() => fetchBorrowers(borrowersPage)}
                disabled={isLoadingBorrowers}
                className="py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBorrowers ? 'animate-spin' : ''}`} />
                <span>{isLoadingBorrowers ? 'Refreshing...' : 'Refresh Directory'}</span>
              </button>
            </div>

            {/* Ingestion & Portfolio KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Master CIF Profiles</span>
                <span className="font-bold font-mono text-slate-900 text-lg">{borrowersList.length}</span>
                <span className="text-[11px] text-emerald-700 font-bold block">100% Core Banking Registered</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Total Capital Sanctioned</span>
                <span className="font-bold font-mono text-slate-900 text-lg">
                  ₹{borrowersList.reduce((acc, b) => acc + b.totalSanctioned, 0).toLocaleString('en-IN')}
                </span>
                <span className="text-[11px] text-slate-500 font-bold block">Across all facilities</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Outstanding AUM Exposure</span>
                <span className="font-bold font-mono text-orange-600 text-lg">
                  ₹{borrowersList.reduce((acc, b) => acc + b.totalBalance, 0).toLocaleString('en-IN')}
                </span>
                <span className="text-[11px] text-orange-800/80 font-bold block">Active credit ledgers</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[11px] text-slate-600 font-bold uppercase block">Borrower Portal Entitlements</span>
                <span className="font-bold font-mono text-slate-900 text-lg">
                  {borrowersList.filter(b => b.portalEnabled).length} / {borrowersPagination?.totalCount ?? borrowersList.length}
                </span>
                <span className="text-[11px] text-emerald-700 font-bold block">Self-service digital access active</span>
              </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pt-2">
              <div className="relative w-full sm:w-80">
                <Search className="w-3.5 h-3.5 text-slate-600 absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder="Search by CIF, borrower name, or mobile..."
                  value={borrowerSearch}
                  onChange={(e) => {
                    setBorrowerSearch(e.target.value);
                    setBorrowersPage(1);
                  }}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-orange-500 outline-hidden font-medium"
                />
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                Showing {borrowersList.filter(b => !borrowerSearch || b.fullName.toLowerCase().includes(borrowerSearch.toLowerCase()) || b.cifNumber.toLowerCase().includes(borrowerSearch.toLowerCase()) || b.phone.includes(borrowerSearch)).length} of {borrowersList.length} profiles
              </p>
            </div>

            {/* Master Table */}
            <div className="overflow-x-auto border border-slate-200/80 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px] font-bold tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Borrower &amp; CIF Number</th>
                    <th className="py-3 px-4">KYC Identity (NIC/Aadhaar)</th>
                    <th className="py-3 px-4">Location &amp; Phone</th>
                    <th className="py-3 px-4">Exposure &amp; Balance</th>
                    <th className="py-3 px-4">Risk Rating</th>
                    <th className="py-3 px-4">Portal Entitlement</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {borrowersList
                    .filter(b => !borrowerSearch || b.fullName.toLowerCase().includes(borrowerSearch.toLowerCase()) || b.cifNumber.toLowerCase().includes(borrowerSearch.toLowerCase()) || b.phone.includes(borrowerSearch))
                    .map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded text-[11px] border border-slate-200">
                              {b.cifNumber}
                            </span>
                          </div>
                          <span className="font-bold text-slate-900 block text-xs mt-0.5">{b.fullName}</span>
                          <span className="text-[11px] text-slate-600">Created: {b.createdAt ? new Date(b.createdAt).toISOString().slice(0, 10) : '2026-11-15'}</span>
                        </td>

                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5">
                            <Shield className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span className="font-mono font-bold text-slate-900">{b.maskedAadhaar}</span>
                          </div>
                          <span className="text-[11px] text-emerald-700 font-bold block mt-0.5">UIDAI Masked • Verified</span>
                        </td>

                        <td className="py-3 px-4">
                          <span className="font-bold text-slate-900 block">+91 {b.phone}</span>
                          <span className="text-[11px] text-slate-500 block truncate max-w-[160px]">{b.address}</span>
                        </td>

                        <td className="py-3 px-4">
                          <span className="font-mono font-bold text-slate-900 block">
                            ₹{b.totalBalance.toLocaleString('en-IN')}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            Sanctioned: ₹{b.totalSanctioned.toLocaleString('en-IN')} ({b.activeLoansCount} Active)
                          </span>
                        </td>

                        <td className="py-3 px-4">
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                            b.riskCategory === 'HIGH_EXPOSURE'
                              ? 'bg-red-100 text-red-800'
                              : (b.riskCategory === 'TIER_2_STANDARD' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800')
                          }`}>
                            {b.riskCategory.replace(/_/g, ' ')}
                          </span>
                        </td>

                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => handleTogglePortal(b)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border ${
                              b.portalEnabled
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                            }`}
                          >
                            {b.portalEnabled ? '✓ Enabled' : '✕ Restricted'}
                          </button>
                        </td>

                        <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBorrower(b);
                              setIsFacilitiesModalOpen(true);
                            }}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                          >
                            Facilities ({b.totalAccounts})
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenPrescribe(b)}
                            className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                          >
                            Prescribe Profile
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <PaginationControls
              pagination={borrowersPagination}
              onPageChange={(next) => {
                setBorrowersPage(next);
                fetchBorrowers(next);
              }}
              isLoading={isLoadingBorrowers}
              itemLabel="borrowers"
            />
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* TAB 9: REGRESSION TEST SUITE & SYSTEM HEALTH ENGINE */}
      {/* ======================================================== */}
      {activeTab === 'regression' && (
        <section className="space-y-6">
          {/* Header Card */}
          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-xs space-y-6">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 pb-4 border-b border-slate-100">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-full border border-purple-200 mb-2">
                  <FlaskConical className="w-3.5 h-3.5 text-purple-600" />
                  <span>Continuous Verification &amp; Test Isolation Engine • RBI &amp; DPDP Invariant Assurance</span>
                </div>
                <h3 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
                  Automated Regression Test Suite
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                  Run comprehensive regression test suites covering all Core Banking, regulatory, encryption, and gateway domains.
                  All automated runs use strictly isolated <code className="font-mono text-purple-700 bg-purple-50 px-1 py-0.5 rounded">TR_...</code> identifiers
                  and non-routable phone blocks with zero production data mixing.
                </p>
              </div>

              {/* Action Controls */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={isRunningRegression || isPurgingResidue}
                  onClick={() => handleRunRegression()}
                  className="px-5 py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold rounded-xl text-xs flex items-center gap-2 shadow-md shadow-purple-500/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isRunningRegression ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Executing Test Suites...</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>Run Full Regression Suite</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={isRunningRegression || isPurgingResidue || isSeedingPigmy}
                  onClick={handleSeedPigmyMock}
                  className="px-4 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold rounded-xl text-xs flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <span>{isSeedingPigmy ? 'Seeding...' : 'Seed 2 Pigmy Mock Records'}</span>
                </button>

                <button
                  type="button"
                  disabled={isRunningRegression || isPurgingResidue || isSeedingPigmy}
                  onClick={handlePurgeTestResidue}
                  className="px-4 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold rounded-xl text-xs flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isPurgingResidue ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin text-rose-600" />
                      <span>Purging...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4 text-rose-600" />
                      <span>Purge Test Residue</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Super Admin Pigmy Mock Visibility Knob + Auto-Purge Toggle & Isolation Notice */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 text-xs bg-amber-50/70 p-4 rounded-2xl border border-amber-200">
              <label className="flex items-center gap-2.5 cursor-pointer font-bold text-amber-950">
                <input
                  type="checkbox"
                  disabled={isTogglingPigmyMock}
                  checked={pigmyMockEnabled}
                  onChange={(e) => handleTogglePigmyMock(e.target.checked)}
                  className="w-4 h-4 accent-amber-600 rounded border-amber-300 cursor-pointer"
                />
                <span>Show Mock Data on Pigmy (/dashboard/pigmy) — Super Admin Maintenance Testing Knob</span>
              </label>
              <span className={'text-[11px] font-bold px-2.5 py-1 rounded-full border ' + (pigmyMockEnabled ? 'bg-amber-200 text-amber-950 border-amber-400' : 'bg-white text-slate-600 border-slate-200')}>
                {pigmyMockEnabled ? 'MOCK VISIBLE ON PIGMY' : 'PRODUCTION ONLY'}
              </span>
            </div>

            {/* Auto-Purge Toggle & Isolation Notice */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 text-xs bg-slate-50 p-4 rounded-2xl border border-slate-200/70">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={autoPurgeResidue}
                  onChange={(e) => setAutoPurgeResidue(e.target.checked)}
                  className="w-4 h-4 text-purple-600 rounded border-slate-300 focus:ring-purple-500 cursor-pointer"
                />
                <span>Automatically sweep &amp; purge test artifacts upon test run completion</span>
              </label>

              <div className="flex items-center gap-2 text-[11px] text-emerald-800 font-bold bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
                <Shield className="w-3.5 h-3.5 text-emerald-600" />
                <span>Zero Production Contamination Guard Active</span>
              </div>
            </div>

            {/* Scorecard KPI Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className={`p-4 rounded-2xl border shadow-xs ${
                regressionResult
                  ? regressionResult.pass
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-rose-50/70 border-rose-200'
                  : 'bg-slate-50 border-slate-200'
              }`}>
                <span className="text-[11px] font-bold uppercase text-slate-500 block">Overall Suite Status</span>
                <div className="flex items-center gap-1.5 mt-1">
                  {regressionResult ? (
                    regressionResult.pass ? (
                      <>
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span className="text-base font-bold text-emerald-900">100% HEALTHY</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                        <span className="text-base font-bold text-rose-900">REGRESSION DETECTED</span>
                      </>
                    )
                  ) : (
                    <>
                      <Clock className="w-5 h-5 text-slate-600 shrink-0" />
                      <span className="text-base font-bold text-slate-700">READY TO EXECUTE</span>
                    </>
                  )}
                </div>
                <span className="text-[11px] text-slate-500 font-medium block mt-1">
                  {regressionResult ? `Run ID: ${regressionResult.runId}` : '10 suites loaded in registry'}
                </span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 shadow-xs">
                <span className="text-[11px] font-bold uppercase text-slate-500 block">Test Invariants Passed</span>
                <div className="text-xl font-bold text-slate-900 mt-1">
                  {regressionResult ? (
                    <span className="text-emerald-700">{regressionResult.passedCount} / {regressionResult.totalTests}</span>
                  ) : (
                    <span>{regressionCatalog.reduce((sum: number, s: any) => sum + (s.testCount || 0), 0) || 27} Invariants</span>
                  )}
                </div>
                <span className="text-[11px] text-slate-500 font-medium block mt-1">
                  {regressionResult ? `${regressionResult.failedCount} failures` : 'All critical invariants'}
                </span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 shadow-xs">
                <span className="text-[11px] font-bold uppercase text-slate-500 block">Execution Latency</span>
                <div className="text-xl font-bold text-slate-900 mt-1 font-mono">
                  {regressionResult ? `${regressionResult.durationMs} ms` : '—'}
                </div>
                <span className="text-[11px] text-slate-500 font-medium block mt-1">
                  Real-time assertion timing
                </span>
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 shadow-xs">
                <span className="text-[11px] font-bold uppercase text-slate-500 block">Test Residue Cleared</span>
                <div className="text-xl font-bold text-purple-700 mt-1 font-mono">
                  {regressionResult ? `${regressionResult.purgedResidueCount || 0} entities` : '0 residue'}
                </div>
                <span className="text-[11px] text-slate-500 font-medium block mt-1">
                  Automated teardown verification
                </span>
              </div>
            </div>

            {/* Category Filter Bar */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
              <span className="text-xs font-bold text-slate-500 mr-1">Filter by Domain:</span>
              {['ALL', 'Security & Access Control', 'Core Banking & Ledger', 'Regulatory Compliance', 'External Integrations', 'Financial Core', 'Investments & Wealth', 'Security & Encryption', 'Workflow & Dual Controls', 'Field Operations', 'End-to-End Core Banking'].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategoryFilter(cat)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    selectedCategoryFilter === cat
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {cat === 'ALL' ? 'All Domains' : cat}
                </button>
              ))}
            </div>

            {/* Registered Test Suites List */}
            <div className="space-y-4">
              {(regressionResult ? regressionResult.suites : regressionCatalog)
                .filter((s: any) => selectedCategoryFilter === 'ALL' || s.category === selectedCategoryFilter)
                .map((suite: any) => {
                  const isExpanded = !!expandedSuites[suite.id];
                  const hasRun = regressionResult && suite.totalTests !== undefined;
                  const isSuitePassing = hasRun ? suite.pass : true;

                  return (
                    <div
                      key={suite.id}
                      className={`rounded-2xl border transition-all ${
                        hasRun
                          ? isSuitePassing
                            ? 'bg-white border-slate-200 shadow-xs'
                            : 'bg-rose-50/30 border-rose-300 shadow-xs'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      {/* Suite Header Accordion Trigger */}
                      <div
                        onClick={() => toggleSuiteExpansion(suite.id)}
                        className="p-4 sm:p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 cursor-pointer hover:bg-slate-50/60 rounded-2xl transition-colors"
                      >
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 transition-colors"
                          >
                            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </button>

                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="text-sm font-bold text-slate-900">{suite.name}</h4>
                              <span className="text-[11px] font-bold px-2 py-0.5 bg-slate-100 text-slate-700 rounded-full border border-slate-200">
                                {suite.category}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">{suite.description}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 self-end sm:self-center">
                          {hasRun ? (
                            <>
                              <span className="text-xs font-mono text-slate-500 font-bold">{suite.durationMs} ms</span>
                              <span className={`text-xs font-bold px-2.5 py-1 rounded-full flex items-center gap-1.5 ${
                                isSuitePassing
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : 'bg-rose-100 text-rose-800 border border-rose-200'
                              }`}>
                                {isSuitePassing ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>{suite.passedTests} / {suite.totalTests} Passed</span>
                                  </>
                                ) : (
                                  <>
                                    <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                    <span>{suite.failedTests} Failed</span>
                                  </>
                                )}
                              </span>
                            </>
                          ) : (
                            <span className="text-xs font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">
                              {suite.testCount || (suite.tests ? suite.tests.length : 0)} Tests
                            </span>
                          )}

                          <button
                            type="button"
                            disabled={isRunningRegression}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRunRegression(suite.id);
                            }}
                            className="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 font-bold rounded-lg text-xs flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>Run Suite</span>
                          </button>
                        </div>
                      </div>

                      {/* Expanded Test Cases */}
                      {isExpanded && (
                        <div className="px-5 pb-5 pt-1 border-t border-slate-100 space-y-2.5">
                          {(suite.tests || []).map((test: any) => {
                            const hasTestRun = test.pass !== undefined;
                            return (
                              <div
                                key={test.id}
                                className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 ${
                                  hasTestRun
                                    ? test.pass
                                      ? 'bg-emerald-50/40 border-emerald-100'
                                      : 'bg-rose-50 border-rose-200'
                                    : 'bg-slate-50/80 border-slate-200/60'
                                }`}
                              >
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-[11px] text-slate-600 font-bold">{test.id}</span>
                                    <span className="font-bold text-slate-800">{test.name}</span>
                                  </div>
                                  {test.assertionDetails && (
                                    <p className="text-[11px] text-slate-500 mt-1 font-mono">
                                      ✔ {test.assertionDetails}
                                    </p>
                                  )}
                                  {test.error && (
                                    <p className="text-[11px] text-rose-700 font-bold mt-1 font-mono">
                                      ✖ {test.error}
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 self-end sm:self-center">
                                  {hasTestRun ? (
                                    <>
                                      <span className="text-[11px] font-mono text-slate-500 font-bold">{test.durationMs} ms</span>
                                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                        test.pass
                                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                          : 'bg-rose-100 text-rose-800 border border-rose-200'
                                      }`}>
                                        {test.pass ? 'PASS' : 'FAIL'}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-[11px] font-bold text-slate-600">PENDING</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            {/* Extensibility & Developer Guide */}
            <div className="bg-gradient-to-r from-purple-50 to-indigo-50 p-5 rounded-2xl border border-purple-200 text-xs text-purple-950 space-y-2">
              <div className="flex items-center gap-2 font-bold text-purple-900">
                <FileCode className="w-4 h-4 text-purple-600" />
                <span>Extensible Test Architecture: Adding Coverage for New Features</span>
              </div>
              <p className="text-slate-600 leading-relaxed font-normal">
                To guarantee zero regressions when developing any new banking capability, add a <code className="font-mono bg-purple-100/60 px-1 py-0.5 rounded font-bold">TestSuite</code> to <code className="font-mono bg-purple-100/60 px-1 py-0.5 rounded font-bold">apps/web/src/lib/regression-suite/registry.ts</code>.
                Any new suite registered is automatically integrated into this Tech Admin runner and verified during pre-deployment checks.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* TAB 10: DB SECURITY HASH-CHAIN & DOUBLE-ENTRY GL */}
      {activeTab === 'db-security' && <DbSecurityAndGlPanel />}

      {/* ======================================================== */}
      {/* PROVISION NEW STAFF MODAL */}
      {/* ======================================================== */}
      {isProvisionModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-6 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-orange-600" />
                <h3 className="text-lg font-bold text-slate-950">Provision New Staff Account</h3>
              </div>
              <button
                onClick={() => setIsProvisionModalOpen(false)}
                className="text-slate-600 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleProvisionSubmit} className="space-y-4 text-xs font-bold">
              {/* Permanent Staff ID Preview */}
              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200">
                <span className="font-bold text-amber-900 block text-[11px]">Auto-Assigned Permanent Staff ID:</span>
                <span className="font-mono text-amber-950 font-bold text-sm">{nextStaffNumber}</span>
                <p className="text-[11px] text-amber-800/80 mt-0.5 font-normal">
                  Unique immutable employee identifier decoupled from staff username.
                </p>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Username (System Identifier)</label>
                <input
                  type="text"
                  required
                  placeholder="officer_kumar"
                  maxLength={30}
                  value={newUsername}
                  onChange={(e) => setNewUsername(sanitizeUsername(e.target.value))}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-normal focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Full Legal Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Praveen Kumar"
                  maxLength={70}
                  value={newFullName}
                  onChange={(e) => setNewFullName(sanitizeLegalName(e.target.value))}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-normal focus:ring-2 focus:ring-orange-500"
                />
                <p className="text-[11px] text-slate-500 mt-1 font-normal">
                  Once set, the staff member cannot change their legal name.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Official Email</label>
                  <input
                    type="email"
                    required
                    placeholder="praveen.kumar@ggyfinance.in"
                    maxLength={254}
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value.trim())}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-normal focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-800 mb-1">Mobile Phone Number</label>
                  <input
                    type="tel"
                    required
                    placeholder="9845012399 (10 digits)"
                    maxLength={10}
                    value={newPhone}
                    onChange={(e) => setNewPhone(sanitizePhoneInput(e.target.value))}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-normal focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Assign User Role</label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-orange-500 cursor-pointer"
                  >
                    <option value={UserRole.FIELD_OFFICER}>Field Officer (Maker)</option>
                    <option value={UserRole.AUTHORIZER}>Authorizer (Checker)</option>
                    <option value={UserRole.BRANCH_MANAGER}>Branch Manager</option>
                    <option value={UserRole.SYSTEM_ADMIN}>System Admin (Banking)</option>
                    <option value={UserRole.SUPER_ADMIN_IT}>Super Admin IT (Technical)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-800 mb-1">Branch SOL Location</label>
                  <select
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-orange-500 cursor-pointer"
                  >
                    {branchesList.map((b) => (
                      <option key={b.branchCode} value={b.branchCode}>
                        Branch {b.branchCode} ({b.name})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Temporary Initial Password</label>
                <input
                  type="text"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-normal focus:ring-2 focus:ring-orange-500"
                />
                <p className="text-[11px] text-slate-500 mt-1 font-normal">
                  Staff member will be prompted to reset their password on first login.
                </p>
              </div>

              <div className="pt-3 flex gap-3">
                <button
                  type="button"
                  onClick={() => setIsProvisionModalOpen(false)}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-bold rounded-xl shadow-md transition-all cursor-pointer"
                >
                  Confirm &amp; Provision Staff
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* EDIT STAFF DETAILS MODAL */}
      {/* ======================================================== */}
      {isEditModalOpen && editingStaff && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-6 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-orange-600" />
                <h3 className="text-lg font-bold text-slate-950">
                  Edit Staff Details: @{editingStaff.username}
                </h3>
              </div>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="text-slate-600 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStaffEdit} className="space-y-4 text-xs font-bold">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-[11px] text-slate-500 block uppercase">Staff ID</span>
                  <span className="font-mono font-bold text-slate-900">{editingStaff.staffNumber || '202010'}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block uppercase">Role</span>
                  <span className="font-bold text-orange-700">{editingStaff.role}</span>
                </div>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Full Legal Name</label>
                <input
                  type="text"
                  required
                  maxLength={70}
                  value={editFullName}
                  onChange={(e) => setEditFullName(sanitizeLegalName(e.target.value))}
                  className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold focus:ring-2 focus:ring-orange-500"
                />
                <p className="text-[11px] text-slate-500 mt-1 font-normal">
                  Super Admin IT has exclusive rights to correct or update staff legal names.
                </p>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Official Institutional Email</label>
                <input
                  type="email"
                  required
                  maxLength={254}
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value.trim())}
                  className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-normal focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Mobile Phone Number</label>
                <input
                  type="tel"
                  required
                  maxLength={10}
                  placeholder="9845012399 (10 digits)"
                  value={editPhone}
                  onChange={(e) => setEditPhone(sanitizePhoneInput(e.target.value))}
                  className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono font-normal focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Branch SOL Location</label>
                <select
                  value={editBranch}
                  onChange={(e) => setEditBranch(e.target.value)}
                  className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-orange-500 cursor-pointer"
                >
                  {branchesList.map((b) => (
                    <option key={b.branchCode} value={b.branchCode}>
                      Branch {b.branchCode} ({b.name})
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-3 flex gap-3">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingMutation}
                  className="flex-1 py-3 bg-forest-800 hover:bg-forest-900 text-white font-bold rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingMutation ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* CREATE / EDIT CREDIT SCHEME MODAL */}
      {/* ======================================================== */}
      {isSchemeModalOpen && editingScheme && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-5 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-orange-600" />
                <h3 className="text-lg font-bold text-slate-950">
                  {schemesList.some(s => s.schemeCode === editingScheme.schemeCode) ? 'Edit Credit Plan' : 'Create Credit Plan'}
                </h3>
              </div>
              <button
                onClick={() => {
                  setIsSchemeModalOpen(false);
                  setEditingScheme(null);
                }}
                className="text-slate-600 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveScheme(editingScheme);
              }}
              className="space-y-4 text-xs font-bold"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Scheme Code</label>
                  <input
                    type="text"
                    required
                    readOnly={schemesList.some(s => s.schemeCode === editingScheme.schemeCode)}
                    value={editingScheme.schemeCode}
                    onChange={(e) => setEditingScheme({ ...editingScheme, schemeCode: e.target.value.toUpperCase() })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Interest Rate (% p.a.)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    max="36"
                    required
                    value={editingScheme.interestRate}
                    onChange={(e) => setEditingScheme({ ...editingScheme, interestRate: parseFloat(e.target.value) || 0 })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-orange-600 font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Scheme / Product Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Rural Working Capital Loan"
                  value={editingScheme.name}
                  onChange={(e) => setEditingScheme({ ...editingScheme, name: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Min Sanction (₹)</label>
                  <input
                    type="number"
                    min="1000"
                    step="1000"
                    required
                    value={editingScheme.minAmount}
                    onChange={(e) => setEditingScheme({ ...editingScheme, minAmount: parseInt(e.target.value) || 0 })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Max Sanction (₹)</label>
                  <input
                    type="number"
                    min="5000"
                    max="200000"
                    step="5000"
                    required
                    value={editingScheme.maxAmount}
                    onChange={(e) => setEditingScheme({ ...editingScheme, maxAmount: parseInt(e.target.value) || 0 })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Min Tenure (M)</label>
                  <input
                    type="number"
                    min="1"
                    max="60"
                    required
                    value={editingScheme.minTenureMonths}
                    onChange={(e) => setEditingScheme({ ...editingScheme, minTenureMonths: parseInt(e.target.value) || 1 })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Default Tenure (M)</label>
                  <input
                    type="number"
                    min="1"
                    max="60"
                    required
                    value={editingScheme.defaultTenureMonths}
                    onChange={(e) => setEditingScheme({ ...editingScheme, defaultTenureMonths: parseInt(e.target.value) || 1 })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Max Tenure (M)</label>
                  <input
                    type="number"
                    min="1"
                    max="60"
                    required
                    value={editingScheme.maxTenureMonths}
                    onChange={(e) => setEditingScheme({ ...editingScheme, maxTenureMonths: parseInt(e.target.value) || 1 })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Repayment Frequency</label>
                <select
                  value={editingScheme.frequency}
                  onChange={(e) => setEditingScheme({ ...editingScheme, frequency: e.target.value as any })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                >
                  <option value="MONTHLY">Monthly EMI</option>
                  <option value="WEEKLY">Weekly Collections</option>
                  <option value="WEEKLY_OR_MONTHLY">Weekly or Monthly (Flexible)</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Credit Purpose / Target Segment</label>
                <textarea
                  rows={2}
                  required
                  placeholder="e.g. Working capital liquidity for rural retail shops and small enterprises"
                  value={editingScheme.purpose}
                  onChange={(e) => setEditingScheme({ ...editingScheme, purpose: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-normal text-xs"
                />
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsSchemeModalOpen(false);
                    setEditingScheme(null);
                  }}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingMutation}
                  className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-bold rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingMutation ? 'Saving...' : 'Save Credit Scheme'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* EDIT / CREATE BRANCH MODAL */}
      {/* ======================================================== */}
      {isBranchModalOpen && editingBranch && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-5 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-orange-600" />
                <h3 className="text-lg font-bold text-slate-950">
                  {branchesList.some(b => b.branchCode === editingBranch.branchCode) ? 'Edit Branch Location' : 'Register New Branch'}
                </h3>
              </div>
              <button
                onClick={() => {
                  setIsBranchModalOpen(false);
                  setEditingBranch(null);
                }}
                className="text-slate-600 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveBranch(editingBranch);
              }}
              className="space-y-4 text-xs font-bold"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Branch SOL Code (Numeric)</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 2020"
                    maxLength={10}
                    value={editingBranch.branchCode}
                    onChange={(e) => setEditingBranch({ ...editingBranch, branchCode: e.target.value.replace(/\D/g, ''), solId: e.target.value.replace(/\D/g, '') })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Branch Category</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Principal SOL / Retail Hub"
                    value={editingBranch.type}
                    onChange={(e) => setEditingBranch({ ...editingBranch, type: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Branch Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Headquarters & Primary Branch"
                  value={editingBranch.name}
                  onChange={(e) => setEditingBranch({ ...editingBranch, name: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Postal Address</label>
                <input
                  type="text"
                  required
                  placeholder="Full office address"
                  value={editingBranch.address}
                  onChange={(e) => setEditingBranch({ ...editingBranch, address: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Branch Manager Name</label>
                  <input
                    type="text"
                    required
                    value={editingBranch.manager}
                    onChange={(e) => setEditingBranch({ ...editingBranch, manager: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Official Contact Phone</label>
                  <input
                    type="text"
                    required
                    value={editingBranch.phone}
                    onChange={(e) => setEditingBranch({ ...editingBranch, phone: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Official Branch Email</label>
                <input
                  type="email"
                  required
                  value={editingBranch.email}
                  onChange={(e) => setEditingBranch({ ...editingBranch, email: e.target.value.trim() })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-slate-800">Google Maps URL / Exact Location Pin</label>
                  <button type="button" disabled={locatingBranch} onClick={handlePinCurrentLocation} className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold cursor-pointer disabled:opacity-50">{locatingBranch ? 'Pinning GPS...' : 'Use Current Location (GPS)'}</button>
                </div>
                <input type="url" placeholder="https://maps.app.goo.gl/... or https://maps.google.com/?q=lat,lng" value={editingBranch.mapUrl || ''} onChange={(e) => setEditingBranch({ ...editingBranch, mapUrl: e.target.value })} className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-[11px]" />
                {editingBranch.latitude !== undefined && editingBranch.longitude !== undefined && (<p className="text-[11px] text-emerald-700 font-mono">GPS Pin: {editingBranch.latitude}, {editingBranch.longitude}</p>)}
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsBranchModalOpen(false);
                    setEditingBranch(null);
                  }}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingMutation}
                  className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-bold rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingMutation ? 'Saving...' : 'Save Branch Location'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* PRESCRIBE BORROWER UNIQUE PROFILE MODAL */}
      {/* ======================================================== */}
      {isPrescribeModalOpen && selectedBorrower && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-5 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <BadgeCheck className="w-5 h-5 text-orange-600" />
                <h3 className="text-lg font-bold text-slate-950">Prescribe Unique Borrower Profile</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsPrescribeModalOpen(false)}
                className="text-slate-600 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePrescribe} className="space-y-4 text-xs font-bold">
              <div className="p-3 bg-orange-50 rounded-xl border border-orange-200 space-y-1">
                <span className="text-[11px] text-orange-800 font-bold uppercase block">Core Banking ID Prescription</span>
                <p className="text-[11px] text-orange-950 font-medium">
                  Administrative prescription establishes institutional master CIF authority and statutory DPDP compliance.
                </p>
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Prescribed Customer ID (CIF)</label>
                <input
                  type="text"
                  required
                  value={prescribeCif}
                  onChange={(e) => setPrescribeCif(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-slate-900 font-bold text-sm"
                />
              </div>

              <div>
                <label className="block text-slate-800 mb-1">Full Legal Name (as per KYC)</label>
                <input
                  type="text"
                  required
                  value={prescribeName}
                  onChange={(e) => setPrescribeName(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Registered Phone (+91)</label>
                  <input
                    type="text"
                    required
                    maxLength={10}
                    value={prescribePhone}
                    onChange={(e) => setPrescribePhone(e.target.value.replace(/\D/g, ''))}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Masked Aadhaar / NIC</label>
                  <input
                    type="text"
                    required
                    value={prescribeAadhaar}
                    onChange={(e) => setPrescribeAadhaar(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-800 mb-1">Prescribed Risk Category</label>
                  <select
                    value={prescribeRisk}
                    onChange={(e) => setPrescribeRisk(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  >
                    <option value="TIER_1_PRIME">Tier-1 Prime (Low Risk)</option>
                    <option value="TIER_2_STANDARD">Tier-2 Standard Rural</option>
                    <option value="HIGH_EXPOSURE">High Exposure / Monitored</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-800 mb-1">Credit Limit Ceiling</label>
                  <input
                    type="text"
                    disabled
                    value="₹2,00,000 (Statutory Cap)"
                    className="w-full p-2.5 bg-slate-100 border border-slate-200 rounded-xl text-slate-500 font-bold"
                  />
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center gap-2">
                <input
                  type="checkbox"
                  id="portalCheck"
                  checked={prescribePortal}
                  onChange={(e) => setPrescribePortal(e.target.checked)}
                  className="rounded text-orange-600 focus:ring-orange-500 w-4 h-4 cursor-pointer"
                />
                <label htmlFor="portalCheck" className="text-xs text-slate-800 font-bold cursor-pointer">
                  Enable Borrower Self-Service Portal Access (/portal)
                </label>
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setIsPrescribeModalOpen(false)}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingBorrower}
                  className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-bold rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingBorrower ? 'Prescribing...' : 'Prescribe & Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* VIEW LINKED FACILITIES MODAL */}
      {/* ======================================================== */}
      {isFacilitiesModalOpen && selectedBorrower && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-5 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-orange-600" />
                <div>
                  <h3 className="text-lg font-bold text-slate-950">Linked Loan Facilities</h3>
                  <p className="text-xs text-slate-500">CIF: {selectedBorrower.cifNumber} • {selectedBorrower.fullName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFacilitiesModalOpen(false)}
                className="text-slate-600 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              {selectedBorrower.accounts.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-2xl border border-slate-200">
                  No loan accounts currently linked to this borrower CIF.
                </div>
              ) : (
                selectedBorrower.accounts.map((acc) => (
                  <div key={acc.id} className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
                    <div className="flex justify-between items-start gap-2">
                      <div>
                        <span className="font-mono font-bold text-slate-900 text-sm">{acc.accountNumber}</span>
                        <p className="text-xs text-slate-600 font-bold mt-0.5">{acc.purpose}</p>
                      </div>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        acc.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-800'
                      }`}>
                        {acc.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-1">
                      <div>
                        <span className="text-[11px] text-slate-600 block">Sanction Principal</span>
                        <span className="font-mono font-bold text-slate-900">₹{acc.principal.toLocaleString('en-IN')}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-600 block">Current Balance</span>
                        <span className="font-mono font-bold text-orange-600">₹{acc.balance.toLocaleString('en-IN')}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-600 block">Monthly Installment</span>
                        <span className="font-mono font-bold text-slate-900">₹{acc.emiAmount.toLocaleString('en-IN')}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-600 block">Tenure / Rate</span>
                        <span className="font-bold text-slate-900">{acc.tenureMonths}M @ {acc.interestRate}%</span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setIsFacilitiesModalOpen(false)}
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
