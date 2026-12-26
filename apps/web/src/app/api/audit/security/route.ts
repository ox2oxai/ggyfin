import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../../lib/pagination';
import { NO_CACHE_HEADERS, sanitizeDbError } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/audit/security
 * Verifies DB-level hash-chained audit events and surfaces any direct-SQL bypass alerts.
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { page, pageSize, from, to } = parsePaginationParams(request);
    const [{ data, count, error }, { count: globalBypassCount }] = await Promise.all([
      supabase
        .from('db_audit_events')
        .select('*', { count: 'exact' })
        .order('id', { ascending: false })
        .range(from, to),
      supabase
        .from('db_audit_events')
        .select('id', { count: 'exact', head: true })
        .eq('is_bypass_suspected', true)
    ]);

    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to query security audit chain') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const events = data || [];
    const bypassEvents = events.filter((e: any) => e.is_bypass_suspected);

    // Verify prev_hash -> row_hash continuity across consecutive committed rows
    // (sequence gaps from rolled-back transactions do not break the chain)
    const asc = [...events].reverse();
    let chainIntact = true;
    let brokenAtId: number | null = null;
    for (let i = 1; i < asc.length; i++) {
      if (asc[i].prev_hash !== asc[i - 1].row_hash) {
        chainIntact = false;
        brokenAtId = asc[i].id;
        break;
      }
    }

    return NextResponse.json({
      success: true,
      chainIntact,
      brokenAtId,
      totalEventsSampled: events.length,
      bypassCount: globalBypassCount ?? bypassEvents.length,
      events,
      pagination: buildPaginationMeta(page, pageSize, count ?? events.length)
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/audit/security GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to inspect DB audit security events' }, { status: 500 });
  }
}
