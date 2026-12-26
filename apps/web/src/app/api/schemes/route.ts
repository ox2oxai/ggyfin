import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const ALLOWED_FREQUENCIES = ['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY', 'BULLET'] as const;

function mapSchemeRow(s: any) {
  return {
    id: s.id,
    schemeCode: s.scheme_code,
    name: s.name,
    minAmount: Number(s.min_amount),
    maxAmount: Number(s.max_amount),
    interestRate: Number(s.interest_rate),
    defaultTenureMonths: Number(s.default_tenure_months),
    minTenureMonths: Number(s.min_tenure_months),
    maxTenureMonths: Number(s.max_tenure_months),
    frequency: s.frequency,
    purpose: s.purpose,
    isActive: s.is_active
  };
}

function validateAndNormalizeScheme(s: any): { error?: string; row?: any } {
  const schemeCode = String(s?.schemeCode ?? '').trim();
  const name = String(s?.name ?? '').trim();
  if (!/^[A-Za-z0-9_-]{2,32}$/.test(schemeCode) || name.length < 2 || name.length > 100) {
    return { error: 'Valid schemeCode (2-32 chars) and name (2-100 chars) are required' };
  }
  const freq = String(s?.frequency || 'MONTHLY').trim().toUpperCase();
  if (!ALLOWED_FREQUENCIES.includes(freq as any)) {
    return { error: `Invalid frequency "${freq}" for ${schemeCode}` };
  }

  const minAmount = s.minAmount !== undefined ? Number(s.minAmount) : 10000;
  const maxAmount = s.maxAmount !== undefined ? Number(s.maxAmount) : 50000;
  const interestRate = s.interestRate !== undefined ? Number(s.interestRate) : 12.0;
  const defaultTenure = s.defaultTenureMonths !== undefined ? Number(s.defaultTenureMonths) : 12;
  const minTenure = s.minTenureMonths !== undefined ? Number(s.minTenureMonths) : 6;
  const maxTenure = s.maxTenureMonths !== undefined ? Number(s.maxTenureMonths) : 24;

  if (!Number.isFinite(minAmount) || !Number.isFinite(maxAmount) || minAmount <= 0 || minAmount > maxAmount) {
    return { error: `Invalid amount bounds for ${schemeCode}` };
  }
  if (!Number.isFinite(interestRate) || interestRate <= 0 || interestRate > 36) {
    return { error: `Invalid interest rate for ${schemeCode} (must be > 0 and <= 36%)` };
  }
  if (!Number.isFinite(minTenure) || !Number.isFinite(defaultTenure) || !Number.isFinite(maxTenure) || minTenure < 1 || minTenure > defaultTenure || defaultTenure > maxTenure) {
    return { error: `Invalid tenure bounds for ${schemeCode}` };
  }

  return {
    row: {
      scheme_code: schemeCode,
      name,
      min_amount: String(minAmount),
      max_amount: String(maxAmount),
      interest_rate: String(interestRate),
      default_tenure_months: Math.floor(defaultTenure),
      min_tenure_months: Math.floor(minTenure),
      max_tenure_months: Math.floor(maxTenure),
      frequency: freq,
      purpose: s.purpose || 'Working capital and micro-enterprise development',
      is_active: s.isActive !== false,
      updated_at: new Date().toISOString()
    }
  };
}

export async function GET() {
  try {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from('credit_schemes')
      .select('*')
      .order('scheme_code', { ascending: true });

    if (error) {
      console.error('[API /api/schemes] Supabase read error:', error);
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to load schemes') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const schemes = (data || []).map(mapSchemeRow);
    return NextResponse.json({ success: true, schemes }, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    console.error('[API /api/schemes] Supabase read error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load schemes' }, { status: 500, headers: NO_CACHE_HEADERS });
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

    // Check if payload is batch array: { schemes: [...] } or [...]
    const rawList = Array.isArray(body) ? body : Array.isArray(body?.schemes) ? body.schemes : null;

    if (rawList && rawList.length > 0) {
      if (rawList.length > 100) {
        return NextResponse.json({ success: false, message: 'Batch size cannot exceed 100 schemes.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const recordsToUpsert = [];
      for (const s of rawList) {
        const res = validateAndNormalizeScheme(s);
        if (res.error || !res.row) {
          return NextResponse.json({ success: false, message: res.error || 'Invalid scheme record' }, { status: 400, headers: NO_CACHE_HEADERS });
        }
        recordsToUpsert.push(res.row);
      }

      const { data, error } = await supabase
        .from('credit_schemes')
        .upsert(recordsToUpsert, { onConflict: 'scheme_code' })
        .select();

      if (error) {
        console.error('[API /api/schemes] Batch upsert error:', error);
        return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to save schemes') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      const schemes = (data || []).map(mapSchemeRow);
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'CREDIT_SCHEMES_BATCH_SAVED',
        entityType: 'CREDIT_SCHEME',
        entityId: `BATCH_${schemes.length}`,
        payloadAfter: { count: schemes.length, codes: schemes.map((s) => s.schemeCode) },
        details: `Saved ${schemes.length} credit scheme(s)`
      });

      return NextResponse.json({ success: true, message: 'Schemes saved to Supabase', schemes }, { headers: NO_CACHE_HEADERS });
    }

    // Single scheme payload
    const scheme = body.scheme || body;
    const singleRes = validateAndNormalizeScheme(scheme);
    if (singleRes.error || !singleRes.row) {
      return NextResponse.json(
        { success: false, message: singleRes.error || 'Invalid payload: schemeCode and name are required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { data, error } = await supabase
      .from('credit_schemes')
      .upsert(singleRes.row, { onConflict: 'scheme_code' })
      .select();

    if (error) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(error, 'Failed to save scheme') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const mappedScheme = data?.[0] ? mapSchemeRow(data[0]) : null;
    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'CREDIT_SCHEME_SAVED',
      entityType: 'CREDIT_SCHEME',
      entityId: singleRes.row.scheme_code,
      payloadAfter: mappedScheme || singleRes.row,
      details: `Credit scheme ${singleRes.row.scheme_code} (${singleRes.row.name}) saved`
    });

    return NextResponse.json(
      { success: true, message: 'Scheme saved to Supabase', scheme: mappedScheme },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/schemes] POST error:', err);
    return NextResponse.json(
      { success: false, message: 'Internal server error' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
