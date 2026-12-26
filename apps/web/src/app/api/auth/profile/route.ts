import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { NO_CACHE_HEADERS, writeServerAuditLog, sanitizeDbError } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const PHONE_REGEX = /^[6-9]\d{9}$/;

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request);
    if (auth.errorResponse) return auth.errorResponse;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, message: 'Invalid JSON payload.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').replace(/\D/g, '');
    const hasFullName = typeof body.fullName === 'string';
    const fullName = hasFullName ? body.fullName.trim() : undefined;

    if (!email || email.length < 5 || email.length > 254 || !EMAIL_REGEX.test(email)) {
      return NextResponse.json(
        { success: false, message: 'Valid email address (5-254 chars) is required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!PHONE_REGEX.test(phone)) {
      return NextResponse.json(
        { success: false, message: 'Mobile number must be 10 digits starting with 6-9.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const canEditName = ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN'].includes(auth.session.role);
    const updates: Record<string, any> = {
      email,
      phone,
      updated_at: new Date().toISOString()
    };
    if (hasFullName) {
      if (!canEditName) {
        return NextResponse.json(
          { success: false, message: 'Forbidden: Only IT or System Admin can modify legal name.' },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
      if (!fullName || !/^[a-zA-Z\s.'-]{2,70}$/.test(fullName)) {
        return NextResponse.json(
          { success: false, message: 'Full legal name must be 2-70 valid characters.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updates.full_name = fullName;
    }

    const supabase = getSupabaseAdminClient();
    const { data: beforeUser } = await supabase
      .from('users')
      .select('email, phone, full_name')
      .eq('id', auth.session.userId)
      .maybeSingle();

    const { data: updated, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', auth.session.userId)
      .select('id, staff_number, username, full_name, email, phone, role, branch_code')
      .single();

    if (error || !updated) {
      if (error?.code === '23505') {
        return NextResponse.json(
          { success: false, message: 'Email or phone number is already registered to another staff account.' },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
      return NextResponse.json(
        { success: false, message: sanitizeDbError(error, 'Unable to update staff profile.') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'OPERATIONAL_BANKING_EVENT',
      action: 'PROFILE_UPDATED',
      entityType: 'STAFF_USER',
      entityId: updated.staff_number || updated.username,
      payloadBefore: beforeUser || null,
      payloadAfter: { email, phone, ...(updates.full_name ? { fullName: updates.full_name } : {}) },
      details: `Staff member @${updated.username} updated own profile contact details`
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Profile updated successfully.',
        user: {
          id: updated.id,
          staffNumber: updated.staff_number,
          username: updated.username,
          fullName: updated.full_name,
          email: updated.email,
          phone: updated.phone,
          role: updated.role,
          branchCode: updated.branch_code
        }
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/auth/profile POST] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Failed to update profile.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
