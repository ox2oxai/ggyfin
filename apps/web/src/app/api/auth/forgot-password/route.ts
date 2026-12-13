import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export async function POST(request: Request) {
  try {
    const body = await request.json();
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
    const { data: user } = await supabase
      .from('users')
      .select('id, staff_number, username, role, is_active')
      .or(`username.ilike.${identifier},staff_number.eq.${identifier},email.ilike.${identifier}`)
      .limit(1)
      .maybeSingle();

    if (user && user.is_active) {
      await supabase.from('audit_logs').insert({
        action: 'PASSWORD_RESET_REQUESTED',
        entity_type: 'STAFF_USER',
        entity_id: user.staff_number || user.username,
        user_id: user.id,
        category: 'SECURITY_EVENT',
        payload_after: {
          userRole: user.role,
          targetUsername: user.username,
          targetStaffNumber: user.staff_number,
          reason: reason || 'Staff requested IT-assisted password reset from /login',
          details: `Password reset requested for @${user.username} (${user.staff_number || 'N/A'})`
        },
        ip_address: '127.0.0.1'
      });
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
