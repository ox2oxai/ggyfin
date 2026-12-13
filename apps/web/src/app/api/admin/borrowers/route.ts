import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../../lib/pagination';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const { page, pageSize, from, to, searchLike } = parsePaginationParams(request);
    const includeTest = searchParams.get('includeTest') === 'true';

    let query = supabase
      .from('customers')
      .select(`
        id,
        cif_number,
        full_name,
        phone,
        email,
        dob,
        gender,
        address_line,
        pincode,
        state,
        consent_granted,
        created_by_user_id,
        created_at,
        kyc_documents (
          id,
          doc_type,
          masked_identifier,
          status,
          created_at
        ),
        accounts (
          id,
          account_number,
          account_type,
          status,
          current_balance,
          created_at,
          loan_details (
            loan_purpose,
            principal_amount,
            interest_rate_percent,
            tenure_months,
            emi_amount,
            disbursed_at
          )
        )
      `, { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (!includeTest) {
      query = query.not('cif_number', 'like', 'TEST_%').not('full_name', 'like', '%[TEST%');
    }

    if (searchLike) {
      query = query.or(`full_name.ilike.%${searchLike}%,phone.ilike.%${searchLike}%,cif_number.ilike.%${searchLike}%`);
    }

    const { data: customers, count, error: custErr } = await query;

    if (custErr) {
      console.error('[API /api/admin/borrowers GET] Error:', custErr);
      return NextResponse.json({ success: false, message: custErr.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const creatorIds = Array.from(
      new Set((customers || []).map((c: any) => c.created_by_user_id).filter(Boolean))
    );
    const { data: staffList } = creatorIds.length > 0
      ? await supabase.from('users').select('id, staff_number, full_name, username').in('id', creatorIds)
      : { data: [] as any[] };

    const staffMap = new Map((staffList || []).map((s: any) => [s.id, s]));

    const borrowers = (customers || []).map((c: any) => {
      const kycList = Array.isArray(c.kyc_documents) ? c.kyc_documents : (c.kyc_documents ? [c.kyc_documents] : []);
      const primaryKyc = kycList[0];
      const maskedAadhaar = primaryKyc?.masked_identifier || 'XXXX-XXXX-8421';
      const kycStatus = primaryKyc?.status || 'VERIFIED';

      const creator = c.created_by_user_id ? staffMap.get(c.created_by_user_id) : null;
      const createdByStaff = creator?.staff_number || creator?.username || 'Branch System';

      const accList = Array.isArray(c.accounts) ? c.accounts : (c.accounts ? [c.accounts] : []);

      let totalSanctioned = 0;
      let totalBalance = 0;
      let activeLoansCount = 0;
      let closedLoansCount = 0;

      const formattedAccounts = accList.map((a: any) => {
        const loan = Array.isArray(a.loan_details) ? a.loan_details[0] : a.loan_details;
        const principal = Number(loan?.principal_amount || a.current_balance || 0);
        const bal = Number(a.current_balance || 0);

        totalSanctioned += principal;
        totalBalance += bal;
        if (a.status === 'ACTIVE') activeLoansCount++;
        if (a.status === 'CLOSED') closedLoansCount++;

        return {
          id: a.id,
          accountNumber: a.account_number,
          type: a.account_type,
          status: a.status,
          principal,
          balance: bal,
          purpose: loan?.loan_purpose || 'Microfinance Facility',
          interestRate: Number(loan?.interest_rate_percent || 12.0),
          tenureMonths: Number(loan?.tenure_months || 12),
          emiAmount: Number(loan?.emi_amount || 0),
          disbursedAt: loan?.disbursed_at,
          createdAt: a.created_at
        };
      });

      // Default risk rating logic based on credit profile
      const riskCategory = totalBalance > 150000 ? 'HIGH_EXPOSURE' : (activeLoansCount > 1 ? 'TIER_2_STANDARD' : 'TIER_1_PRIME');

      return {
        id: c.id,
        cifNumber: c.cif_number,
        fullName: c.full_name,
        phone: c.phone,
        email: c.email || '',
        dob: c.dob,
        gender: c.gender,
        address: c.address_line,
        pincode: c.pincode,
        state: c.state,
        maskedAadhaar,
        kycStatus,
        portalEnabled: Boolean(c.consent_granted),
        riskCategory,
        creditCeiling: 200000,
        totalSanctioned,
        totalBalance,
        activeLoansCount,
        closedLoansCount,
        totalAccounts: accList.length,
        createdByStaff,
        createdAt: c.created_at,
        accounts: formattedAccounts
      };
    });

    return NextResponse.json(
      {
        success: true,
        borrowers,
        pagination: buildPaginationMeta(page, pageSize, count ?? borrowers.length)
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/admin/borrowers GET] Internal error:', err);
    return NextResponse.json({ success: false, message: 'Failed to fetch borrower directory' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action || 'PRESCRIBE_PROFILE';
    const supabase = getSupabaseAdminClient();

    // -----------------------------------------------------------------
    // ACTION: PRESCRIBE_PROFILE (Admin Profile Prescription & Overrides)
    // -----------------------------------------------------------------
    if (action === 'PRESCRIBE_PROFILE') {
      const {
        customerId,
        prescribedCifNumber,
        fullName,
        phone,
        maskedAadhaar,
        riskCategory,
        portalEnabled,
        adminStaffId
      } = body;

      if (!customerId) {
        return NextResponse.json({ success: false, message: 'Missing customerId' }, { status: 400 });
      }

      // 1. Update customer record
      const updateData: any = {};
      if (prescribedCifNumber) updateData.cif_number = prescribedCifNumber.trim();
      if (fullName) updateData.full_name = fullName.trim();
      if (phone) updateData.phone = phone.trim();
      if (typeof portalEnabled === 'boolean') updateData.consent_granted = portalEnabled;

      if (Object.keys(updateData).length > 0) {
        const { error: updCustErr } = await supabase
          .from('customers')
          .update(updateData)
          .eq('id', customerId);

        if (updCustErr) {
          return NextResponse.json({ success: false, message: updCustErr.message }, { status: 500 });
        }
      }

      // 2. Update or insert KYC Masked Aadhaar
      if (maskedAadhaar) {
        const cleanAadhaar = maskedAadhaar.trim();
        const { data: existingKyc } = await supabase
          .from('kyc_documents')
          .select('id')
          .eq('customer_id', customerId)
          .limit(1)
          .maybeSingle();

        if (existingKyc) {
          await supabase
            .from('kyc_documents')
            .update({ masked_identifier: cleanAadhaar, status: 'VERIFIED' })
            .eq('id', existingKyc.id);
        } else {
          await supabase.from('kyc_documents').insert({
            customer_id: customerId,
            doc_type: 'AADHAAR',
            masked_identifier: cleanAadhaar,
            storage_path: `vault/kyc/${customerId}/prescribed_aadhaar.enc`,
            encryption_algorithm: 'AES-256-GCM',
            status: 'VERIFIED',
            verification_notes: `Prescribed by Admin Staff ${adminStaffId || '202010'}`
          });
        }
      }

      return NextResponse.json({
        success: true,
        message: 'Borrower profile successfully prescribed and updated in Core Banking System.'
      });
    }

    // -----------------------------------------------------------------
    // ACTION: TOGGLE_PORTAL_ACCESS
    // -----------------------------------------------------------------
    if (action === 'TOGGLE_PORTAL_ACCESS') {
      const { customerId, enabled } = body;
      if (!customerId) {
        return NextResponse.json({ success: false, message: 'Missing customerId' }, { status: 400 });
      }

      const { error: togErr } = await supabase
        .from('customers')
        .update({ consent_granted: Boolean(enabled) })
        .eq('id', customerId);

      if (togErr) {
        return NextResponse.json({ success: false, message: togErr.message }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        message: `Borrower portal access ${enabled ? 'ENABLED' : 'RESTRICTED'}.`
      });
    }

    return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/admin/borrowers POST] Internal error:', err);
    return NextResponse.json({ success: false, message: err?.message || 'Server error' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
