'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  UserRole,
  UserSession,
  sanitizePhoneInput,
  sanitizeLegalName,
  isValidMobile,
  isValidEmail,
  isValidLegalName
} from '@nbfc/shared';
import {
  Smartphone,
  ShieldCheck,
  Shield,
  LogOut,
  FileCheck2,
  Users,
  ArrowLeftRight,
  Settings,
  ShieldAlert,
  ArrowRight,
  Briefcase,
  Mail,
  User,
  KeyRound,
  Lock,
  CheckCircle2,
  AlertCircle,
  X,
  BadgeCheck,
  Home,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sun,
  Moon,
  Building2,
  Layers,
  Activity,
  TrendingUp,
  BookOpen,
  FlaskConical,
  Printer
} from 'lucide-react';
import { getWorkspaceRouteForRole } from '../../lib/staff';
import { GGYBrandMark } from '../../components/brand-mark';
import { saveStaffDirectory, getStaffDirectorySync } from '../../lib/staff';
import { recordAuditLog } from '../../lib/audit';

type NavGroup =
  | 'Operations'
  | 'Lending & Deposits'
  | 'Intelligence & Admin'
  | 'Communications'
  | 'Platform & Branding'
  | 'Access & Operations'
  | 'Systems & Audit';

interface NavTab {
  href: string;
  label: string;
  group: NavGroup;
  keywords?: string;
  itAdminTab?: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
  badge?: string;
}

const NAV_GROUPS: NavGroup[] = [
  'Operations',
  'Lending & Deposits',
  'Intelligence & Admin',
  'Communications',
  'Platform & Branding',
  'Access & Operations',
  'Systems & Audit'
];

const ALL_TABS: NavTab[] = [
  {
    href: '/dashboard/it-admin?tab=institution',
    itAdminTab: 'institution',
    label: 'Institution & Branding',
    group: 'Platform & Branding',
    keywords: 'organization logo branding registration',
    icon: Building2,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=schemes',
    itAdminTab: 'schemes',
    label: 'Credit Schemes',
    group: 'Platform & Branding',
    keywords: 'loan schemes interest tenure',
    icon: Layers,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=branches',
    itAdminTab: 'branches',
    label: 'Branch SOLs',
    group: 'Platform & Branding',
    keywords: 'branches sol hub address',
    icon: Building2,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=staff',
    itAdminTab: 'staff',
    label: 'Staff Directory',
    group: 'Access & Operations',
    keywords: 'users staff roles password reset provision',
    icon: Users,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=borrowers',
    itAdminTab: 'borrowers',
    label: 'Borrower Provisioning',
    group: 'Access & Operations',
    keywords: 'borrowers cif portal credentials',
    icon: BadgeCheck,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=mutual-funds',
    itAdminTab: 'mutual-funds',
    label: 'Mutual Funds (AMFI)',
    group: 'Access & Operations',
    keywords: 'amfi nav sync mutual funds',
    icon: TrendingUp,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=gateways',
    itAdminTab: 'gateways',
    label: 'Technical Gateways',
    group: 'Systems & Audit',
    keywords: 'sms whatsapp webhook email gateway',
    icon: Settings,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=telemetry',
    itAdminTab: 'telemetry',
    label: 'Audit & Governance',
    group: 'Systems & Audit',
    keywords: 'audit logs security events telemetry',
    icon: Activity,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=db-security',
    itAdminTab: 'db-security',
    label: 'DB Security & GL',
    group: 'Systems & Audit',
    keywords: 'database security general ledger rls',
    icon: Shield,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/it-admin?tab=regression',
    itAdminTab: 'regression',
    label: 'Regression Test Suite',
    group: 'Systems & Audit',
    keywords: 'tests regression purge isolation',
    icon: FlaskConical,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/docs',
    label: 'Technical Docs & Specs',
    group: 'Systems & Audit',
    keywords: 'docs architecture rbac spec runbook migration dfd',
    icon: BookOpen,
    roles: [UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/workspace',
    label: 'My Daily Workspace',
    group: 'Operations',
    keywords: 'home dashboard tasks overview',
    icon: Briefcase,
    roles: [UserRole.FIELD_OFFICER, UserRole.AUTHORIZER, UserRole.BRANCH_MANAGER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/field',
    label: 'Field Agent PWA',
    group: 'Operations',
    keywords: 'onboarding upi doorstep collection kyc',
    icon: Smartphone,
    roles: [UserRole.FIELD_OFFICER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/approvals',
    label: 'Approvals Queue',
    group: 'Operations',
    keywords: 'checker 4-eyes sanction verify',
    icon: FileCheck2,
    roles: [UserRole.BRANCH_MANAGER, UserRole.AUTHORIZER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/accounts',
    label: 'Accounts & Loans',
    group: 'Lending & Deposits',
    keywords: 'loan lifecycle cif borrower guarantor',
    icon: Users,
    roles: [UserRole.BRANCH_MANAGER, UserRole.AUTHORIZER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/transactions',
    label: 'Ledger & Transactions',
    group: 'Lending & Deposits',
    keywords: 'credit debit utr cash receipt',
    icon: ArrowLeftRight,
    roles: [UserRole.BRANCH_MANAGER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/investors',
    label: 'Partner / Investor Capital',
    group: 'Lending & Deposits',
    keywords: 'investor partner capital dividend interest passive',
    icon: Briefcase,
    roles: [UserRole.BRANCH_MANAGER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/cheques',
    label: 'Cheques & Recon',
    group: 'Lending & Deposits',
    keywords: 'cheque issued reconciliation clearing',
    icon: BadgeCheck,
    roles: [UserRole.BRANCH_MANAGER, UserRole.AUTHORIZER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/deposits',
    label: 'Fixed & Recurring Deposits',
    group: 'Lending & Deposits',
    keywords: 'fd rd maturity interest',
    icon: ShieldCheck,
    roles: [UserRole.BRANCH_MANAGER, UserRole.AUTHORIZER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/pigmy',
    label: 'Pigmy Daily Matrix',
    group: 'Lending & Deposits',
    keywords: 'pigmy daily deposit collection matrix',
    icon: Briefcase,
    roles: [UserRole.FIELD_OFFICER, UserRole.AUTHORIZER, UserRole.BRANCH_MANAGER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/print',
    label: 'Print Center',
    group: 'Lending & Deposits',
    keywords: 'print receipt passbook certificate deposit',
    icon: Printer,
    roles: [UserRole.BRANCH_MANAGER, UserRole.AUTHORIZER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/analytics',
    label: 'Portfolio Analytics',
    group: 'Intelligence & Admin',
    keywords: 'reports aum npa sma intelligence',
    icon: ShieldCheck,
    roles: [UserRole.BRANCH_MANAGER, UserRole.AUTHORIZER, UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/audit',
    label: 'Audit & Forensic Trail',
    group: 'Intelligence & Admin',
    keywords: 'audit logs forensic security events governance trail',
    icon: Lock,
    roles: [UserRole.SYSTEM_ADMIN, UserRole.SUPER_ADMIN_IT]
  },
  {
    href: '/dashboard/compliance',
    label: 'Compliance & Statutory',
    group: 'Intelligence & Admin',
    keywords: 'karnataka rbi shadow enforce readiness form4 form5 pawnbroker kfs cron',
    icon: ShieldCheck,
    roles: [UserRole.SUPER_ADMIN_IT, UserRole.SYSTEM_ADMIN, UserRole.BRANCH_MANAGER]
  },
  {
    href: '/dashboard/settings',
    label: 'CBS & CIF Config',
    group: 'Intelligence & Admin',
    keywords: 'core banking configuration settings',
    icon: Settings,
    roles: [UserRole.SYSTEM_ADMIN]
  },
  {
    href: '/dashboard/mailbox',
    label: 'Staff Mailbox',
    group: 'Communications',
    keywords: 'mail inbox messages alerts',
    icon: Mail,
    roles: [UserRole.FIELD_OFFICER, UserRole.AUTHORIZER, UserRole.BRANCH_MANAGER, UserRole.SYSTEM_ADMIN]
  }
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<UserSession | null>(null);
  const [mounted, setMounted] = useState(false);
  const [unreadMailCount, setUnreadMailCount] = useState<number>(0);

  // Concept A: Collapsible Sidebar & Ctrl+K Quick Jump State
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isQuickJumpOpen, setIsQuickJumpOpen] = useState(false);
  const [quickJumpQuery, setQuickJumpQuery] = useState('');
  const [menuTheme, setMenuTheme] = useState<'light' | 'dark'>('light');
  const [activeItAdminTab, setActiveItAdminTab] = useState('institution');
  const [productPerms, setProductPerms] = useState({
    enableSavingsAccounts: false,
    enableFixedDeposits: false,
    enableRecurringDeposits: false
  });
  const [productPermsLoaded, setProductPermsLoaded] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  useEffect(() => {
    let mounted = true;
    let ctrl: AbortController | null = null;
    const loadPerms = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      fetch('/api/config', { cache: 'no-store', signal: ctrl.signal })
        .then((r) => r.json())
        .then((d) => {
          if (!mounted) return;
          if (d.success && d.config) {
            setProductPerms({
              enableSavingsAccounts: d.config.enableSavingsAccounts === true,
              enableFixedDeposits: d.config.enableFixedDeposits === true,
              enableRecurringDeposits: d.config.enableRecurringDeposits === true
            });
          }
          setProductPermsLoaded(true);
        })
        .catch(() => {
          if (mounted) setProductPermsLoaded(true);
        });
    };
    loadPerms();
    window.addEventListener('nbfc_config_updated', loadPerms);
    return () => {
      mounted = false;
      ctrl?.abort();
      window.removeEventListener('nbfc_config_updated', loadPerms);
    };
  }, []);

  useEffect(() => {
    const syncItTab = () => {
      const t = new URLSearchParams(window.location.search).get('tab');
      setActiveItAdminTab(t || 'institution');
    };
    const onItTabEvent = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail) setActiveItAdminTab(detail);
    };
    syncItTab();
    window.addEventListener('popstate', syncItTab);
    window.addEventListener('ggy_it_admin_tab', onItTabEvent);
    return () => {
      window.removeEventListener('popstate', syncItTab);
      window.removeEventListener('ggy_it_admin_tab', onItTabEvent);
    };
  }, [pathname]);

  useEffect(() => {
    try {
      if (localStorage.getItem('ggy_sidebar_collapsed') === 'true') {
        setIsSidebarCollapsed(true);
      }
      const savedTheme = localStorage.getItem('ggy_menu_theme');
      if (savedTheme === 'dark' || savedTheme === 'light') {
        setMenuTheme(savedTheme);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleMenuTheme = () => {
    setMenuTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('ggy_menu_theme', next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    setIsMobileSidebarOpen(false);
    setIsQuickJumpOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickJumpQuery('');
        setIsQuickJumpOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setIsQuickJumpOpen(false);
        setIsMobileSidebarOpen(false);
        setIsProfileModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleDesktopSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ggy_sidebar_collapsed', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Profile Modal State
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<'DETAILS' | 'PASSWORD'>('DETAILS');
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  const syncActiveSession = () => {
    const raw = localStorage.getItem('nbfc_staff_session');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);

        // Security check: verify account is still active in directory AND sync updated profile info
        const rawDir = localStorage.getItem('nbfc_staff_directory');
        if (rawDir) {
          const dir = JSON.parse(rawDir);
          const userInDir = dir.find((u: any) => u.username === parsed.username);
          if (userInDir) {
            if (!userInDir.isActive) {
              localStorage.removeItem('nbfc_staff_session');
              router.push('/login');
              return;
            }
            // Symmetrically synchronize any profile modifications (name, email, phone) into active session
            if (
              (userInDir.fullName && userInDir.fullName !== parsed.fullName) ||
              (userInDir.email && userInDir.email !== parsed.email) ||
              (userInDir.phone && userInDir.phone !== parsed.phone)
            ) {
              parsed.fullName = userInDir.fullName;
              parsed.email = userInDir.email;
              parsed.phone = userInDir.phone;
              localStorage.setItem('nbfc_staff_session', JSON.stringify(parsed));
            }
          }
        }

        setSession(parsed);

        // Automatic redirect if SUPER_ADMIN_IT lands on /dashboard or /dashboard/workspace
        if (parsed.role === UserRole.SUPER_ADMIN_IT && (pathname === '/dashboard' || pathname === '/dashboard/workspace')) {
          router.replace('/dashboard/it-admin');
          return;
        }
      } catch (e) {
        router.push('/login');
      }
    } else {
      router.push('/login');
    }
  };

  useEffect(() => {
    setMounted(true);
    syncActiveSession();

    // Dynamic unread count listener
    const syncMailboxCount = () => {
      try {
        const rawMsgs = localStorage.getItem('nbfc_staff_messages');
        if (rawMsgs) {
          const parsed = JSON.parse(rawMsgs);
          if (Array.isArray(parsed)) {
            setUnreadMailCount(parsed.filter((m: any) => !m.isRead).length);
          }
        }
      } catch (e) {
        // ignore
      }
    };

    syncMailboxCount();
    window.addEventListener('storage', syncMailboxCount);
    window.addEventListener('storage', syncActiveSession);
    window.addEventListener('nbfc_session_updated', syncActiveSession);
    window.addEventListener('nbfc_staff_updated', syncActiveSession);
    window.addEventListener('nbfc_messages_updated', syncMailboxCount);

    return () => {
      window.removeEventListener('storage', syncMailboxCount);
      window.removeEventListener('storage', syncActiveSession);
      window.removeEventListener('nbfc_session_updated', syncActiveSession);
      window.removeEventListener('nbfc_staff_updated', syncActiveSession);
      window.removeEventListener('nbfc_messages_updated', syncMailboxCount);
    };
  }, [pathname, router]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    localStorage.removeItem('nbfc_staff_session');
    router.push('/login');
  };

  const handleOpenProfileModal = () => {
    setProfileError('');
    setProfileSuccess('');
    setProfileTab('DETAILS');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setEditFullName(session?.fullName || 'System Administrator');
    setEditEmail(session?.email || 'it.admin@ggyfinance.in');
    setEditPhone(session?.phone || '9800000000');
    setIsProfileModalOpen(true);
  };

  const handleSaveProfileDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingProfile) return;
    setProfileError('');
    setProfileSuccess('');

    if (!isValidEmail(editEmail)) {
      setProfileError('Please enter a valid official email address (e.g. name@ggyfinance.in).');
      return;
    }

    if (!isValidMobile(editPhone)) {
      setProfileError('Mobile phone number must be exactly 10 digits starting with 6, 7, 8, or 9.');
      return;
    }

    const canEditName = session?.role === UserRole.SUPER_ADMIN_IT || session?.role === UserRole.SYSTEM_ADMIN;

    if (canEditName && !isValidLegalName(editFullName)) {
      setProfileError('Full legal name must be 2-70 characters (letters, spaces, dots, single quotes, hyphens only).');
      return;
    }

    if (!session) return;
    setIsSavingProfile(true);

    try {
      const rawDir = localStorage.getItem('nbfc_staff_directory');
      const dir = rawDir ? JSON.parse(rawDir) : [];

      // Determine full name
      const finalFullName = canEditName && editFullName.trim() ? editFullName.trim() : (session.fullName || 'System Administrator');

      const profRes = await fetch('/api/auth/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: editEmail.trim(),
          phone: editPhone.trim(),
          ...(canEditName ? { fullName: finalFullName } : {})
        })
      });
      const profData = await profRes.json();
      if (!profRes.ok || !profData.success) {
        setProfileError(profData.message || 'Failed to persist profile changes to server.');
        return;
      }

      // Persist directory, session, and state only after server confirmation
      const updatedDir = dir.map((u: any) => {
        if (u.username === session.username || u.id === session.userId) {
          return {
            ...u,
            fullName: finalFullName,
            email: editEmail.trim(),
            phone: editPhone.trim()
          };
        }
        return u;
      });
      localStorage.setItem('nbfc_staff_directory', JSON.stringify(updatedDir));

      const updatedSession = {
        ...session,
        fullName: finalFullName,
        email: editEmail.trim(),
        phone: editPhone.trim()
      };
      localStorage.setItem('nbfc_staff_session', JSON.stringify(updatedSession));
      setSession(updatedSession);

      // Append immutable audit log
      const rawAudit = localStorage.getItem('nbfc_audit_trail');
      const audits = rawAudit ? JSON.parse(rawAudit) : [];
      const newAudit = {
        id: `aud-${Date.now()}`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
        category: canEditName ? 'INTENDED_ADMIN_UPDATE' : 'OPERATIONAL_BANKING_EVENT',
        action: 'PROFILE_UPDATED',
        actorStaffNumber: session.staffNumber || '202010',
        actorUsername: session.username,
        actorRole: session.role,
        target: session.staffNumber || session.username,
        details: canEditName
          ? `Administrator ${session.username} updated profile identity (Name: ${finalFullName}, Email: ${editEmail.trim()})`
          : `Staff user ${session.username} updated contact details (Email: ${editEmail.trim()}, Phone: ${editPhone.trim()})`,
        ip: '127.0.0.1'
      };
      localStorage.setItem('nbfc_audit_trail', JSON.stringify([newAudit, ...audits]));

      // Emit events
      window.dispatchEvent(new Event('nbfc_session_updated'));
      window.dispatchEvent(new Event('nbfc_audit_updated'));

      setProfileSuccess('Profile details successfully updated and synchronized!');
      setTimeout(() => {
        setIsProfileModalOpen(false);
      }, 1200);
    } catch {
      setProfileError('Failed to save profile updates.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingProfile) return;
    setProfileError('');
    setProfileSuccess('');

    if (newPassword.length < 8) {
      setProfileError('New password must be at least 8 characters long.');
      return;
    }

    if (newPassword.length > 128) {
      setProfileError('Password cannot exceed 128 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setProfileError('New passwords do not match. Please retype carefully.');
      return;
    }

    const hasUpper = /[A-Z]/.test(newPassword);
    const hasLower = /[a-z]/.test(newPassword);
    const hasDigit = /\d/.test(newPassword);
    const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);
    if (!hasUpper || !hasLower || !hasDigit || !hasSpecial) {
      setProfileError('Password must contain at least one uppercase letter, one lowercase letter, one digit, and one special character.');
      return;
    }

    if (newPassword === currentPassword) {
      setProfileError('Your new confidential password must be different from your current password.');
      return;
    }

    if (!session) return;
    setIsSavingProfile(true);

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: session.username,
          currentPassword,
          newPassword
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setProfileError(data.message || 'Current password verification failed.');
        return;
      }

      recordAuditLog({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'PASSWORD_CHANGED',
        target: session.staffNumber || session.username,
        details: `Password changed securely in cloud directory by staff member @${session.username}`
      });

      setProfileSuccess('Password successfully updated in CBS core!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        setIsProfileModalOpen(false);
        setProfileSuccess('');
      }, 1500);
    } catch {
      setProfileError('Failed to change password. Please check network connection.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const userRole = session?.role || UserRole.FIELD_OFFICER;

  const depositsModuleEnabled = productPerms.enableFixedDeposits || productPerms.enableRecurringDeposits;

  // Filter tabs visible strictly to this specific role and active regulatory product permissions
  const visibleTabs = ALL_TABS.filter(
    (tab) => tab.roles.includes(userRole) && (tab.href !== '/dashboard/deposits' || depositsModuleEnabled)
  );

  // Check if current route is authorized for this user and product permissions
  const currentTabConfig = ALL_TABS.find((tab) => {
    const baseHref = tab.href.split('?')[0];
    return pathname === baseHref || (baseHref !== '/dashboard' && pathname.startsWith(baseHref));
  });
  const isAuthorized =
    (!currentTabConfig || currentTabConfig.roles.includes(userRole)) &&
    (!pathname.startsWith('/dashboard/deposits') || !productPermsLoaded || depositsModuleEnabled);

  const getDefaultRouteForRole = (role: UserRole) => {
    if (role === UserRole.SUPER_ADMIN_IT) {
      return '/dashboard/it-admin';
    }
    return '/dashboard/workspace';
  };

  const getTabBadge = (tab: NavTab) => {
    if (tab.href === '/dashboard/mailbox') {
      return unreadMailCount > 0 ? String(unreadMailCount) : undefined;
    }
    return tab.badge;
  };

  const quickJumpResults = visibleTabs.filter((tab) => {
    const q = quickJumpQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      tab.label.toLowerCase().includes(q) ||
      tab.group.toLowerCase().includes(q) ||
      (tab.keywords && tab.keywords.toLowerCase().includes(q))
    );
  });

  const isMenuDark = menuTheme === 'dark';

  const renderSidebarNav = (collapsed: boolean, onNavigate?: () => void) => (
    <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5" aria-label="Dashboard modules">
      {NAV_GROUPS.map((group) => {
        const items = visibleTabs.filter((t) => t.group === group);
        if (items.length === 0) return null;

        return (
          <div key={group} className="space-y-1">
            {!collapsed && (
              <div className="px-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                {group}
              </div>
            )}
            {items.map((tab) => {
              const Icon = tab.icon;
              const isActive = tab.itAdminTab
                ? pathname === '/dashboard/it-admin' && activeItAdminTab === tab.itAdminTab
                : pathname === tab.href;
              const badge = getTabBadge(tab);

              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  onClick={() => {
                    if (tab.itAdminTab) {
                      setActiveItAdminTab(tab.itAdminTab);
                      window.dispatchEvent(new CustomEvent('ggy_it_admin_tab', { detail: tab.itAdminTab }));
                    }
                    onNavigate?.();
                  }}
                  title={collapsed ? tab.label : undefined}
                  className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs transition-all ${
                    collapsed ? 'justify-center px-2' : 'justify-between'
                  } ${
                    isActive
                      ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white font-bold shadow-xs'
                      : isMenuDark
                        ? 'text-slate-200 hover:bg-slate-800 hover:text-white font-medium'
                        : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-950 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive
                          ? 'text-white'
                          : isMenuDark
                            ? 'text-slate-600 group-hover:text-orange-400'
                            : 'text-slate-500 group-hover:text-orange-600'
                      }`}
                    />
                    {!collapsed && <span className="truncate">{tab.label}</span>}
                  </span>
                  {badge && !collapsed && (
                    <span
                      className={`text-[11px] font-bold px-1.5 py-0.2 rounded-full ${
                        isActive ? 'bg-white/20 text-white' : 'bg-orange-500 text-white'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                  {badge && collapsed && (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-orange-500" />
                  )}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-white flex flex-col overflow-x-hidden">
      {/* Top Utility Bar: Saffron-Orange Home-Matched Header */}
      <header className="bg-gradient-to-r from-orange-500 via-orange-600 to-amber-600 text-white border-b border-orange-700/40 sticky top-0 z-50 shadow-md">
        <div className="w-full px-3 sm:px-6 flex justify-between items-center h-16 gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            {/* Mobile Drawer Toggle */}
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen((prev) => !prev)}
              className="lg:hidden p-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white cursor-pointer shrink-0"
              aria-label="Toggle navigation menu"
            >
              {isMobileSidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>

            {/* Desktop Sidebar Collapse Toggle */}
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              className="hidden lg:inline-flex p-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white transition-colors cursor-pointer shrink-0"
              title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {isSidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            <Link
              href="/"
              className="flex items-center gap-2 group rounded-lg px-1.5 py-1 hover:bg-white/15 transition-colors shrink-0"
              title="Switch to Public Home Page"
            >
              <GGYBrandMark size="sm" />
              <span className="font-bold text-sm tracking-tight text-white hidden sm:inline">GGY Finance</span>
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-bold text-white bg-white/20 px-2 py-0.5 rounded-md border border-white/30 group-hover:bg-white/30">
                <Home className="w-3 h-3 text-white" />
                <span className="hidden md:inline">Home</span>
              </span>
            </Link>
            <span className="text-xs text-white/60 hidden md:inline">•</span>
            <span className="hidden md:inline-flex text-xs bg-black/15 text-white py-0.5 px-2.5 rounded-full border border-white/25 font-medium shrink-0">
              Branch: <strong className="ml-1">{mounted ? (session?.branchCode || '2020') : '2020'}</strong>
            </span>
            <span className="hidden 2xl:inline-flex items-center gap-1.5 text-[11px] bg-bankGreen-950/90 text-amber-200 py-0.5 px-2.5 rounded-full border border-white/20 font-mono font-bold shrink-0">
              ROLE: <strong>{mounted ? userRole : '...'}</strong>
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Quick Jump Search Trigger */}
            <button
              type="button"
              onClick={() => {
                setQuickJumpQuery('');
                setIsQuickJumpOpen(true);
              }}
              className="inline-flex items-center gap-1.5 text-xs bg-white/15 hover:bg-white/25 text-white py-1.5 px-2 sm:px-2.5 rounded-lg border border-white/25 transition-colors cursor-pointer"
              title="Quick Jump to any module (Ctrl+K)"
              aria-label="Quick Jump"
            >
              <Search className="w-3.5 h-3.5 text-white" />
              <span className="hidden xl:inline">Quick Jump...</span>
              <kbd className="hidden lg:inline px-1.5 py-0.2 rounded bg-black/20 text-[11px] font-mono text-white border border-white/20">
                ⌘K
              </kbd>
            </button>

            {/* Staff ID & Name badge linking to role-based workspace */}
            <Link
              href={getWorkspaceRouteForRole(mounted ? session?.role : undefined)}
              className="text-right rounded-lg px-1.5 sm:px-2 py-1 hover:bg-white/15 transition-colors cursor-pointer"
              title="Go to your work profile & console"
            >
              <div className="flex items-center justify-end gap-1.5">
                <span className="hidden sm:inline text-[11px] font-mono font-bold bg-black/20 text-amber-100 px-1.5 py-0.2 rounded border border-white/25">
                  {mounted ? (session?.staffNumber || '202010') : '...'}
                </span>
                <p className="text-xs font-bold text-white truncate max-w-[85px] sm:max-w-[130px]">
                  {mounted ? (session?.fullName || session?.username || 'Staff User') : 'Staff User'}
                </p>
              </div>
              <p className="text-[11px] text-amber-100 font-bold hidden md:block">{mounted ? (session?.role || 'FIELD_OFFICER') : '...'}</p>
            </Link>

            {/* Profile Trigger Button */}
            <button
              onClick={handleOpenProfileModal}
              className="inline-flex items-center gap-1.5 text-xs bg-white hover:bg-orange-50 text-orange-700 py-1.5 px-2 sm:px-2.5 rounded-lg border border-white transition-all font-bold cursor-pointer shadow-xs"
              title="View and manage staff profile"
              aria-label="My Profile"
            >
              <User className="w-3.5 h-3.5 text-orange-600" />
              <span className="hidden lg:inline">My Profile</span>
            </button>

            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs bg-bankGreen-950 hover:bg-bankGreen-900 text-white py-1.5 px-2 sm:px-2.5 rounded-lg border border-bankGreen-800 transition-all font-semibold cursor-pointer"
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden lg:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Body: Collapsible Left Sidebar (Pearl Light / Slate-Navy Dark) + White Main Content */}
      <div className="flex flex-1 min-h-0 bg-white">
        {/* Desktop Collapsible Sidebar Rail */}
        <aside
          className={`hidden lg:flex flex-col border-r shrink-0 transition-all duration-200 sticky top-16 h-[calc(100vh-4rem)] ${
            isMenuDark
              ? 'bg-slate-900 text-slate-200 border-slate-800'
              : 'bg-slate-50 text-slate-700 border-slate-200'
          } ${isSidebarCollapsed ? 'w-[68px]' : 'w-64'}`}
        >
          {renderSidebarNav(isSidebarCollapsed)}
          <div
            className={`p-3 border-t text-[11px] flex items-center justify-between ${
              isMenuDark ? 'border-slate-800 text-slate-600' : 'border-slate-200 text-slate-500'
            }`}
          >
            {!isSidebarCollapsed && <span className="truncate font-semibold">GGY Core Banking</span>}
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              className={`p-1.5 rounded-lg cursor-pointer mx-auto ${
                isMenuDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-200 text-slate-600'
              }`}
              title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {isSidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>
        </aside>

        {/* Mobile Slide-Over Navigation Drawer */}
        {isMobileSidebarOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              onClick={() => setIsMobileSidebarOpen(false)}
            />
            <aside
              className={`relative w-72 max-w-[85vw] h-full flex flex-col shadow-2xl border-r z-10 ${
                isMenuDark
                  ? 'bg-slate-900 text-slate-200 border-slate-800'
                  : 'bg-slate-50 text-slate-700 border-slate-200'
              }`}
            >
              <div className="px-4 py-3 flex items-center justify-between bg-gradient-to-r from-orange-500 to-amber-600 text-white">
                <div className="min-w-0">
                  <span className="font-bold text-sm block">Banking Modules</span>
                  <span className="text-[11px] text-amber-100 font-mono block truncate">
                    {mounted ? `${session?.staffNumber || '202010'} • ${userRole}` : 'Staff'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileSidebarOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-white/20 text-white cursor-pointer"
                  aria-label="Close navigation menu"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderSidebarNav(false, () => setIsMobileSidebarOpen(false))}
            </aside>
          </div>
        )}

        {/* Main Content Area with Strict RBAC Guard & Hydration Protection */}
        <main className="flex-1 min-w-0 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 bg-white">
        {!mounted ? (
          <div className="animate-pulse space-y-6">
            <div className="h-28 bg-white/70 rounded-3xl border border-clay/60"></div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="h-24 bg-white/70 rounded-2xl border border-clay/60"></div>
              <div className="h-24 bg-white/70 rounded-2xl border border-clay/60"></div>
              <div className="h-24 bg-white/70 rounded-2xl border border-clay/60"></div>
            </div>
          </div>
        ) : !isAuthorized ? (
          <div className="max-w-xl mx-auto my-12 bg-white rounded-3xl border-2 border-red-200 p-8 shadow-md text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-forest-900">Access Restricted — Segregation of Duties</h3>
            <p className="text-xs text-forest-800/80 leading-relaxed">
              {userRole === UserRole.SUPER_ADMIN_IT ? (
                <>
                  Under statutory Core Banking data isolation principles, <strong>Super Admin IT</strong> accounts are strictly quarantined from customer financial accounts, borrower identities, and credit operations. IT staff are restricted to technical infrastructure, gateway configurations, and staff provisioning.
                </>
              ) : (
                <>
                  Under Four-Eyes Corporate Governance principles, your role (<strong>{userRole}</strong>) is strictly segregated from this module. Field officers cannot authorize loans or view institutional risk analytics, and authorizers cannot execute field collections.
                </>
              )}
            </p>
            <div className="pt-2">
              <Link
                href={getDefaultRouteForRole(userRole)}
                className="inline-flex items-center gap-2 bg-forest-800 hover:bg-forest-900 text-white font-bold text-xs py-2.5 px-5 rounded-xl transition-all cursor-pointer"
              >
                <span>Return to My Authorized Workspace</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        ) : (
          children
        )}
      </main>

      {/* ======================================================== */}
      {/* MODAL: STAFF USER PROFILE & CREDENTIALS STUDIO */}
      {/* ======================================================== */}
      {isProfileModalOpen && (
        <div role="dialog" aria-modal="true" aria-labelledby="staff-profile-modal-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
            {/* Modal Header: Saffron-Orange */}
            <div className="bg-gradient-to-r from-orange-500 via-orange-600 to-amber-600 p-6 text-white flex justify-between items-start">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-white bg-white/20 px-2.5 py-0.5 rounded-full border border-white/30 mb-2">
                  <BadgeCheck className="w-3.5 h-3.5" />
                  <span>Institutional Staff Identity</span>
                </div>
                <h3 id="staff-profile-modal-title" className="text-lg font-bold tracking-tight">Staff Profile & Biodata</h3>
                <p className="text-xs text-amber-100 mt-0.5">
                  Permanent Staff Identification: <strong className="font-mono text-white">{session?.staffNumber || '202010'}</strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close profile modal"
                onClick={() => setIsProfileModalOpen(false)}
                className="p-2 rounded-lg text-white/90 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sub-tab Navigation */}
            <div role="tablist" className="flex border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600 px-6 pt-2">
              <button
                type="button"
                role="tab"
                aria-selected={profileTab === 'DETAILS'}
                onClick={() => setProfileTab('DETAILS')}
                className={`py-2.5 px-4 border-b-2 transition-colors cursor-pointer ${
                  profileTab === 'DETAILS'
                    ? 'border-orange-500 text-orange-600 font-bold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Personal & Contact Details
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={profileTab === 'PASSWORD'}
                onClick={() => setProfileTab('PASSWORD')}
                className={`py-2.5 px-4 border-b-2 transition-colors cursor-pointer ${
                  profileTab === 'PASSWORD'
                    ? 'border-orange-500 text-orange-600 font-bold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Change Confidential Password
              </button>
            </div>

            {/* Notification messages */}
            {profileError && (
              <div className="m-6 mb-0 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{profileError}</span>
              </div>
            )}
            {profileSuccess && (
              <div className="m-6 mb-0 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{profileSuccess}</span>
              </div>
            )}

            {/* TAB 1: DETAILS */}
            {profileTab === 'DETAILS' && (
              <form onSubmit={handleSaveProfileDetails} className="p-6 space-y-4 text-xs">
                {/* Identification Banner */}
                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                  <div>
                    <span className="text-[11px] text-slate-500 font-bold uppercase block">Staff ID (Immutable)</span>
                    <span className="font-mono font-bold text-slate-900 text-xs">{session?.staffNumber || '202010'}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 font-bold uppercase block">Username</span>
                    <span className="font-mono font-bold text-slate-900 text-xs">@{session?.username}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 font-bold uppercase block">Institutional Role</span>
                    <span className="font-bold text-orange-700 text-xs">{session?.role}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 font-bold uppercase block">Branch SOL Code</span>
                    <span className="font-mono font-bold text-slate-900 text-xs">{session?.branchCode}</span>
                  </div>
                </div>

                {/* Full Legal Name */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Full Legal Name</span>
                    {userRole !== UserRole.SUPER_ADMIN_IT && userRole !== UserRole.SYSTEM_ADMIN && (
                      <span className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        Locked (Set by IT Admin)
                      </span>
                    )}
                  </label>
                  {userRole === UserRole.SUPER_ADMIN_IT || userRole === UserRole.SYSTEM_ADMIN ? (
                    <div>
                      <input
                        type="text"
                        value={editFullName}
                        maxLength={70}
                        onChange={(e) => setEditFullName(sanitizeLegalName(e.target.value))}
                        placeholder="Enter your administrative name"
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl text-slate-900 font-bold focus:ring-2 focus:ring-orange-500 outline-hidden"
                      />
                      <p className="text-[11px] text-slate-500 mt-1">
                        Administrators can customize their institutional profile identity.
                      </p>
                    </div>
                  ) : (
                    <div>
                      <div className="relative">
                        <input
                          type="text"
                          value={session?.fullName || 'Institutional Staff'}
                          disabled
                          className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-slate-500 font-bold cursor-not-allowed pr-8"
                        />
                        <Lock className="w-3.5 h-3.5 text-slate-600 absolute right-3 top-2.5" />
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Staff legal names are permanent upon provisioning. Contact Super Admin IT for any corrections.
                      </p>
                    </div>
                  )}
                </div>

                {/* Email Address */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Institutional Email</label>
                  <input
                    type="email"
                    value={editEmail}
                    maxLength={254}
                    onChange={(e) => setEditEmail(e.target.value.trim())}
                    required
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-slate-900 font-medium focus:ring-2 focus:ring-orange-500 outline-hidden"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">Used for system alerts, notices, and communications.</p>
                </div>

                {/* Mobile Number */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mobile / WhatsApp Number</label>
                  <input
                    type="tel"
                    value={editPhone}
                    maxLength={10}
                    placeholder="9845012399 (10 digits)"
                    onChange={(e) => setEditPhone(sanitizePhoneInput(e.target.value))}
                    required
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-slate-900 font-mono font-medium focus:ring-2 focus:ring-orange-500 outline-hidden"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">Required for 2FA, OTPs, and statutory communication logs.</p>
                </div>

                {/* Form Actions: Forest Green Footer */}
                <div className="-mx-6 -mb-6 mt-4 px-6 py-3.5 bg-bankGreen-950 border-t border-bankGreen-800 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsProfileModalOpen(false)}
                    className="px-4 py-2 border border-bankGreen-700 text-emerald-100 rounded-xl font-bold hover:bg-bankGreen-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingProfile}
                    className="px-5 py-2 bg-orange-500 hover:bg-orange-600 text-white rounded-xl font-bold transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {isSavingProfile ? 'Saving...' : 'Save Profile Changes'}
                  </button>
                </div>
              </form>
            )}

            {/* TAB 2: CHANGE PASSWORD */}
            {profileTab === 'PASSWORD' && (
              <form onSubmit={handleSavePassword} className="p-6 space-y-4 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Current Password</label>
                  <input
                    type="password"
                    value={currentPassword}
                    maxLength={128}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                    placeholder="Enter current password"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-slate-900 font-medium focus:ring-2 focus:ring-orange-500 outline-hidden"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">New Confidential Password</label>
                  <input
                    type="password"
                    value={newPassword}
                    maxLength={128}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    placeholder="At least 8 characters"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-slate-900 font-medium focus:ring-2 focus:ring-orange-500 outline-hidden"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Confirm New Password</label>
                  <input
                    type="password"
                    value={confirmPassword}
                    maxLength={128}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    placeholder="Confirm new password"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-slate-900 font-medium focus:ring-2 focus:ring-orange-500 outline-hidden"
                  />
                </div>

                {/* Form Actions: Forest Green Footer */}
                <div className="-mx-6 -mb-6 mt-4 px-6 py-3.5 bg-bankGreen-950 border-t border-bankGreen-800 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsProfileModalOpen(false)}
                    className="px-4 py-2 border border-bankGreen-700 text-emerald-100 rounded-xl font-bold hover:bg-bankGreen-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingProfile}
                    className="px-5 py-2 bg-orange-500 hover:bg-orange-600 text-white rounded-xl font-bold transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {isSavingProfile ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
      </div>

      {/* Institutional Forest Green Footer with Light/Dark Sidebar Menu Toggle */}
      <footer className="bg-bankGreen-950 text-emerald-100 border-t border-bankGreen-800 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="inline-block w-2 h-2 rounded-full bg-orange-500"></span>
          <span className="font-bold text-white">GGY Finance Ltd</span>
          <span className="text-emerald-200/90">
            • Powered by{' '}
            <a
              href="https://oxtoox.com"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-amber-300 hover:text-white underline underline-offset-2 transition-colors"
            >
              oxtoox.com
            </a>
          </span>
          <span className="text-emerald-300/80 hidden sm:inline">• Core Banking Workspace</span>
        </div>
        <div className="flex items-center gap-3 text-emerald-200/80">
          <span className="hidden sm:inline">DPDP Act 2023 Compliant</span>
          <span className="hidden sm:inline">•</span>
          <span>
            Branch SOL: <strong className="text-amber-300 font-mono">{mounted ? (session?.branchCode || '2020') : '2020'}</strong>
          </span>
          <button
            type="button"
            onClick={toggleMenuTheme}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-bankGreen-900 hover:bg-bankGreen-800 border border-bankGreen-700 text-emerald-100 transition-colors cursor-pointer"
            title={isMenuDark ? 'Switch sidebar menu to Pearl Light mode' : 'Switch sidebar menu to Slate-Navy Dark mode'}
            aria-label={isMenuDark ? 'Switch sidebar menu to light mode' : 'Switch sidebar menu to dark mode'}
          >
            {isMenuDark ? (
              <Sun className="w-3.5 h-3.5 text-amber-300" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-amber-300" />
            )}
          </button>
        </div>
      </footer>

      {/* Ctrl+K Quick Jump Command Palette Modal */}
      {isQuickJumpOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center pt-20 p-4 animate-in fade-in"
          onClick={() => setIsQuickJumpOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200">
              <Search className="w-4 h-4 text-slate-600 shrink-0" />
              <input
                type="text"
                autoFocus
                placeholder="Jump to module (e.g. Pigmy, Approvals, Analytics, Mailbox)..."
                value={quickJumpQuery}
                onChange={(e) => setQuickJumpQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && quickJumpResults.length > 0) {
                    const target = quickJumpResults[0];
                    setIsQuickJumpOpen(false);
                    if (target.itAdminTab) {
                      setActiveItAdminTab(target.itAdminTab);
                      window.dispatchEvent(new CustomEvent('ggy_it_admin_tab', { detail: target.itAdminTab }));
                    }
                    router.push(target.href);
                  }
                }}
                className="flex-1 text-xs font-medium text-slate-900 placeholder:text-slate-600 focus:outline-hidden"
              />
              <button
                type="button"
                onClick={() => setIsQuickJumpOpen(false)}
                className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 cursor-pointer"
              >
                ESC
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {quickJumpResults.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No matching modules for &ldquo;{quickJumpQuery}&rdquo;.
                </div>
              ) : (
                quickJumpResults.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = tab.itAdminTab
                    ? pathname === '/dashboard/it-admin' && activeItAdminTab === tab.itAdminTab
                    : pathname === tab.href;
                  return (
                    <button
                      key={tab.href}
                      type="button"
                      onClick={() => {
                        setIsQuickJumpOpen(false);
                        if (tab.itAdminTab) {
                          setActiveItAdminTab(tab.itAdminTab);
                          window.dispatchEvent(new CustomEvent('ggy_it_admin_tab', { detail: tab.itAdminTab }));
                        }
                        router.push(tab.href);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-orange-50 text-orange-800 font-bold border border-orange-200'
                          : 'text-slate-700 hover:bg-slate-50 font-semibold'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className={`w-4 h-4 ${isActive ? 'text-orange-600' : 'text-emerald-700'}`} />
                        <span>{tab.label}</span>
                      </span>
                      <span className="text-[11px] text-slate-600 font-normal">{tab.group}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
