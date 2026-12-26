import { NextResponse } from 'next/server';
import { purgeTestData } from '../../../../lib/test-isolation';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { writeServerAuditLog } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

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

    const supabase = getSupabaseAdminClient();
    const [mockAudit, purgeAudit] = await Promise.all([
      writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'PIGMY_MOCK_MODE_UPDATED',
        entityType: 'TEST_SUITE_ENGINE',
        entityId: 'PIGMY_MOCK_MODE',
        payloadAfter: { enabled: false },
        details: 'Auto-disabled Pigmy mock visibility after maintenance purge'
      }),
      writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'TEST_DATA_PURGED',
        entityType: 'TEST_SUITE_ENGINE',
        entityId: testRunId || 'ALL_TEST_DATA',
        payloadAfter: summary,
        details: 'Tech Admin triggered test residue purge: ' + summary.message
      })
    ]);
    if (!mockAudit.ok || !purgeAudit.ok) {
      console.warn('[API /api/test-suite/purge] Audit log warning:', mockAudit.error || purgeAudit.error);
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
