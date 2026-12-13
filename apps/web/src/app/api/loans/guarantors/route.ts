import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { LoanGuarantorSchema, normalizeTitleCase, sanitizeDigits } from '@nbfc/shared';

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
      return NextResponse.json({ success: false, message: 'Provide loanAccountId or mobile' }, { status: 400 });
    }

    let query = supabase.from('loan_guarantors').select('*').eq('is_active', true);
    if (loanAccountId) query = query.eq('loan_account_id', loanAccountId);
    if (mobile) query = query.eq('mobile_number', mobile);

    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }

    // Compute exposure counts for each guarantor mobile
    const mobiles = Array.from(new Set((data || []).map((g: any) => g.mobile_number).filter(Boolean)));
    const exposureMap: Record<string, number> = {};
    if (mobiles.length > 0) {
      const { data: allMatches } = await supabase
        .from('loan_guarantors')
        .select('mobile_number')
        .in('mobile_number', mobiles)
        .eq('is_active', true);
      for (const row of allMatches || []) {
        exposureMap[row.mobile_number] = (exposureMap[row.mobile_number] || 0) + 1;
      }
    }

    const guarantors = (data || []).map((g: any) => ({
      ...g,
      activeGuaranteeCount: exposureMap[g.mobile_number] || 1
    }));

    return NextResponse.json({ success: true, guarantors });
  } catch (err: any) {
    console.error('[API /api/loans/guarantors GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load guarantors' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const parsed = LoanGuarantorSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json(
        { success: false, message: `${issue?.path?.join('.') || 'Guarantor'}: ${issue?.message}` },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const p = parsed.data;

    // Verify loan account exists, is not closed, and prevent borrower self-guarantee
    const { data: loanAcc, error: loanErr } = await supabase
      .from('accounts')
      .select('id, status, customers ( id, phone )')
      .eq('id', p.loanAccountId)
      .single();

    if (loanErr || !loanAcc) {
      return NextResponse.json({ success: false, message: 'Loan account not found.' }, { status: 404 });
    }
    if (loanAcc.status === 'CLOSED') {
      return NextResponse.json({ success: false, message: 'Cannot attach guarantor to a CLOSED account.' }, { status: 400 });
    }
    const borrowerCust = Array.isArray((loanAcc as any).customers) ? (loanAcc as any).customers[0] : (loanAcc as any).customers;
    if (borrowerCust?.phone === p.mobileNumber) {
      return NextResponse.json(
        { success: false, message: 'Borrower cannot act as their own guarantor.' },
        { status: 400 }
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
        { status: 409 }
      );
    }

    // Auto-link if guarantor is already an existing CIF customer
    const { data: existingCust } = await supabase
      .from('customers')
      .select('id, cif_number')
      .eq('phone', p.mobileNumber)
      .limit(1)
      .maybeSingle();

    const { data: created, error } = await supabase
      .from('loan_guarantors')
      .insert({
        loan_account_id: p.loanAccountId,
        guarantor_customer_id: existingCust?.id || p.guarantorCustomerId || null,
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
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }

    await supabase.from('audit_logs').insert({
      category: 'LOAN_GUARANTOR',
      action: 'GUARANTOR_ATTACHED',
      entity_type: 'LOAN_ACCOUNT',
      entity_id: p.loanAccountId,
      ip_address: '127.0.0.1',
      payload_after: {
        guarantorName: created.full_name,
        mobile: p.mobileNumber,
        linkedCif: existingCust?.cif_number || null
      }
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
