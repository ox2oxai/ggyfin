import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import {
  attachStaffSessionCookie,
  clearStaffSessionCookie,
  escapePostgrestLike,
  signPasswordResetToken,
  signStaffToken
} from '../../../../lib/server-auth';
import bcrypt from 'bcryptjs';
import { checkRateLimit, extractClientIp, NO_CACHE_HEADERS } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const clientIp = extractClientIp(request);
    const body = await request.json();
    const rawIdentifier = String(body.identifier || body.username || '').trim().toLowerCase();
    const identifier = rawIdentifier.replace(/[^a-z0-9@._+-]/g, '');
    const password = String(body.password || '');

    if (!identifier || !password) {
      return NextResponse.json(
        { success: false, message: 'Staff identifier and password are required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const rl = checkRateLimit(`login:${clientIp}:${identifier}`, 10, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, message: `Too many login attempts. Please wait ${rl.retryAfterSeconds}s and retry.` }, { status: 429, headers: NO_CACHE_HEADERS });
    }
    const supabase = getSupabaseAdminClient();

    const safeLike = escapePostgrestLike(identifier);

    // Query user by username, numeric staff_number, or institutional email
    const { data: user, error } = await supabase
      .from('users')
      .select('id, staff_number, username, full_name, email, phone, password_hash, role, branch_code, is_active, must_reset_password')
      .or(`username.ilike.${safeLike},staff_number.eq.${identifier},email.ilike.${safeLike}`)
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('[API /api/auth/login] Supabase user query error:', error);
      return NextResponse.json(
        { success: false, message: 'Authentication service temporarily unavailable. Please retry.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Invalid credentials. Please verify your identifier and password.' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    if (!user.is_active) {
      // Record security event (non-blocking)
      void supabase.from('audit_logs').insert({
        action: 'SUSPENDED_LOGIN_BLOCKED',
        entity_type: 'STAFF_USER',
        entity_id: user.staff_number || user.username,
        user_id: user.id,
        category: 'SECURITY_EVENT',
        payload_after: {
          userRole: user.role,
          actorUsername: user.username,
          actorStaffNumber: user.staff_number,
          details: `Blocked login attempt by suspended staff account @${user.username}`
        },
        ip_address: clientIp
      }).then(({ error: auditErr }) => {
        if (auditErr) console.error('[API /api/auth/login] Audit insert error (SUSPENDED_LOGIN_BLOCKED):', auditErr);
      });

      return NextResponse.json(
        { success: false, message: 'Your account access has been suspended by the Super IT Admin. Please contact IT support.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // Cryptographic Password Verification
    const passwordMatch = await bcrypt.compare(password, user.password_hash || '');

    if (!passwordMatch) {
      // Record security event (non-blocking)
      void supabase.from('audit_logs').insert({
        action: 'FAILED_LOGIN_ATTEMPT',
        entity_type: 'STAFF_USER',
        entity_id: user.staff_number || user.username,
        user_id: user.id,
        category: 'SECURITY_EVENT',
        payload_after: {
          userRole: user.role,
          actorUsername: user.username,
          actorStaffNumber: user.staff_number,
          details: `Failed authentication attempt for @${user.username}: Invalid password`
        },
        ip_address: clientIp
      }).then(({ error: auditErr }) => {
        if (auditErr) console.error('[API /api/auth/login] Audit insert error (FAILED_LOGIN_ATTEMPT):', auditErr);
      });

      return NextResponse.json(
        { success: false, message: 'Invalid credentials. Please verify your identifier and password.' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    // Record successful login audit log (non-blocking)
    void supabase.from('audit_logs').insert({
      action: 'USER_LOGIN',
      entity_type: 'STAFF_USER',
      entity_id: user.staff_number || user.username,
      user_id: user.id,
      category: user.role === 'SUPER_ADMIN_IT' ? 'INTENDED_ADMIN_UPDATE' : 'OPERATIONAL_BANKING_EVENT',
      payload_after: {
        userRole: user.role,
        actorUsername: user.username,
        actorStaffNumber: user.staff_number,
        mustResetPassword: Boolean(user.must_reset_password),
        details: `Staff user @${user.username} (${user.full_name}) authenticated into ${user.role} workspace`
      },
      ip_address: clientIp
    }).then(({ error: loginAuditErr }) => {
      if (loginAuditErr) console.error('[API /api/auth/login] Audit insert error (USER_LOGIN):', loginAuditErr);
    });

    const userPayload = {
      id: user.id,
      staffNumber: user.staff_number || '202010',
      username: user.username,
      fullName: user.full_name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      branchCode: user.branch_code || '2020'
    };

    if (user.must_reset_password) {
      const resetToken = signPasswordResetToken({
        userId: user.id,
        staffNumber: user.staff_number || '202010',
        username: user.username,
        role: user.role,
        branchCode: user.branch_code || '2020'
      });
      const res = NextResponse.json(
        {
          success: true,
          message: 'Password rotation required before workspace access.',
          user: userPayload,
          mustResetPassword: true,
          resetToken
        },
        { headers: NO_CACHE_HEADERS }
      );
      return clearStaffSessionCookie(res);
    }

    const token = signStaffToken({
      userId: user.id,
      staffNumber: user.staff_number || '202010',
      username: user.username,
      role: user.role,
      branchCode: user.branch_code || '2020'
    });

    const res = NextResponse.json(
      {
        success: true,
        message: 'Authentication successful',
        user: userPayload,
        mustResetPassword: false
      },
      { headers: NO_CACHE_HEADERS }
    );

    return attachStaffSessionCookie(res, token);
  } catch (err: any) {
    console.error('[API /api/auth/login] Internal error:', err);
    return NextResponse.json(
      { success: false, message: 'An unexpected authentication error occurred. Please try again.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
