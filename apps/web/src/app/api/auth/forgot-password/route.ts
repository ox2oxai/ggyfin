import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { escapePostgrestLike } from '../../../../lib/server-auth';
import { checkRateLimit, extractClientIp, NO_CACHE_HEADERS } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const clientIp = extractClientIp(request);
    const rl = checkRateLimit(`forgot:${clientIp}`, 5, 10 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, message: `Too many reset requests. Please wait ${rl.retryAfterSeconds}s.` }, { status: 429, headers: NO_CACHE_HEADERS });
    }
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, message: 'Invalid JSON payload.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const rawIdentifier = String(body.identifier || '').trim().toLowerCase();
    const identifier = rawIdentifier.replace(/[^a-z0-9@._+-]/g, '');
    const reason = String(body.reason || '').replace(/[<>]/g, '').trim().slice(0, 240);

    if (!identifier || identifier.length < 2) {
      return NextResponse.json(
        { success: false, message: 'Please enter your staff username, staff ID, or registered email.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const supabase = getSupabaseAdminClient();
    const safeLike = escapePostgrestLike(identifier);
    const { data: user, error: queryErr } = await supabase
      .from('users')
      .select('id, staff_number, username, role, is_active')
      .or(`username.ilike.${safeLike},staff_number.eq.${identifier},email.ilike.${safeLike}`)
      .limit(1)
      .maybeSingle();

    if (queryErr) {
      console.error('[API /api/auth/forgot-password] Query error:', queryErr);
      return NextResponse.json(
        { success: false, message: 'Unable to submit reset request right now. Please try again.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (user) {
      const { error: auditErr } = await supabase.from('audit_logs').insert({
        action: user.is_active ? 'PASSWORD_RESET_REQUESTED' : 'SUSPENDED_ACCOUNT_RESET_ATTEMPT',
        entity_type: 'STAFF_USER',
        entity_id: user.staff_number || user.username,
        user_id: user.id,
        category: 'SECURITY_EVENT',
        payload_after: {
          userRole: user.role,
          targetUsername: user.username,
          targetStaffNumber: user.staff_number,
          isActive: Boolean(user.is_active),
          reason: reason || 'Staff requested IT-assisted password reset from /login',
          details: `Password reset requested for @${user.username} (${user.staff_number || 'N/A'})`
        },
        ip_address: clientIp
      });
      if (auditErr) {
        console.error('[API /api/auth/forgot-password] Audit insert error:', auditErr);
      }
    }

    // Always return uniform message to prevent account enumeration
    return NextResponse.json(
      {
        success: true,
        message:
          'If your identifier matches an active staff account, a reset request has been logged for your IT Super Admin to issue a temporary password.'
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/auth/forgot-password] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Unable to submit reset request right now. Please try again.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
