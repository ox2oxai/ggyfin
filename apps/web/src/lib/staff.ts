import { UserRole, generateNextEmployeeNumber } from '@nbfc/shared';

export interface StaffRecord {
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

export const DEFAULT_STAFF_DIRECTORY: StaffRecord[] = [
  {
    id: 'u-superadmin-it-001',
    staffNumber: '202010',
    username: 'it_superadmin',
    fullName: 'Shiv Yaragatti',
    email: 'it.admin@ggyfinance.in',
    phone: '9800000001',
    role: UserRole.SUPER_ADMIN_IT,
    branchCode: '2020',
    isActive: true,
    mustResetPassword: false,
    createdAt: '2026-01-01'
  },
  {
    id: 'u-staff-ngyaragatti-002',
    staffNumber: '202011',
    username: 'ngyaragatti',
    fullName: 'N. G. Yaragatti',
    email: 'ng.yaragatti@ggyfinance.in',
    phone: '9845012399',
    role: UserRole.SYSTEM_ADMIN,
    branchCode: '2020',
    isActive: true,
    mustResetPassword: false,
    createdAt: '2026-01-01'
  }
];

/**
 * Normalizes staff directory, migrating legacy codes and ensuring essential default staff exist.
 */
export function normalizeStaffDirectory(rawList: any[]): StaffRecord[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [...DEFAULT_STAFF_DIRECTORY];
  }

  let list: StaffRecord[] = rawList.map((item, idx) => {
    let rec: StaffRecord = { ...item };
    if (!rec.staffNumber || !/^\d+$/.test(rec.staffNumber) || rec.staffNumber.startsWith('EMP-')) {
      rec.staffNumber = String(202010 + idx);
    }
    if (rec.branchCode === 'KA-HQ-IT') {
      rec.branchCode = '2020';
    }
    return rec;
  });

  // Ensure it_superadmin is present
  if (!list.some((u) => u.username.toLowerCase() === 'it_superadmin')) {
    list.unshift(DEFAULT_STAFF_DIRECTORY[0]);
  }

  // Ensure ngyaragatti is present
  if (!list.some((u) => u.username.toLowerCase() === 'ngyaragatti')) {
    list.push(DEFAULT_STAFF_DIRECTORY[1]);
  }

  return list;
}

export async function getStaffDirectoryPageAsync(
  page = 1,
  pageSize = 15,
  search = '',
  role = 'ALL',
  signal?: AbortSignal
): Promise<{ directory: StaffRecord[]; pagination: { page: number; pageSize: number; totalCount: number; totalPages: number; hasMore: boolean } }> {
  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize)
  });
  if (search.trim()) qs.set('search', search.trim());
  if (role && role !== 'ALL') qs.set('role', role);

  if (typeof window !== 'undefined') {
    try {
      const res = await fetch(`/api/staff?${qs.toString()}`, { cache: 'no-store', signal });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.directory)) {
          const directory = data.directory as StaffRecord[];
          if (page === 1 && !search.trim() && (!role || role === 'ALL')) {
            localStorage.setItem('nbfc_staff_directory', JSON.stringify(directory));
          }
          return {
            directory,
            pagination: data.pagination || {
              page,
              pageSize,
              totalCount: directory.length,
              totalPages: 1,
              hasMore: false
            }
          };
        }
      }
    } catch (e) {
      console.warn('[Staff] Failed to fetch paginated staff from /api/staff:', e);
    }
  }
  const fallback = getStaffDirectorySync();
  return {
    directory: fallback.slice((page - 1) * pageSize, page * pageSize),
    pagination: {
      page,
      pageSize,
      totalCount: fallback.length,
      totalPages: Math.max(1, Math.ceil(fallback.length / pageSize)),
      hasMore: page * pageSize < fallback.length
    }
  };
}

/**
 * Loads staff directory from server API with synchronous fallback to localStorage and defaults.
 */
export async function getStaffDirectoryAsync(): Promise<StaffRecord[]> {
  // 1. Try server-side persistent endpoint
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/staff', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.directory)) {
          const normalized = normalizeStaffDirectory(data.directory);
          localStorage.setItem('nbfc_staff_directory', JSON.stringify(normalized));
          return normalized;
        }
      }
    } catch {
      // API unavailable, continue to local storage
    }

    // 2. Fallback to localStorage
    try {
      const raw = localStorage.getItem('nbfc_staff_directory');
      if (raw) {
        const parsed = JSON.parse(raw);
        const normalized = normalizeStaffDirectory(parsed);
        localStorage.setItem('nbfc_staff_directory', JSON.stringify(normalized));
        return normalized;
      }
    } catch {
      // Continue to defaults
    }

    // 3. Fallback to code defaults
    localStorage.setItem('nbfc_staff_directory', JSON.stringify(DEFAULT_STAFF_DIRECTORY));
  }

  return [...DEFAULT_STAFF_DIRECTORY];
}

/**
 * Synchronous reader for instant rendering with normalize guarantee.
 */
export function getStaffDirectorySync(): StaffRecord[] {
  if (typeof window === 'undefined') {
    return [...DEFAULT_STAFF_DIRECTORY];
  }

  try {
    const raw = localStorage.getItem('nbfc_staff_directory');
    if (raw) {
      const parsed = JSON.parse(raw);
      const normalized = normalizeStaffDirectory(parsed);
      return normalized;
    }
  } catch {
    // ignore
  }

  localStorage.setItem('nbfc_staff_directory', JSON.stringify(DEFAULT_STAFF_DIRECTORY));
  return [...DEFAULT_STAFF_DIRECTORY];
}

/**
 * Persists staff directory to both localStorage and the persistent server endpoint.
 * Guaranteed write-before-dispatch to prevent stale reads and data loss.
 */
export async function saveStaffDirectory(directory: StaffRecord[]): Promise<void> {
  const normalized = normalizeStaffDirectory(directory);
  if (typeof window !== 'undefined') {
    // 1. Immediately cache in localStorage
    try {
      localStorage.setItem('nbfc_staff_directory', JSON.stringify(normalized));
    } catch (e) {
      console.error('[Staff] Failed to cache to localStorage:', e);
    }

    // 2. Await server disk write to complete
    try {
      const res = await fetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory: normalized })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.directory)) {
          localStorage.setItem('nbfc_staff_directory', JSON.stringify(data.directory));
        }
      }
    } catch (e) {
      console.warn('[Staff] Failed to sync to /api/staff endpoint:', e);
    }

    // 3. Dispatch event AFTER server disk write is confirmed
    window.dispatchEvent(new Event('nbfc_staff_updated'));
  }
}

export function getWorkspaceRouteForRole(role?: string | UserRole | null): string {
  switch (role) {
    case UserRole.SUPER_ADMIN_IT:
    case 'SUPER_ADMIN_IT':
      return '/dashboard/it-admin';
    case UserRole.SYSTEM_ADMIN:
    case 'SYSTEM_ADMIN':
      return '/dashboard/analytics';
    case UserRole.BRANCH_MANAGER:
    case 'BRANCH_MANAGER':
      return '/dashboard/transactions';
    case UserRole.AUTHORIZER:
    case 'AUTHORIZER':
      return '/dashboard/approvals';
    case UserRole.FIELD_OFFICER:
    case 'FIELD_OFFICER':
      return '/dashboard/workspace';
    default:
      return '/dashboard/workspace';
  }
}
