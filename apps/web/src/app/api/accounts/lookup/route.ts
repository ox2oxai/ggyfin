import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { isValidMobile, sanitizeDigits } from '@nbfc/shared';
import { NO_CACHE_HEADERS, sanitizeDbError } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/accounts/lookup?phone=... | ?cif=...
 * Deduplicates customers before opening a new account (1 CIF -> Many Accounts).
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const { searchParams } = new URL(request.url);
    const rawPhone = searchParams.get('phone') || '';
    const rawCif = (searchParams.get('cif') || '').trim();
    const cleanPhone = sanitizeDigits(rawPhone, 10);

    if (!cleanPhone && !rawCif) {
      return NextResponse.json(
        { success: false, message: 'Provide phone or cif query parameter' },
        { status: 400 }
      );
    }

    if (cleanPhone && !isValidMobile(cleanPhone)) {
      return NextResponse.json(
        { success: false, message: 'Mobile number must be 10 digits starting with 6-9' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    if (rawCif && !/^[A-Za-z0-9_-]{4,30}$/.test(rawCif)) {
      return NextResponse.json(
        { success: false, message: 'Invalid CIF format' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const supabase = getSupabaseAdminClient();
    let query = supabase
      .from('customers')
      .select(`
        id,
        cif_number,
        first_name,
        middle_name,
        last_name,
        full_name,
        father_or_spouse_name,
        phone,
        email,
        dob,
        gender,
        occupation,
        annual_household_income,
        address_line,
        village_taluk,
        district,
        state,
        pincode,
        pan_or_form60,
        ckyc_number,
        pep_declared,
        kyc_documents (
          doc_type,
          masked_identifier,
          status
        ),
        accounts (
          id,
          account_number,
          legacy_account_number,
          account_type,
          status,
          current_balance
        )
      `)
      .order('created_at', { ascending: false })
      .limit(1);

    if (rawCif) {
      query = query.eq('cif_number', rawCif);
    } else {
      query = query.eq('phone', cleanPhone);
    }

    const { data, error } = await query.maybeSingle();
    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'CIF lookup failed') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    if (!data) {
      return NextResponse.json({ success: true, found: false, customer: null }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: true, found: true, customer: data }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/accounts/lookup GET] Error:', err);
    return NextResponse.json({ success: false, message: 'CIF lookup failed' }, { status: 500 });
  }
}
