import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'ci-test-signing-secret-ggy-finance-2026';

import {
  escapePostgrestLike,
  signStaffToken,
  verifyStaffToken,
  signPasswordResetToken,
  verifyPasswordResetToken,
  requireStaffSession,
  STAFF_SESSION_COOKIE
} from './server-auth';
import { parsePaginationParams, buildPaginationMeta } from './pagination';
import { getWorkspaceRouteForRole } from './staff';
import { buildDraftStorageKey, serializeDraft, deserializeDraft } from './use-form-draft';
import { parseIstDateBounds, checkRateLimit, sanitizeDbError, extractClientIp } from './api-utils';

test('escapePostgrestLike escapes SQL LIKE wildcards and backslashes', () => {
  assert.equal(escapePostgrestLike('100%_test\\path'), '100\\%\\_test\\\\path');
  assert.equal(escapePostgrestLike('Manjula'), 'Manjula');
});

test('staff session token signing, verification, and purpose isolation', () => {
  const token = signStaffToken({
    userId: 'u-1',
    staffNumber: '202013',
    username: 'manager',
    role: 'BRANCH_MANAGER',
    branchCode: '2020'
  });
  const verified = verifyStaffToken(token);
  assert.ok(verified);
  assert.equal(verified?.staffNumber, '202013');
  assert.equal(verified?.role, 'BRANCH_MANAGER');

  // Password reset token must NOT be accepted as a staff session token
  const resetToken = signPasswordResetToken({
    userId: 'u-1',
    staffNumber: '202013',
    username: 'manager',
    role: 'BRANCH_MANAGER',
    branchCode: '2020'
  });
  assert.equal(verifyStaffToken(resetToken), null);
  assert.ok(verifyPasswordResetToken(resetToken));
});

test('requireStaffSession enforces authentication and RBAC roles', () => {
  const noAuthReq = new Request('http://localhost:3000/api/print');
  const noAuth = requireStaffSession(noAuthReq, ['BRANCH_MANAGER']);
  assert.equal(noAuth.errorResponse?.status, 401);

  const token = signStaffToken({
    userId: 'u-fo',
    staffNumber: '202015',
    username: 'field_officer',
    role: 'FIELD_OFFICER',
    branchCode: '2020'
  });

  const cookieReq = new Request('http://localhost:3000/api/print', {
    headers: { cookie: `${STAFF_SESSION_COOKIE}=${encodeURIComponent(token)}` }
  });
  const denied = requireStaffSession(cookieReq, ['BRANCH_MANAGER', 'SYSTEM_ADMIN']);
  assert.equal(denied.errorResponse?.status, 403);

  const allowed = requireStaffSession(cookieReq, ['FIELD_OFFICER', 'BRANCH_MANAGER']);
  assert.equal(allowed.session?.staffNumber, '202015');
});

test('parsePaginationParams sanitizes search input and clamps page sizes', () => {
  const req = new Request('http://localhost:3000/api/accounts?page=2&pageSize=500&q=test,(100%)');
  const parsed = parsePaginationParams(req);
  assert.equal(parsed.page, 2);
  assert.equal(parsed.pageSize, 50);
  assert.equal(parsed.from, 50);
  assert.equal(parsed.to, 99);
  assert.equal(parsed.searchLike, 'test  100\\%');

  const meta = buildPaginationMeta(2, 50, 120);
  assert.equal(meta.totalPages, 3);
  assert.equal(meta.hasMore, true);
});

test('getWorkspaceRouteForRole maps each staff role to its landing route', () => {
  assert.equal(getWorkspaceRouteForRole('SUPER_ADMIN_IT'), '/dashboard/it-admin');
  assert.equal(getWorkspaceRouteForRole('SYSTEM_ADMIN'), '/dashboard/analytics');
  assert.equal(getWorkspaceRouteForRole('BRANCH_MANAGER'), '/dashboard/transactions');
  assert.equal(getWorkspaceRouteForRole('AUTHORIZER'), '/dashboard/approvals');
  assert.equal(getWorkspaceRouteForRole('FIELD_OFFICER'), '/dashboard/workspace');
});

test('parseIstDateBounds converts YYYY-MM-DD in IST (+05:30) accurately', () => {
  const res = parseIstDateBounds('2026-12-25', '2026-12-25');
  assert.equal(res.invalid, false);
  assert.equal(res.startIso, '2026-12-24T18:30:00.000Z');
  assert.equal(res.endIso, '2026-12-25T18:29:59.999Z');
  assert.equal(parseIstDateBounds('not-a-date', '').invalid, true);
});

test('checkRateLimit enforces sliding window caps and sanitizeDbError hides raw SQL', () => {
  const k = 'test-rl-' + Date.now();
  assert.equal(checkRateLimit(k, 2, 60_000).allowed, true);
  assert.equal(checkRateLimit(k, 2, 60_000).allowed, true);
  assert.equal(checkRateLimit(k, 2, 60_000).allowed, false);
  assert.equal(sanitizeDbError({ message: 'duplicate key value violates unique constraint 23505' }), 'A record with this identifier already exists.');
  assert.equal(sanitizeDbError({ message: 'internal pg_hba error' }, 'Op failed'), 'Op failed');
  const req = new Request('http://localhost/api/test', { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } });
  assert.equal(extractClientIp(req), '203.0.113.9');
});
