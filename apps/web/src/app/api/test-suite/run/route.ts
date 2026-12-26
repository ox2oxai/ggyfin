import { NextResponse } from 'next/server';
import { requireStaffSession } from '../../../../lib/server-auth';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { writeServerAuditLog } from '../../../../lib/api-utils';
import {
  REGRESSION_SUITES,
  runFullRegressionSuite
} from '../../../../lib/regression-suite/registry';

export const dynamic = 'force-dynamic';

let isRegressionRunning = false;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT']);
    if (auth.errorResponse) return auth.errorResponse;
    const catalog = REGRESSION_SUITES.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      description: s.description,
      testCount: s.tests.length,
      tests: s.tests.map((t) => ({ id: t.id, name: t.name, category: t.category }))
    }));

    const totalTests = catalog.reduce((sum, s) => sum + s.testCount, 0);

    return NextResponse.json(
      {
        success: true,
        totalSuites: catalog.length,
        totalTests,
        suites: catalog
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Failed to list test suites' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  const auth = requireStaffSession(request, ['SUPER_ADMIN_IT']);
  if (auth.errorResponse) return auth.errorResponse;
  if (isRegressionRunning) {
    return NextResponse.json(
      { success: false, message: 'A regression suite run is already in progress. Please wait for it to finish.' },
      { status: 409, headers: NO_CACHE_HEADERS }
    );
  }
  isRegressionRunning = true;
  try {
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      // default body
    }

    const { suiteId, autoPurge } = body;
    if (suiteId && !REGRESSION_SUITES.some((s) => s.id === suiteId)) {
      return NextResponse.json(
        { success: false, message: `Unknown regression suite: ${suiteId}` },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const result = await runFullRegressionSuite({
      suiteId,
      autoPurge: autoPurge !== false
    });

    const auditRes = await writeServerAuditLog(getSupabaseAdminClient(), auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'REGRESSION_SUITE_EXECUTED',
      entityType: 'TEST_SUITE_ENGINE',
      entityId: suiteId || 'ALL_SUITES',
      payloadAfter: { suiteId: suiteId || 'ALL', autoPurge: autoPurge !== false },
      details: `Executed regression suite ${suiteId || 'ALL'}`
    });
    if (!auditRes.ok) {
      console.warn('[API /api/test-suite/run] Audit log failed:', auditRes.error);
    }

    return NextResponse.json(
      {
        success: true,
        result
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/test-suite/run] Regression execution error:', err);
    return NextResponse.json(
      { success: false, message: `Regression runner error: ${err?.message || err}` },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  } finally {
    isRegressionRunning = false;
  }
}
