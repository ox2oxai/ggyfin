import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import bcrypt from 'bcryptjs';
import { sanitizeDbError, writeServerAuditLog, NO_CACHE_HEADERS } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const ALLOWED_STAFF_ROLES = ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN', 'SUPER_ADMIN_IT'] as const;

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

    if (!['SUPER_ADMIN_IT', 'SYSTEM_ADMIN'].includes(auth.session.role) && auth.session.branchCode) {
      query = query.eq('branch_code', auth.session.branchCode);
    }

    if (searchLike) {
      query = query.or(
        `username.ilike.%${searchLike}%,full_name.ilike.%${searchLike}%,staff_number.ilike.%${searchLike}%,email.ilike.%${searchLike}%`
      );
    }

    const { data, count, error } = await query;

    if (error) {
      console.error('[API /api/staff] Supabase read error:', error);
      return NextResponse.json(
        { success: false, message: sanitizeDbError(error, 'Failed to load staff directory') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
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

    return NextResponse.json(
      {
        success: true,
        directory,
        pagination: buildPaginationMeta(page, pageSize, count ?? directory.length)
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/staff] Supabase read error:', err);
    return NextResponse.json(
      { success: false, message: 'Failed to load staff directory' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const supabase = getSupabaseAdminClient();

    // Check if payload is batch array: { directory: [...] } or [...]
    const rawList = Array.isArray(body) ? body : Array.isArray(body?.directory) ? body.directory : null;
    if (rawList && rawList.length > 100) {
      return NextResponse.json({ success: false, message: 'Batch size cannot exceed 100 staff records per request.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const singleStaff = !rawList ? (body?.staff || body) : null;
    const targetUsernames = rawList
      ? rawList.map((i: any) => String(i?.username || '').trim().toLowerCase()).filter(Boolean)
      : singleStaff?.username
        ? [String(singleStaff.username).trim().toLowerCase()]
        : [];

    // Query existing users scoped to target usernames so password_hashes and roles are protected
    const existingMap = new Map<string, { password_hash: string; role: string }>();
    if (targetUsernames.length > 0) {
      const { data: existingUsers, error: existingErr } = await supabase
        .from('users')
        .select('username, password_hash, role')
        .in('username', targetUsernames);
      if (existingErr) {
        return NextResponse.json(
          { success: false, message: sanitizeDbError(existingErr, 'Failed to verify existing staff records') },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
      if (Array.isArray(existingUsers)) {
        existingUsers.forEach((u) => {
          if (u.username && u.password_hash) {
            existingMap.set(u.username.toLowerCase(), { password_hash: u.password_hash, role: u.role });
          }
        });
      }
    }

    const validateStaffItem = (item: any): string | null => {
      const uname = String(item?.username || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,30}$/.test(uname)) return `Invalid username "${uname}" (3-30 alphanumeric/_/- chars).`;
      if (!item?.role || !ALLOWED_STAFF_ROLES.includes(String(item.role) as any)) {
        return `Invalid role "${item?.role || ''}" for "${uname}".`;
      }
      if (item.password !== undefined && item.password !== '') {
        const pwd = String(item.password);
        if (pwd.length < 8 || pwd.length > 128) {
          return `Password for "${uname}" must be between 8 and 128 characters.`;
        }
      }
      if (item.branchCode !== undefined && item.branchCode !== '' && !/^[A-Za-z0-9_-]{2,12}$/.test(String(item.branchCode).trim())) {
        return `Invalid branch code for "${uname}".`;
      }
      if (item.staffNumber !== undefined && item.staffNumber !== '' && !/^\d+$/.test(String(item.staffNumber).trim())) {
        return `Employee number for "${uname}" must be strictly numeric.`;
      }
      if (item.phone !== undefined && item.phone !== '' && !/^[6-9]\d{9}$/.test(String(item.phone).trim())) {
        return `Invalid 10-digit Indian mobile number for "${uname}".`;
      }
      if (item.email !== undefined && item.email !== '') {
        const em = String(item.email).trim();
        if (em.length < 5 || em.length > 254 || !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(em)) {
          return `Invalid email address for "${uname}".`;
        }
      }
      if (item.fullName !== undefined && item.fullName !== '' && !/^[a-zA-Z\s.'-]{2,70}$/.test(String(item.fullName).trim())) {
        return `Invalid legal name for "${uname}".`;
      }
      return null;
    };

    let defaultHash: string | null = null;
    const getDefaultHash = async () => (defaultHash ??= await bcrypt.hash('GGYSecurePassword@2026', 10));

    if (rawList && rawList.length > 0) {
      const recordsToUpsert = [];
      for (const item of rawList) {
        const vErr = validateStaffItem(item);
        if (vErr) {
          return NextResponse.json({ success: false, message: vErr }, { status: 400, headers: NO_CACHE_HEADERS });
        }
        const uname = String(item.username).trim().toLowerCase();
        const existingRec = existingMap.get(uname);
        if ((item.role === 'SUPER_ADMIN_IT' || existingRec?.role === 'SUPER_ADMIN_IT') && auth.session.role !== 'SUPER_ADMIN_IT') {
          return NextResponse.json({ success: false, message: 'Only SUPER_ADMIN_IT can provision or modify IT Super Admin accounts.' }, { status: 403, headers: NO_CACHE_HEADERS });
        }
        let pwdHash: string;
        const isNewUser = !existingRec;
        if (item.password) {
          pwdHash = await bcrypt.hash(item.password, 10);
        } else {
          pwdHash = existingRec?.password_hash || (await getDefaultHash());
        }

        recordsToUpsert.push({
          staff_number: item.staffNumber ? String(item.staffNumber).trim() : undefined,
          username: uname,
          full_name: item.fullName ? String(item.fullName).trim() : 'Staff Member',
          email: item.email ? String(item.email).trim() : `${uname}@ggyfinance.in`,
          phone: item.phone ? String(item.phone).trim() : '9800000000',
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
        payloadAfter: { count: directory.length, usernames: directory.map((d) => ({ username: d.username, role: d.role })) }
      });
      return NextResponse.json(
        { success: true, message: 'Staff directory saved to Supabase', directory },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Single staff object payload: { staff: {...} } or {...}
    const staff = singleStaff;
    const singleErr = validateStaffItem(staff);
    if (singleErr) {
      return NextResponse.json(
        { success: false, message: singleErr },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const uname = String(staff.username).trim().toLowerCase();
    const existingSingle = existingMap.get(uname);
    if ((staff.role === 'SUPER_ADMIN_IT' || existingSingle?.role === 'SUPER_ADMIN_IT') && auth.session.role !== 'SUPER_ADMIN_IT') {
      return NextResponse.json({ success: false, message: 'Only SUPER_ADMIN_IT can provision or modify IT Super Admin accounts.' }, { status: 403, headers: NO_CACHE_HEADERS });
    }
    const isNewSingle = !existingSingle;
    const pwdHash = staff.password ? await bcrypt.hash(staff.password, 10) : (existingSingle?.password_hash || (await getDefaultHash()));

    const { data, error } = await supabase
      .from('users')
      .upsert({
        staff_number: staff.staffNumber ? String(staff.staffNumber).trim() : undefined,
        username: uname,
        full_name: staff.fullName ? String(staff.fullName).trim() : 'Staff Member',
        email: staff.email ? String(staff.email).trim() : `${uname}@ggyfinance.in`,
        phone: staff.phone ? String(staff.phone).trim() : '9800000000',
        password_hash: pwdHash,
        role: staff.role,
        branch_code: staff.branchCode || '2020',
        is_active: staff.isActive !== false,
        ...(isNewSingle && !staff.password ? { must_reset_password: true } : {}),
        updated_at: new Date().toISOString()
      }, { onConflict: 'username' })
      .select('id, staff_number, username, full_name, email, phone, role, branch_code, is_active, must_reset_password, created_at');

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
      mustResetPassword: Boolean(data[0].must_reset_password),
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
