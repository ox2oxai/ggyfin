import crypto from 'crypto';
import { NextResponse } from 'next/server';

export const STAFF_SESSION_COOKIE = 'ggy_staff_session';
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const RESET_TOKEN_TTL_SECONDS = 10 * 60; // 10 minutes

export interface VerifiedStaffSession {
  userId: string;
  staffNumber: string;
  username: string;
  role: string;
  branchCode: string;
  purpose?: 'staff_session' | 'password_reset';
  jti?: string;
  exp: number;
}

/**
 * Escapes PostgREST ILIKE wildcards (%, _, \) so user input cannot match arbitrary records.
 */
export function escapePostgrestLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function getSigningSecret(): string {
  const secret =
    process.env.SESSION_SECRET ||
    process.env.JWT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.GGYF_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.GGYF_SUPABASE_SECRET_KEY ||
    '';
  if (!secret) {
    throw new Error('CRITICAL SECURITY CONFIG: SESSION_SECRET or service role key env var must be configured.');
  }
  return secret;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

export function signStaffToken(payload: Omit<VerifiedStaffSession, 'exp' | 'purpose'>): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const body: VerifiedStaffSession = { ...payload, purpose: 'staff_session', exp };
  const encoded = toBase64Url(JSON.stringify(body));
  const sig = toBase64Url(crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest());
  return `${encoded}.${sig}`;
}

export function signPasswordResetToken(payload: Omit<VerifiedStaffSession, 'exp' | 'purpose'>): string {
  const exp = Math.floor(Date.now() / 1000) + RESET_TOKEN_TTL_SECONDS;
  const body: VerifiedStaffSession = { ...payload, purpose: 'password_reset', jti: crypto.randomUUID(), exp };
  const encoded = toBase64Url(JSON.stringify(body));
  const sig = toBase64Url(crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest());
  return `${encoded}.${sig}`;
}

function verifyRawToken(token: string): VerifiedStaffSession | null {
  try {
    const parts = (token || '').split('.');
    if (parts.length !== 2) return null;
    const [encoded, providedSig] = parts;
    const expectedSig = toBase64Url(
      crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest()
    );

    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const decoded = JSON.parse(fromBase64Url(encoded).toString('utf8')) as VerifiedStaffSession;
    if (!decoded?.userId || !decoded?.role || !decoded?.exp) return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function verifyStaffToken(token: string): VerifiedStaffSession | null {
  const decoded = verifyRawToken(token);
  if (!decoded || decoded.purpose === 'password_reset') return null;
  return decoded;
}

export function verifyPasswordResetToken(token: string): VerifiedStaffSession | null {
  const decoded = verifyRawToken(token);
  if (!decoded || decoded.purpose !== 'password_reset') return null;
  return decoded;
}


const consumedResetJtis = new Map<string, number>();

export function consumePasswordResetToken(token: string): VerifiedStaffSession | null {
  const decoded = verifyPasswordResetToken(token);
  if (!decoded) return null;
  const jti = decoded.jti || token.slice(-24);
  const now = Math.floor(Date.now() / 1000);
  if (consumedResetJtis.has(jti)) return null;
  consumedResetJtis.set(jti, decoded.exp);
  if (consumedResetJtis.size > 2000) {
    for (const [k, exp] of consumedResetJtis.entries()) {
      if (exp < now) consumedResetJtis.delete(k);
    }
  }
  return decoded;
}

export function attachStaffSessionCookie(response: NextResponse, token: string): NextResponse {
  response.cookies.set(STAFF_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS
  });
  return response;
}

export function clearStaffSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set(STAFF_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0
  });
  return response;
}

function extractCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Verifies the server-signed HttpOnly staff session cookie (or Bearer token).
 * Returns either { session } or { errorResponse } (401/403).
 */
export function requireStaffSession(
  request: Request,
  allowedRoles?: string[]
): { session: VerifiedStaffSession; errorResponse?: never } | { session?: never; errorResponse: NextResponse } {
  const authHeader = request.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const cookieToken = extractCookieValue(request.headers.get('cookie'), STAFF_SESSION_COOKIE);
  if (!cookieToken && !bearerToken) {
    return {
      errorResponse: NextResponse.json(
        { success: false, message: 'Authentication required. Please sign in again.' },
        { status: 401 }
      )
    };
  }

  const session =
    (bearerToken ? verifyStaffToken(bearerToken) : null) ||
    (cookieToken ? verifyStaffToken(cookieToken) : null);
  if (!session) {
    return {
      errorResponse: NextResponse.json(
        { success: false, message: 'Invalid or expired session. Please sign in again.' },
        { status: 401 }
      )
    };
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(session.role)) {
    return {
      errorResponse: NextResponse.json(
        { success: false, message: `Access denied for role ${session.role}.` },
        { status: 403 }
      )
    };
  }

  return { session };
}
