import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import bcrypt from 'bcryptjs';
import { sanitizeDbError, writeServerAuditLog } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN', 'BRANCH_MANAGER', 'AUTHORIZER']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const roleFilter = (searchParams.get('role') || '').trim();
    const { page, pageSize, from, to, searchLike } = parsePaginationParams(request);

    let query = supabase
      .from('users')
      .select(
        'id, staff_number, username, full_name, email, phone, role, branch_code, is_active, must_reset_password, created_at',
        { count: 'exact' }
      )
      .order('staff_number', { ascending: true })
      .range(from, to);

    if (roleFilter && roleFilter !== 'ALL') {
      query = query.eq('role', roleFilter);
    }

    if (searchLike) {
      query = query.or(
        `username.ilike.%${searchLike}%,full_name.ilike.%${searchLike}%,staff_number.ilike.%${searchLike}%,email.ilike.%${searchLike}%`
      );
    }

    const { data, count, error } = await query;

    if (!error && Array.isArray(data)) {
      const directory = data.map((u) => ({
        id: u.id,
        staffNumber: u.staff_number,
        username: u.username,
        fullName: u.full_name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        branchCode: u.branch_code,
        isActive: u.is_active,
        mustResetPassword: Boolean(u.must_reset_password),
        createdAt: u.created_at
      }));

      return NextResponse.json(
        {
          success: true,
          directory,
          pagination: buildPaginationMeta(page, pageSize, count ?? directory.length)
        },
        { headers: NO_CACHE_HEADERS }
      );
    }
  } catch (err) {
    console.error('[API /api/staff] Supabase read error:', err);
  }

  return NextResponse.json(
    { success: true, directory: [], pagination: buildPaginationMeta(1, 15, 0) },
    { headers: NO_CACHE_HEADERS }
  );
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const supabase = getSupabaseAdminClient();

    // Query existing users so existing bcrypt password_hashes are never lost or overwritten
    const { data: existingUsers } = await supabase
      .from('users')
      .select('username, password_hash');
    
    const existingMap = new Map<string, string>();
    if (Array.isArray(existingUsers)) {
      existingUsers.forEach((u) => {
        if (u.username && u.password_hash) {
          existingMap.set(u.username.toLowerCase(), u.password_hash);
        }
      });
    }

    let defaultHash: string | null = null;
    const getDefaultHash = async () => (defaultHash ??= await bcrypt.hash('GGYSecurePassword@2026', 10));

    // Check if payload is batch array: { directory: [...] } or [...]
    const rawList = Array.isArray(body) ? body : Array.isArray(body.directory) ? body.directory : null;

    if (rawList && rawList.length > 0) {
      const recordsToUpsert = [];
      for (const item of rawList) {
        if (!item || !item.username || !item.role) continue;
        if (item.role === 'SUPER_ADMIN_IT' && auth.session.role !== 'SUPER_ADMIN_IT') {
          return NextResponse.json({ success: false, message: 'Only SUPER_ADMIN_IT can provision or modify IT Super Admin accounts.' }, { status: 403, headers: NO_CACHE_HEADERS });
        }
        const uname = String(item.username).trim().toLowerCase();
        let pwdHash: string;
        const isNewUser = !existingMap.has(uname);
        if (item.password) {
          pwdHash = await bcrypt.hash(item.password, 10);
        } else {
          pwdHash = existingMap.get(uname) || (await getDefaultHash());
        }

        recordsToUpsert.push({
          staff_number: item.staffNumber ? String(item.staffNumber).trim() : undefined,
          username: uname,
          full_name: item.fullName || 'Staff Member',
          email: item.email || `${uname}@ggyfinance.in`,
          phone: item.phone || '9800000000',
          password_hash: pwdHash,
          role: item.role,
          branch_code: item.branchCode || '2020',
          is_active: item.isActive !== false,
          ...(typeof item.mustResetPassword === 'boolean' ? { must_reset_password: item.mustResetPassword } : isNewUser && !item.password ? { must_reset_password: true } : {}),
          updated_at: new Date().toISOString()
        });
      }

      if (recordsToUpsert.length === 0) {
        return NextResponse.json(
          { success: false, message: 'No valid staff records found in payload' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const { data, error } = await supabase
        .from('users')
        .upsert(recordsToUpsert, { onConflict: 'username' })
        .select('id, staff_number, username, full_name, email, phone, role, branch_code, is_active, must_reset_password, created_at');

      if (error) {
        console.error('[API /api/staff] Batch upsert error:', error);
        return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Staff operation failed') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      const directory = (data || []).map((u) => ({
        id: u.id,
        staffNumber: u.staff_number,
        username: u.username,
        fullName: u.full_name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        branchCode: u.branch_code,
        isActive: u.is_active,
        mustResetPassword: Boolean(u.must_reset_password),
        createdAt: u.created_at
      }));

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'STAFF_DIRECTORY_UPDATED',
        entityType: 'STAFF_USER',
        entityId: 'BATCH_' + directory.length,
        details: `Staff directory batch updated (${directory.length} record(s))`,
        payloadAfter: { count: directory.length }
      });
      return NextResponse.json(
        { success: true, message: 'Staff directory saved to Supabase', directory },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Single staff object payload: { staff: {...} } or {...}
    const staff = body.staff || body;
    if (!staff || !staff.username || !staff.role) {
      return NextResponse.json(
        { success: false, message: 'Invalid payload: username and role are required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (staff.role === 'SUPER_ADMIN_IT' && auth.session.role !== 'SUPER_ADMIN_IT') {
      return NextResponse.json({ success: false, message: 'Only SUPER_ADMIN_IT can provision or modify IT Super Admin accounts.' }, { status: 403, headers: NO_CACHE_HEADERS });
    }
    const uname = String(staff.username).trim().toLowerCase();
    const isNewSingle = !existingMap.has(uname);
    const pwdHash = staff.password ? await bcrypt.hash(staff.password, 10) : (existingMap.get(uname) || (await getDefaultHash()));

    const { data, error } = await supabase
      .from('users')
      .upsert({
        staff_number: staff.staffNumber ? String(staff.staffNumber).trim() : undefined,
        username: uname,
        full_name: staff.fullName || 'Staff Member',
        email: staff.email || `${uname}@ggyfinance.in`,
        phone: staff.phone || '9800000000',
        password_hash: pwdHash,
        role: staff.role,
        branch_code: staff.branchCode || '2020',
        is_active: staff.isActive !== false,
        ...(isNewSingle && !staff.password ? { must_reset_password: true } : {}),
        updated_at: new Date().toISOString()
      }, { onConflict: 'username' })
      .select('id, staff_number, username, full_name, email, phone, role, branch_code, is_active, created_at');

    if (error) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(error, 'Staff operation failed') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const savedStaff = data?.[0] ? {
      id: data[0].id,
      staffNumber: data[0].staff_number,
      username: data[0].username,
      fullName: data[0].full_name,
      email: data[0].email,
      phone: data[0].phone,
      role: data[0].role,
      branchCode: data[0].branch_code,
      isActive: data[0].is_active,
      createdAt: data[0].created_at
    } : null;

    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'STAFF_USER_SAVED',
      entityType: 'STAFF_USER',
      entityId: savedStaff?.staffNumber || uname,
      details: `Staff user @${uname} (${staff.role}) saved`,
      payloadAfter: { username: uname, role: staff.role, isActive: staff.isActive !== false }
    });
    return NextResponse.json(
      { success: true, message: 'Staff member saved to Supabase', staff: savedStaff },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/staff] POST error:', err);
    return NextResponse.json(
      { success: false, message: 'Internal server error' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
