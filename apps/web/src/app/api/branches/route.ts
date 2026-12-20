import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';

export const dynamic = 'force-dynamic';

const PRIMARY_BRANCH_MAP_URL = 'https://maps.app.goo.gl/eHLpddALVRiDmBXy5';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'private, no-cache'
};

interface BranchLocationMeta {
  mapUrl?: string;
  latitude?: number;
  longitude?: number;
}

async function getLocationMetaMap(supabase: any): Promise<Map<string, BranchLocationMeta>> {
  const map = new Map<string, BranchLocationMeta>();
  try {
    const { data } = await supabase
      .from('audit_logs')
      .select('entity_id, payload_after')
      .eq('action', 'BRANCH_LOCATION_UPDATED')
      .order('created_at', { ascending: false })
      .limit(100);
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

export async function GET() {
  try {
    const supabase = getSupabaseAdminClient();
    const [{ data, error }, locMap] = await Promise.all([
      supabase.from('branches').select('*').order('sol_id', { ascending: true }),
      getLocationMetaMap(supabase)
    ]);

    if (!error && Array.isArray(data) && data.length > 0) {
      const branches = data.map((b) => mapBranchRow(b, locMap));
      return NextResponse.json({ success: true, branches }, { headers: NO_CACHE_HEADERS });
    }
  } catch (err) {
    console.error('[API /api/branches] Supabase read error:', err);
  }

  return NextResponse.json({ success: true, branches: [] }, { headers: NO_CACHE_HEADERS });
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const supabase = getSupabaseAdminClient();

    // Check if payload is batch array: { branches: [...] } or [...]
    const rawList = Array.isArray(body) ? body : Array.isArray(body.branches) ? body.branches : null;

    if (rawList && rawList.length > 0) {
      const recordsToUpsert = rawList
        .map((b: any) => ({
          sol_id: String(b.solId || b.branchCode).trim(),
          name: String(b.name).trim(),
          type: b.type || 'Standard NBFC SOL',
          address: b.address || '',
          manager: b.manager || '',
          phone: b.phone || '',
          email: b.email || '',
          operating_hours: b.operatingHours || 'Mon - Sat: 9:00 AM - 6:00 PM',
          is_active: b.isActive !== false,
          updated_at: new Date().toISOString()
        }))
        .filter((b: any) => b.sol_id && b.name);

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
        return NextResponse.json({ success: false, message: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      const locationLogs = rawList
        .filter((b: any) => (b.solId || b.branchCode) && (b.mapUrl !== undefined || b.latitude !== undefined || b.longitude !== undefined))
        .map((b: any) => ({
          category: 'INTENDED_ADMIN_UPDATE',
          action: 'BRANCH_LOCATION_UPDATED',
          entity_type: 'BRANCH',
          entity_id: String(b.solId || b.branchCode).trim(),
          user_id: auth.session.userId,
          ip_address: '127.0.0.1',
          payload_after: {
            mapUrl: typeof b.mapUrl === 'string' ? b.mapUrl.trim() : '',
            latitude: typeof b.latitude === 'number' && Number.isFinite(b.latitude) ? b.latitude : null,
            longitude: typeof b.longitude === 'number' && Number.isFinite(b.longitude) ? b.longitude : null
          }
        }));
      if (locationLogs.length > 0) {
        await supabase.from('audit_logs').insert(locationLogs);
      }

      const locMap = await getLocationMetaMap(supabase);
      const branches = (data || []).map((b) => mapBranchRow(b, locMap));

      return NextResponse.json({ success: true, message: 'Branches saved to Supabase', branches }, { headers: NO_CACHE_HEADERS });
    }

    // Single branch payload
    const branch = body.branch || body;
    const solId = String(branch?.solId || branch?.branchCode || '').trim();
    const name = String(branch?.name || '').trim();

    if (!solId || !name) {
      return NextResponse.json(
        { success: false, message: 'Invalid payload: solId and name are required' },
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
      return NextResponse.json({ success: false, message: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    if (branch.mapUrl !== undefined || branch.latitude !== undefined || branch.longitude !== undefined) {
      await supabase.from('audit_logs').insert({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'BRANCH_LOCATION_UPDATED',
        entity_type: 'BRANCH',
        entity_id: solId,
        user_id: auth.session.userId,
        ip_address: '127.0.0.1',
        payload_after: {
          mapUrl: typeof branch.mapUrl === 'string' ? branch.mapUrl.trim() : '',
          latitude: typeof branch.latitude === 'number' && Number.isFinite(branch.latitude) ? branch.latitude : null,
          longitude: typeof branch.longitude === 'number' && Number.isFinite(branch.longitude) ? branch.longitude : null
        }
      });
    }

    const locMap = await getLocationMetaMap(supabase);
    const savedBranch = data?.[0] ? mapBranchRow(data[0], locMap) : null;

    return NextResponse.json({ success: true, message: 'Branch saved to Supabase', branch: savedBranch }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/branches] POST error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Internal server error' },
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
    const { error } = await supabase.from('branches').delete().eq('sol_id', solId);
    if (error) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }
    const [{ data: remaining }, locMap] = await Promise.all([
      supabase.from('branches').select('*').order('sol_id', { ascending: true }),
      getLocationMetaMap(supabase)
    ]);
    const branches = (remaining || []).map((b: any) => mapBranchRow(b, locMap));
    return NextResponse.json({ success: true, message: `Branch SOL ${solId} deleted`, branches }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/branches] DELETE error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Internal server error' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
