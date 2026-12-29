import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { parseIstDateBounds, sanitizeDbError } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
};

function extractClientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return '127.0.0.1';
}

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { page, pageSize, from, to, searchLike } = parsePaginationParams(request, 25, 100);
    const { searchParams } = new URL(request.url);
    const category = (searchParams.get('category') || '').trim();
    const startDateRaw = (searchParams.get('startDate') || '').trim();
    const endDateRaw = (searchParams.get('endDate') || '').trim();

    if ((startDateRaw && Number.isNaN(Date.parse(startDateRaw))) || (endDateRaw && Number.isNaN(Date.parse(endDateRaw)))) {
      return NextResponse.json(
        { success: false, message: 'Invalid startDate or endDate filter' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { startIso, endIso } = parseIstDateBounds(startDateRaw, endDateRaw);

    let query = supabase
      .from('audit_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (category && category !== 'ALL') {
      query = query.eq('category', category);
    }
    if (searchLike) {
      query = query.or(`action.ilike.%${searchLike}%,entity_id.ilike.%${searchLike}%,entity_type.ilike.%${searchLike}%,payload_after->>actorUsername.ilike.%${searchLike}%,payload_after->>target.ilike.%${searchLike}%`);
    }
    if (startIso) {
      query = query.gte('created_at', startIso);
    }
    if (endIso) {
      query = query.lte('created_at', endIso);
    }

    const buildCountQuery = (cat?: string) => {
      let q = supabase.from('audit_logs').select('id', { count: 'exact', head: true });
      if (cat) q = q.eq('category', cat);
      if (startIso) q = q.gte('created_at', startIso);
      if (endIso) q = q.lte('created_at', endIso);
      if (searchLike) q = q.or(`action.ilike.%${searchLike}%,entity_id.ilike.%${searchLike}%,entity_type.ilike.%${searchLike}%,payload_after->>actorUsername.ilike.%${searchLike}%,payload_after->>target.ilike.%${searchLike}%`);
      return q;
    };

    const [
      { data, count, error },
      { count: allCount, error: allCountErr },
      { count: adminCount, error: adminCountErr },
      { count: opsCount, error: opsCountErr },
      { count: secCount, error: secCountErr }
    ] = await Promise.all([
      query,
      buildCountQuery(),
      buildCountQuery('INTENDED_ADMIN_UPDATE'),
      buildCountQuery('OPERATIONAL_BANKING_EVENT'),
      buildCountQuery('SECURITY_EVENT')
    ]);

    if (error || allCountErr || adminCountErr || opsCountErr || secCountErr) {
      const firstErr = error || allCountErr || adminCountErr || opsCountErr || secCountErr;
      console.error('[API /api/audit] Supabase query error:', firstErr?.message);
      return NextResponse.json(
        { success: false, message: sanitizeDbError(firstErr, 'Audit store query failed') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const audits = (data || []).map((log) => {
      const payload = (log.payload_after && typeof log.payload_after === 'object') ? log.payload_after : {};
      const detailsVal = payload.details
        ? (typeof payload.details === 'string' ? payload.details : (payload.details.message || JSON.stringify(payload.details)))
        : (typeof log.details === 'string' ? log.details : JSON.stringify(log.details || {}));

      return {
        id: String(log.id),
        timestamp: log.created_at,
        actor: payload.actorUsername || payload.userRole || 'SYSTEM',
        userId: log.user_id || null,
        action: log.action,
        entityType: log.entity_type,
        entityId: log.entity_id,
        resource: log.entity_type,
        resourceId: log.entity_id,
        category: log.category || payload.category || 'OPERATIONAL_BANKING_EVENT',
        actorStaffNumber: payload.actorStaffNumber || 'SYSTEM',
        actorUsername: payload.actorUsername || 'system',
        actorRole: payload.userRole || payload.actorRole || 'SYSTEM',
        target: payload.target || log.entity_id || log.entity_type || 'SYSTEM',
        details: detailsVal || 'System event recorded',
        ip: log.ip_address || '127.0.0.1',
        userAgent: log.user_agent || null,
        payloadBefore: log.payload_before ?? null,
        payloadAfter: log.payload_after ?? null,
        severity: (log.category === 'SECURITY_EVENT') ? 'HIGH' : 'INFO'
      };
    });

    return NextResponse.json(
      {
        success: true,
        audits,
        events: audits,
        pagination: buildPaginationMeta(page, pageSize, count ?? audits.length),
        counts: {
          all: allCount ?? audits.length,
          intendedAdmin: adminCount ?? 0,
          operational: opsCount ?? 0,
          security: secCount ?? 0
        }
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/audit] Supabase read error:', err);
    return NextResponse.json(
      { success: false, message: sanitizeDbError(err, 'Unable to load immutable audit logs') },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request);
    if (auth.errorResponse) return auth.errorResponse;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const event = body?.event || body;

    if (!event || !event.action || !/^[A-Z0-9_]{3,80}$/.test(String(event.action))) {
      return NextResponse.json(
        { success: false, message: 'Invalid payload: valid uppercase action code is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const supabase = getSupabaseAdminClient();
    const clientIp = extractClientIp(request);
    const payloadAfter = {
      ...(event.payload_after || {}),
      userRole: auth.session?.role || 'SYSTEM',
      actorStaffNumber: auth.session?.staffNumber || 'SYSTEM',
      actorUsername: auth.session?.username || 'system',
      target: event.target || event.entityId || 'SYSTEM',
      details: typeof event.details === 'object' ? event.details : { message: event.details || '' }
    };

    const allowedCategories = ['INTENDED_ADMIN_UPDATE', 'OPERATIONAL_BANKING_EVENT', 'SECURITY_EVENT', 'DEPOSITS'];
    const requestedCategory = String(event.category || '');
    const insertPayload: any = {
      action: String(event.action),
      entity_type: event.resource || event.entityType || 'SYSTEM_MODULE',
      entity_id: event.resourceId || event.entityId || 'SYS-01',
      user_id: auth.session?.userId || null,
      ip_address: clientIp,
      user_agent: request.headers.get('user-agent') || 'GGYF-Web-Portal',
      payload_before: event.payload_before ?? null,
      payload_after: payloadAfter,
      category: (['SUPER_ADMIN_IT', 'SYSTEM_ADMIN'].includes(auth.session.role) && allowedCategories.includes(requestedCategory))
        ? requestedCategory
        : 'OPERATIONAL_BANKING_EVENT'
    };

    const { data, error } = await supabase.from('audit_logs').insert(insertPayload).select();

    if (error) {
      console.warn('[API /api/audit] Supabase insert warning:', error.message);
      return NextResponse.json(
        { success: false, message: sanitizeDbError(error, 'Failed to record audit event') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, message: 'Audit event logged to Supabase', audit: data?.[0] },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/audit] POST error:', err);
    return NextResponse.json(
      { success: false, message: 'Internal server error' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
