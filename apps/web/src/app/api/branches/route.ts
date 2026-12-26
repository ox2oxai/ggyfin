import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { fetchAllRows, writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const PRIMARY_BRANCH_MAP_URL = 'https://maps.app.goo.gl/eHLpddALVRiDmBXy5';

interface BranchLocationMeta {
  mapUrl?: string;
  latitude?: number;
  longitude?: number;
}

async function getLocationMetaMap(supabase: any): Promise<Map<string, BranchLocationMeta>> {
  const map = new Map<string, BranchLocationMeta>();
  try {
    const { data } = await fetchAllRows((rFrom, rTo) =>
      supabase
        .from('audit_logs')
        .select('entity_id, payload_after')
        .eq('action', 'BRANCH_LOCATION_UPDATED')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(rFrom, rTo)
    );
    for (const row of data || []) {
      const solId = String(row.entity_id || '').trim();
      if (!solId || map.has(solId)) continue;
      const p = (row.payload_after && typeof row.payload_after === 'object' ? row.payload_after : {}) as any;
      map.set(solId, {
        mapUrl: typeof p.mapUrl === 'string' && p.mapUrl.trim() ? p.mapUrl.trim() : undefined,
        latitude: typeof p.latitude === 'number' && Number.isFinite(p.latitude) ? p.latitude : undefined,
        longitude: typeof p.longitude === 'number' && Number.isFinite(p.longitude) ? p.longitude : undefined
      });
    }
  } catch {}
  return map;
}

function mapBranchRow(b: any, locMap: Map<string, BranchLocationMeta>) {
  const loc = locMap.get(b.sol_id);
  const defaultMapUrl = b.sol_id === '2020' ? PRIMARY_BRANCH_MAP_URL : undefined;
  return {
    id: b.id,
    solId: b.sol_id,
    branchCode: b.sol_id,
    name: b.name,
    type: b.type,
    address: b.address,
    manager: b.manager,
    phone: b.phone,
    email: b.email,
    operatingHours: b.operating_hours,
    mapUrl: loc?.mapUrl ?? (typeof b.map_url === 'string' && b.map_url ? b.map_url : defaultMapUrl),
    latitude: loc?.latitude ?? (typeof b.latitude === 'number' ? b.latitude : undefined),
    longitude: loc?.longitude ?? (typeof b.longitude === 'number' ? b.longitude : undefined),
    isActive: b.is_active
  };
}

export async function GET(request: Request) {
  const isStaff = !requireStaffSession(request).errorResponse;
  try {
    const supabase = getSupabaseAdminClient();
    const [{ data, error }, locMap] = await Promise.all([
      supabase.from('branches').select('*').order('sol_id', { ascending: true }),
      getLocationMetaMap(supabase)
    ]);

    if (error) {
      console.error('[API /api/branches] Supabase read error:', error);
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to load branches') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const branches = (data || [])
      .filter((b) => isStaff || b.is_active !== false)
      .map((b) => {
        const mapped = mapBranchRow(b, locMap);
        if (!isStaff) {
          return { ...mapped, manager: '' };
        }
        return mapped;
      });
    return NextResponse.json({ success: true, branches }, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    console.error('[API /api/branches] Supabase read error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load branches' }, { status: 500, headers: NO_CACHE_HEADERS });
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

    // Check if payload is batch array: { branches: [...] } or [...]
    const rawList = Array.isArray(body) ? body : Array.isArray(body?.branches) ? body.branches : null;

    if (rawList && rawList.length > 0) {
      if (rawList.length > 100) {
        return NextResponse.json({ success: false, message: 'Batch size cannot exceed 100 branches.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const recordsToUpsert = rawList
        .map((b: any) => ({
          sol_id: String(b?.solId ?? b?.branchCode ?? '').trim(),
          name: String(b?.name ?? '').trim(),
          type: b?.type || 'Standard NBFC SOL',
          address: b?.address || '',
          manager: b?.manager || '',
          phone: b?.phone || '',
          email: b?.email || '',
          operating_hours: b?.operatingHours || 'Mon - Sat: 9:00 AM - 6:00 PM',
          is_active: b?.isActive !== false,
          updated_at: new Date().toISOString()
        }))
        .filter((b: any) => /^[A-Za-z0-9_-]{2,12}$/.test(b.sol_id) && b.name.length >= 2 && b.name.length <= 100);

      if (recordsToUpsert.length === 0) {
        return NextResponse.json(
          { success: false, message: 'No valid branch records found in payload' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const { data, error } = await supabase
        .from('branches')
        .upsert(recordsToUpsert, { onConflict: 'sol_id' })
        .select();

      if (error) {
        console.error('[API /api/branches] Batch upsert error:', error);
        return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to save branches') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      for (const b of rawList) {
        const sol = String(b.solId || b.branchCode || '').trim();
        if (!sol) continue;
        if (b.mapUrl !== undefined || b.latitude !== undefined || b.longitude !== undefined) {
          await writeServerAuditLog(supabase, auth.session, request, {
            category: 'INTENDED_ADMIN_UPDATE',
            action: 'BRANCH_LOCATION_UPDATED',
            entityType: 'BRANCH',
            entityId: sol,
            payloadAfter: {
              mapUrl: typeof b.mapUrl === 'string' ? b.mapUrl.trim() : '',
              latitude: typeof b.latitude === 'number' && Number.isFinite(b.latitude) ? b.latitude : null,
              longitude: typeof b.longitude === 'number' && Number.isFinite(b.longitude) ? b.longitude : null
            },
            details: `Branch SOL ${sol} location coordinates/map updated`
          });
        }
      }
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'BRANCHES_BATCH_SAVED',
        entityType: 'BRANCH',
        entityId: `BATCH_${(data || []).length}`,
        payloadAfter: { count: (data || []).length },
        details: `Saved ${(data || []).length} branch record(s)`
      });

      const locMap = await getLocationMetaMap(supabase);
      const branches = (data || []).map((b) => mapBranchRow(b, locMap));

      return NextResponse.json({ success: true, message: 'Branches saved to Supabase', branches }, { headers: NO_CACHE_HEADERS });
    }

    // Single branch payload
    const branch = body?.branch || body;
    const solId = String(branch?.solId ?? branch?.branchCode ?? '').trim();
    const name = String(branch?.name ?? '').trim();

    if (!/^[A-Za-z0-9_-]{2,12}$/.test(solId) || name.length < 2 || name.length > 100) {
      return NextResponse.json(
        { success: false, message: 'Invalid payload: valid solId (2-12 chars) and name (2-100 chars) are required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { data, error } = await supabase
      .from('branches')
      .upsert(
        {
          sol_id: solId,
          name: name,
          type: branch.type || 'Standard NBFC SOL',
          address: branch.address || '',
          manager: branch.manager || '',
          phone: branch.phone || '',
          email: branch.email || '',
          operating_hours: branch.operatingHours || 'Mon - Sat: 9:00 AM - 6:00 PM',
          is_active: branch.isActive !== false,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'sol_id' }
      )
      .select();

    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to save branch') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    if (branch.mapUrl !== undefined || branch.latitude !== undefined || branch.longitude !== undefined) {
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'BRANCH_LOCATION_UPDATED',
        entityType: 'BRANCH',
        entityId: solId,
        payloadAfter: {
          mapUrl: typeof branch.mapUrl === 'string' ? branch.mapUrl.trim() : '',
          latitude: typeof branch.latitude === 'number' && Number.isFinite(branch.latitude) ? branch.latitude : null,
          longitude: typeof branch.longitude === 'number' && Number.isFinite(branch.longitude) ? branch.longitude : null
        },
        details: `Branch SOL ${solId} location updated`
      });
    } else {
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'BRANCH_SAVED',
        entityType: 'BRANCH',
        entityId: solId,
        payloadAfter: { solId, name, isActive: branch.isActive !== false },
        details: `Branch SOL ${solId} (${name}) saved`
      });
    }

    const locMap = await getLocationMetaMap(supabase);
    const savedBranch = data?.[0] ? mapBranchRow(data[0], locMap) : null;

    return NextResponse.json({ success: true, message: 'Branch saved to Supabase', branch: savedBranch }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/branches] POST error:', err);
    return NextResponse.json(
      { success: false, message: 'Failed to save branch' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const { searchParams } = new URL(request.url);
    const solId = String(searchParams.get('solId') || '').trim();
    if (!solId) {
      return NextResponse.json({ success: false, message: 'solId is required' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    if (solId === '2020') {
      return NextResponse.json({ success: false, message: 'Primary branch SOL 2020 cannot be deleted' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const supabase = getSupabaseAdminClient();
    const { data: assignedStaff, error: staffErr } = await supabase
      .from('users')
      .select('id')
      .eq('branch_code', solId)
      .eq('is_active', true)
      .limit(1);
    if (staffErr) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(staffErr, 'Failed to verify branch staff assignments') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    if (assignedStaff && assignedStaff.length > 0) {
      return NextResponse.json(
        { success: false, message: `Cannot delete branch SOL ${solId}: active staff are still assigned to this branch.` },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    const { error } = await supabase.from('branches').delete().eq('sol_id', solId);
    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to delete branch') }, { status: 500, headers: NO_CACHE_HEADERS });
    }
    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'BRANCH_DELETED',
      entityType: 'BRANCH',
      entityId: solId,
      payloadBefore: { solId },
      details: `Branch SOL ${solId} deleted`
    });
    const [{ data: remaining, error: remErr }, locMap] = await Promise.all([
      supabase.from('branches').select('*').order('sol_id', { ascending: true }),
      getLocationMetaMap(supabase)
    ]);
    if (remErr) {
      return NextResponse.json({ success: true, message: `Branch SOL ${solId} deleted`, branches: [] }, { headers: NO_CACHE_HEADERS });
    }
    const branches = (remaining || []).map((b: any) => mapBranchRow(b, locMap));
    return NextResponse.json({ success: true, message: `Branch SOL ${solId} deleted`, branches }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/branches] DELETE error:', err);
    return NextResponse.json(
      { success: false, message: 'Failed to delete branch' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
