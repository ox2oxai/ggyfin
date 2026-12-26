import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { LoanGuarantorSchema, normalizeTitleCase, sanitizeDigits } from '@nbfc/shared';
import { NO_CACHE_HEADERS, writeServerAuditLog, sanitizeDbError } from '../../../../lib/api-utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/loans/guarantors?loanAccountId=... | ?mobile=...
 * Returns guarantors for a loan plus active guarantor exposure count across all loans.
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const loanAccountId = searchParams.get('loanAccountId');
    const mobile = sanitizeDigits(searchParams.get('mobile') || '', 10);

    if (!loanAccountId && !mobile) {
      return NextResponse.json({ success: false, message: 'Provide loanAccountId or mobile' }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    if (loanAccountId && auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode) {
      const { data: scopeAcc } = await supabase.from('accounts').select('branch_code').eq('id', loanAccountId).maybeSingle();
      if (scopeAcc?.branch_code && scopeAcc.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch guarantor access is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }
    }

    let query = supabase.from('loan_guarantors').select('*').eq('is_active', true);
    if (loanAccountId) query = query.eq('loan_account_id', loanAccountId);
    if (mobile) query = query.eq('mobile_number', mobile);

    const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to load guarantors') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    // Compute exposure counts for each guarantor mobile
    const mobiles = Array.from(new Set((data || []).map((g: any) => g.mobile_number).filter(Boolean)));
    const exposureMap: Record<string, number> = {};
    if (mobiles.length > 0) {
      const { data: allMatches, error: matchErr } = await supabase
        .from('loan_guarantors')
        .select('mobile_number')
        .in('mobile_number', mobiles)
        .eq('is_active', true)
        .limit(500);
      if (matchErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(matchErr, 'Failed to compute guarantor exposure') }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      for (const row of allMatches || []) {
        exposureMap[row.mobile_number] = (exposureMap[row.mobile_number] || 0) + 1;
      }
    }

    const guarantors = (data || []).map((g: any) => ({
      ...g,
      activeGuaranteeCount: exposureMap[g.mobile_number] || 1
    }));

    return NextResponse.json({ success: true, guarantors }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/loans/guarantors GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load guarantors' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const parsed = LoanGuarantorSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json(
        { success: false, message: `${issue?.path?.join('.') || 'Guarantor'}: ${issue?.message}` },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const supabase = getSupabaseAdminClient();
    const p = parsed.data;

    // Verify loan account exists, is a LOAN, is not closed, and prevent borrower self-guarantee
    const { data: loanAcc, error: loanErr } = await supabase
      .from('accounts')
      .select('id, account_type, status, customer_id, customers ( id, phone )')
      .eq('id', p.loanAccountId)
      .single();

    if (loanErr || !loanAcc) {
      return NextResponse.json({ success: false, message: 'Loan account not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
    }
    if (loanAcc.account_type !== 'LOAN') {
      return NextResponse.json({ success: false, message: `Guarantors can only be attached to LOAN accounts (not ${loanAcc.account_type}).` }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    if (loanAcc.status === 'CLOSED') {
      return NextResponse.json({ success: false, message: 'Cannot attach guarantor to a CLOSED account.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const borrowerCust = Array.isArray((loanAcc as any).customers) ? (loanAcc as any).customers[0] : (loanAcc as any).customers;
    if (borrowerCust?.phone === p.mobileNumber) {
      return NextResponse.json(
        { success: false, message: 'Borrower cannot act as their own guarantor.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Prevent duplicate active guarantor on the same loan
    const { data: dupGuarantor } = await supabase
      .from('loan_guarantors')
      .select('id')
      .eq('loan_account_id', p.loanAccountId)
      .eq('mobile_number', p.mobileNumber)
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    if (dupGuarantor) {
      return NextResponse.json(
        { success: false, message: 'This guarantor mobile number is already attached to this loan.' },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    // Auto-link if guarantor is already an existing CIF customer
    const { data: existingCust } = await supabase
      .from('customers')
      .select('id, cif_number')
      .eq('phone', p.mobileNumber)
      .limit(1)
      .maybeSingle();

    let verifiedGuarantorCustId: string | null = existingCust?.id || null;
    if (!verifiedGuarantorCustId && p.guarantorCustomerId) {
      if (p.guarantorCustomerId === loanAcc.customer_id) {
        return NextResponse.json({ success: false, message: 'Borrower cannot act as their own guarantor.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: gCust } = await supabase.from('customers').select('id').eq('id', p.guarantorCustomerId).maybeSingle();
      verifiedGuarantorCustId = gCust?.id || null;
    }

    const { data: created, error } = await supabase
      .from('loan_guarantors')
      .insert({
        loan_account_id: p.loanAccountId,
        guarantor_customer_id: verifiedGuarantorCustId,
        full_name: normalizeTitleCase(p.fullName),
        mobile_number: p.mobileNumber,
        relationship: p.relationship,
        address_line: p.addressLine || null,
        dpdp_consent: true,
        is_active: true
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to attach guarantor') }, { status: error.code === '23505' ? 409 : 500, headers: NO_CACHE_HEADERS });
    }

    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'LOAN_GUARANTOR',
      action: 'GUARANTOR_ATTACHED',
      entityType: 'LOAN_ACCOUNT',
      entityId: p.loanAccountId,
      payloadAfter: {
        guarantorName: created.full_name,
        mobile: p.mobileNumber,
        linkedCif: existingCust?.cif_number || null
      },
      details: `Guarantor ${created.full_name} attached to loan ${p.loanAccountId}`
    });

    return NextResponse.json({
      success: true,
      guarantor: created,
      message: `Guarantor ${created.full_name} attached to loan.`
    });
  } catch (err: any) {
    console.error('[API /api/loans/guarantors POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to attach guarantor' }, { status: 500 });
  }
}
