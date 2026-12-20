import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';

export const dynamic = 'force-dynamic';

function extractClientIp(req: Request): string { return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip')?.trim() || '127.0.0.1'; }

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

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
      .limit(1);

    if (error) {
      return NextResponse.json(
        { success: false, message: error.message },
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

    const body = await request.json().catch(() => ({}));
    const enabled = Boolean(body?.enabled);
    const supabase = getSupabaseAdminClient();

    const { error } = await supabase.from('audit_logs').insert({
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'PIGMY_MOCK_MODE_UPDATED',
      entity_type: 'TEST_SUITE_ENGINE',
      entity_id: 'PIGMY_MOCK_MODE',
      user_id: auth.session?.userId || null,
      ip_address: extractClientIp(request),
      payload_after: {
        enabled,
        actorStaffNumber: auth.session?.staffNumber || '202010',
        actorUsername: auth.session?.username || 'it_superadmin',
        actorRole: 'SUPER_ADMIN_IT',
        details: `Super Admin IT turned Pigmy mock data visibility ${enabled ? 'ON (maintenance/testing)' : 'OFF (production only)'}`
      }
    });

    if (error) {
      return NextResponse.json(
        { success: false, message: error.message },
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
