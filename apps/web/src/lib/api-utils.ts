import type { VerifiedStaffSession } from './server-auth';

export const NO_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export function extractClientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return '127.0.0.1';
}

export function getIstToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

/**
 * Parses YYYY-MM-DD bounds in IST (+05:30) or full ISO strings into UTC ISO timestamps.
 */
export function parseIstDateBounds(startDateRaw?: string | null, endDateRaw?: string | null): {
  startIso: string | null;
  endIso: string | null;
  invalid: boolean;
} {
  const sRaw = (startDateRaw || '').trim();
  const eRaw = (endDateRaw || '').trim();

  const isValidDate = (v: string) => !v || !Number.isNaN(Date.parse(v));
  if (!isValidDate(sRaw) || !isValidDate(eRaw)) {
    return { startIso: null, endIso: null, invalid: true };
  }

  let startIso: string | null = null;
  if (sRaw) {
    startIso = /^\d{4}-\d{2}-\d{2}$/.test(sRaw)
      ? new Date(`${sRaw}T00:00:00+05:30`).toISOString()
      : new Date(sRaw).toISOString();
  }

  let endIso: string | null = null;
  if (eRaw) {
    endIso = /^\d{4}-\d{2}-\d{2}$/.test(eRaw)
      ? new Date(`${eRaw}T23:59:59.999+05:30`).toISOString()
      : new Date(eRaw).toISOString();
  }

  return { startIso, endIso, invalid: false };
}

export function sanitizeDbError(err: any, fallback = 'Database operation failed'): string {
  const msg = String(err?.message || '');
  if (!msg) return fallback;
  if (msg.includes('23505') || msg.toLowerCase().includes('duplicate key')) {
    return 'A record with this identifier already exists.';
  }
  if (msg.includes('22P02') || msg.toLowerCase().includes('invalid input syntax')) {
    return 'Invalid identifier or input format.';
  }
  if (msg.includes('23503') || msg.toLowerCase().includes('foreign key')) {
    return 'Referenced record does not exist or is still in use.';
  }
  if (msg.toLowerCase().includes('lien lock')) {
    return msg;
  }
  return fallback;
}

export interface AuditEventInput {
  category: 'INTENDED_ADMIN_UPDATE' | 'OPERATIONAL_BANKING_EVENT' | 'SECURITY_EVENT' | 'DEPOSITS' | string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  payloadBefore?: Record<string, any> | null;
  payloadAfter?: Record<string, any>;
}

export async function writeServerAuditLog(
  supabase: any,
  session: Pick<VerifiedStaffSession, 'userId' | 'staffNumber' | 'username' | 'role'> | null,
  request: Request,
  event: AuditEventInput
): Promise<{ ok: boolean; error?: string }> {
  try {
    const actorPayload = session
      ? {
          actorStaffNumber: session.staffNumber || 'UNASSIGNED',
          actorUsername: session.username || 'staff',
          actorRole: session.role
        }
      : {
          actorStaffNumber: 'SYSTEM',
          actorUsername: 'system',
          actorRole: 'SYSTEM'
        };

    const { error } = await supabase.from('audit_logs').insert({
      category: event.category,
      action: event.action,
      entity_type: event.entityType,
      entity_id: event.entityId,
      user_id: session?.userId || null,
      ip_address: extractClientIp(request),
      payload_before: event.payloadBefore ?? null,
      payload_after: {
        ...(event.payloadAfter || {}),
        ...actorPayload,
        details: event.details
      }
    });

    if (error) {
      console.error('[Audit] Failed to insert audit log:', error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err: any) {
    console.error('[Audit] Exception inserting audit log:', err?.message || err);
    return { ok: false, error: err?.message || 'Audit insert failed' };
  }
}

// Sliding-window in-memory rate limiter for serverless/node auth routes
const rateBucket = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateBucket.get(key) || []).filter((ts) => ts > cutoff);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBucket.set(key, timestamps);
    return { allowed: false, retryAfterSeconds };
  }

  timestamps.push(now);
  rateBucket.set(key, timestamps);

  // Periodic cleanup to keep memory bounded
  if (rateBucket.size > 5000) {
    for (const [k, list] of rateBucket.entries()) {
      if (list.every((ts) => ts <= cutoff)) rateBucket.delete(k);
    }
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export async function fetchAllRows<T = any>(
  buildPageQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  maxRows = 100000
): Promise<{ data: T[]; truncated: boolean; error: any }> {
  const all: T[] = [];
  const CHUNK = 1000;
  for (let offset = 0; offset < maxRows; offset += CHUNK) {
    const { data, error } = await buildPageQuery(offset, offset + CHUNK - 1);
    if (error) return { data: all, truncated: false, error };
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < CHUNK) {
      return { data: all, truncated: false, error: null };
    }
  }
  return { data: all, truncated: all.length >= maxRows, error: null };
}

/**
 * OWASP SSRF Defense: Validates outbound webhook URLs, blocking loopback,
 * link-local cloud metadata (169.254.169.254), and private RFC-1918 / IPv6 ULA ranges.
 */
export function isSafeExternalWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:')) {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return false;
    }
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
      if (a === 10 || a === 127 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
    }
    return true;
  } catch {
    return false;
  }
}
