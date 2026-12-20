import { NextResponse } from 'next/server';
import { purgeTestData } from '../../../../lib/test-isolation';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';

export const dynamic = 'force-dynamic';

function extractClientIp(req: Request): string { return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip')?.trim() || '127.0.0.1'; }

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT']);
    if (auth.errorResponse) return auth.errorResponse;
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      // empty body
    }

    const { testRunId } = body;
    const summary = await purgeTestData(testRunId);

    // Disable Pigmy mock visibility before exiting maintenance window
    try {
      const supabase = getSupabaseAdminClient();
      await supabase.from('audit_logs').insert({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'PIGMY_MOCK_MODE_UPDATED',
        entity_type: 'TEST_SUITE_ENGINE',
        entity_id: 'PIGMY_MOCK_MODE',
        ip_address: extractClientIp(request),
        payload_after: {
          enabled: false,
          actorStaffNumber: '202010',
          actorUsername: 'it_superadmin',
          actorRole: 'SUPER_ADMIN_IT',
          details: 'Auto-disabled Pigmy mock visibility after maintenance purge'
        }
      });
    } catch {}

    // Record immutable audit event of test purge
    try {
      const supabase = getSupabaseAdminClient();
      await supabase.from('audit_logs').insert({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'TEST_DATA_PURGED',
        entity_type: 'TEST_SUITE_ENGINE',
        entity_id: testRunId || 'ALL_TEST_DATA',
        ip_address: extractClientIp(request),
        payload_after: {
          ...summary,
          actorStaffNumber: '202010',
          actorUsername: 'it_superadmin',
          actorRole: 'SUPER_ADMIN_IT',
          details: 'Tech Admin triggered test residue purge: ' + summary.message
        }
      });
    } catch (auditErr) {
      console.warn('[API /api/test-suite/purge] Audit log insert warning:', auditErr);
    }

    return NextResponse.json(
      {
        success: summary.success,
        summary
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/test-suite/purge] Purge error:', err);
    return NextResponse.json(
      { success: false, message: `Purge error: ${err?.message || err}` },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
