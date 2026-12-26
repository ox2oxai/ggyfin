import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { writeServerAuditLog, NO_CACHE_HEADERS, sanitizeDbError } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT']);
    if (auth.errorResponse) return auth.errorResponse;

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from('audit_logs')
      .select('payload_after')
      .eq('action', 'PIGMY_MOCK_MODE_UPDATED')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1);

    if (error) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(error, 'Failed to read Pigmy mock mode') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const enabled = Boolean((data?.[0]?.payload_after as any)?.enabled);
    return NextResponse.json({ success: true, enabled }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Failed to read Pigmy mock mode' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT']);
    if (auth.errorResponse) return auth.errorResponse;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON payload' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    if (typeof body?.enabled !== 'boolean') {
      return NextResponse.json({ success: false, message: 'Boolean enabled flag is required' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const enabled = body.enabled;
    const supabase = getSupabaseAdminClient();

    const auditRes = await writeServerAuditLog(supabase, auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'PIGMY_MOCK_MODE_UPDATED',
      entityType: 'TEST_SUITE_ENGINE',
      entityId: 'PIGMY_MOCK_MODE',
      payloadAfter: { enabled },
      details: `Super Admin IT turned Pigmy mock data visibility ${enabled ? 'ON (maintenance/testing)' : 'OFF (production only)'}`
    });

    if (!auditRes.ok) {
      return NextResponse.json(
        { success: false, message: auditRes.error || 'Failed to update Pigmy mock mode' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: true,
        enabled,
        message: enabled
          ? 'Pigmy mock data visibility enabled for maintenance testing.'
          : 'Pigmy mock data visibility disabled (production-only mode).'
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Failed to update Pigmy mock mode' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
