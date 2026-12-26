import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession, escapePostgrestLike } from '../../../lib/server-auth';
import { sanitizeDbError } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

/**
 * GET /api/places?q=...
 * Returns up to 20 distinct existing place names from customers and branches.
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request);
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = new URL(request.url);
    const rawQ = (searchParams.get('q') || '').trim().replace(/[,()<>]/g, '').slice(0, 60);
    const safeLike = rawQ ? escapePostgrestLike(rawQ) : '';

    const supabase = getSupabaseAdminClient();

    let custQuery = supabase
      .from('customers')
      .select('village_taluk, address_line')
      .order('created_at', { ascending: false })
      .limit(200);

    if (safeLike) {
      custQuery = custQuery.or(`village_taluk.ilike.%${safeLike}%,address_line.ilike.%${safeLike}%`);
    }

    const [{ data: custRows, error: custErr }, { data: branchRows, error: branchErr }] = await Promise.all([
      custQuery,
      supabase.from('branches').select('name, address').eq('is_active', true).limit(50)
    ]);

    if (custErr || branchErr) {
      console.error('[API /api/places GET] Query error:', custErr || branchErr);
      return NextResponse.json({ success: false, message: sanitizeDbError(custErr || branchErr, 'Failed to load places') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const placeSet = new Set<string>();
    for (const row of custRows || []) {
      const vt = typeof row.village_taluk === 'string' ? row.village_taluk.trim() : '';
      const addr = typeof row.address_line === 'string' ? row.address_line.trim() : '';
      if (vt && vt.length >= 2) placeSet.add(vt);
      else if (addr && addr.length >= 2 && addr.length <= 80) placeSet.add(addr);
    }

    for (const br of branchRows || []) {
      const name = typeof br.name === 'string' ? br.name.trim() : '';
      if (name && (!rawQ || name.toLowerCase().includes(rawQ.toLowerCase()))) {
        placeSet.add(name);
      }
    }

    const places = Array.from(placeSet).slice(0, 20);
    return NextResponse.json({ success: true, places }, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    console.error('[API /api/places GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load places' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
