import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import {
  attachStaffSessionCookie,
  escapePostgrestLike,
  requireStaffSession,
  signStaffToken,
  verifyPasswordResetToken,
  consumePasswordResetToken
} from '../../../../lib/server-auth';
import bcrypt from 'bcryptjs';
import { checkRateLimit, extractClientIp } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export async function POST(request: Request) {
  try {
    const clientIp = extractClientIp(request);
    const rate = checkRateLimit(`reset-pwd:${clientIp}`, 10, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { success: false, message: 'Too many password reset attempts. Please wait a minute and retry.' },
        { status: 429, headers: NO_CACHE_HEADERS }
      );
    }

    const body = await request.json();
    const resetToken = typeof body.resetToken === 'string' ? body.resetToken.trim() : '';
    const resetSession = resetToken ? verifyPasswordResetToken(resetToken) : null;
    const auth = resetSession ? { session: resetSession, errorResponse: undefined } : requireStaffSession(request);
    if (auth.errorResponse) return auth.errorResponse;
    const activeSession = auth.session;

    const rawIdentifier = String(body.identifier || body.username || '').trim().toLowerCase();
    const identifier = rawIdentifier.replace(/[^a-z0-9@._+-]/g, '');
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    const requestedMustReset = body.mustResetPassword !== false;

    if (!identifier || !newPassword) {
      return NextResponse.json(
        { success: false, message: 'Staff identifier and new password are required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Password Complexity Validation (GEMINI.md Rule 9)
    if (newPassword.length < 8 || newPassword.length > 128) {
      return NextResponse.json(
        { success: false, message: 'Password must be between 8 and 128 characters.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const hasUpper = /[A-Z]/.test(newPassword);
    const hasLower = /[a-z]/.test(newPassword);
    const hasDigit = /\d/.test(newPassword);
    const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);
    if (!hasUpper || !hasLower || !hasDigit || !hasSpecial) {
      return NextResponse.json(
        { success: false, message: 'Password must contain at least one uppercase letter, one lowercase letter, one digit, and one special character.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const supabase = getSupabaseAdminClient();
    const safeLike = escapePostgrestLike(identifier);

    // Query user by username, staff number, or email
    const { data: user, error } = await supabase
      .from('users')
      .select('id, staff_number, username, full_name, email, phone, password_hash, role, branch_code, is_active')
      .or(`username.ilike.${safeLike},staff_number.eq.${identifier},email.ilike.${safeLike}`)
      .limit(1)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { success: false, message: 'Failed to look up staff record.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Staff record not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    if (!user.is_active) {
      return NextResponse.json(
        { success: false, message: 'Account is suspended and cannot reset its password.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const isSelf =
      activeSession.userId === user.id ||
      activeSession.username.toLowerCase() === String(user.username || '').toLowerCase();
    const isSuperAdmin = !resetSession && activeSession.role === 'SUPER_ADMIN_IT';

    if (resetSession && !isSelf) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: Scoped reset token is only valid for your own account.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    if (!isSelf && !isSuperAdmin) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: Only IT Super Admin can reset another staff member password.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    if (!isSelf && user.role === 'SUPER_ADMIN_IT') {
      return NextResponse.json(
        { success: false, message: 'Security Guard: Primary Super Admin IT password cannot be reset by another user.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // Self-service password rotation always requires current password verification
    if (isSelf) {
      if (!currentPassword) {
        return NextResponse.json(
          { success: false, message: 'Current password is required to rotate your own password.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const match = await bcrypt.compare(currentPassword, user.password_hash || '');
      if (!match) {
        return NextResponse.json(
          { success: false, message: 'Current password verification failed. Please re-enter your current password.' },
          { status: 401, headers: NO_CACHE_HEADERS }
        );
      }
      if (currentPassword === newPassword) {
        return NextResponse.json(
          { success: false, message: 'Your new confidential password must be different from your current password.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
    }

    // Consume single-use reset token only after all validations pass
    if (resetToken && !consumePasswordResetToken(resetToken)) {
      return NextResponse.json(
        { success: false, message: 'Password reset token has already been used or expired.' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    // Cryptographically hash new password
    const newPasswordHash = await bcrypt.hash(newPassword, 10);
    const nextMustReset = isSelf ? false : requestedMustReset;

    // Update password_hash and must_reset_password in Supabase
    const { error: updErr } = await supabase
      .from('users')
      .update({
        password_hash: newPasswordHash,
        must_reset_password: nextMustReset,
        updated_at: new Date().toISOString()
      })
      .eq('id', user.id);

    if (updErr) {
      console.error('[API /api/auth/reset-password] Update error:', updErr);
      return NextResponse.json(
        { success: false, message: 'Failed to update password in database.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // Record audit log
    const { error: auditErr } = await supabase.from('audit_logs').insert({
      action: isSelf ? 'PASSWORD_RESET_COMPLETED' : 'PASSWORD_RESET_ISSUED',
      entity_type: 'STAFF_USER',
      entity_id: user.staff_number || user.username,
      user_id: activeSession.userId,
      category: 'INTENDED_ADMIN_UPDATE',
      payload_after: {
        userRole: activeSession.role,
        actorUsername: activeSession.username,
        actorStaffNumber: activeSession.staffNumber,
        targetUsername: user.username,
        targetStaffNumber: user.staff_number,
        mustResetPassword: nextMustReset,
        details: isSelf
          ? `Confidential password rotated by staff member @${user.username}`
          : `Temporary password issued by @${activeSession.username} for @${user.username}`
      },
      ip_address: extractClientIp(request)
    });
    if (auditErr) {
      console.error('[API /api/auth/reset-password] Audit insert error:', auditErr);
    }

    const response = NextResponse.json({
      success: true,
      message: 'Password rotated successfully. You may now authenticate with your new password.',
      user: {
        id: user.id,
        staffNumber: user.staff_number,
        username: user.username,
        fullName: user.full_name,
        role: user.role,
        branchCode: user.branch_code
      }
    }, { headers: NO_CACHE_HEADERS });

    // Upgrade scoped password-reset session to full HttpOnly staff session after self-rotation
    if (isSelf) {
      const fullToken = signStaffToken({
        userId: user.id,
        staffNumber: user.staff_number || '202010',
        username: user.username,
        role: user.role,
        branchCode: user.branch_code || '2020'
      });
      return attachStaffSessionCookie(response, fullToken);
    }

    return response;
  } catch (err: any) {
    console.error('[API /api/auth/reset-password] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Server error processing password rotation.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
