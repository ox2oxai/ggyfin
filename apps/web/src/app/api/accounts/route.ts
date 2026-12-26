import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import {
  AccountOpeningSchema,
  AadhaarMaskRegex,
  buildLoanVirtualAccountNumber,
  buildLoanVirtualUpiUri,
  evaluatePennyDropDirectDisbursement,
  generateAmortizationSchedule,
  generateCBSAccountNumber, calculateEMI,
  generateCustomerId,
  normalizeTitleCase,
  NotificationEventType
} from '@nbfc/shared';
import { getCbsSeedConfig, getNextCbsAccountSerial, getNextCbsCifSerial } from '../../../lib/cbs-numbering';
import { dispatchBorrowerNotification } from '../../../lib/notifications';
import { writeServerAuditLog, sanitizeDbError, fetchAllRows, NO_CACHE_HEADERS } from '../../../lib/api-utils';
import { ComplianceEvaluator } from '../../../lib/compliance-evaluator';
import { postBalancedGlBatch } from '../../../lib/gl-poster';
import { getProductPermissions, checkProductPermission } from '../../../lib/product-permissions';
import { isValidKycDataUrl } from '../../../lib/kyc-capture';

export const dynamic = 'force-dynamic';

const STATUS_COUNTS_TTL_MS = 30_000;
let cachedStatusCounts: { value: { all: number; active: number; pendingApproval: number; closed: number }; expiresAt: number } | null = null;

async function getAccountStatusCounts(supabase: ReturnType<typeof getSupabaseAdminClient>) {
  if (cachedStatusCounts && Date.now() < cachedStatusCounts.expiresAt) {
    return cachedStatusCounts.value;
  }
  const [{ count: all }, { count: active }, { count: pendingApproval }, { count: closed }] = await Promise.all([
    supabase.from('accounts').select('id', { count: 'estimated', head: true }).not('account_number', 'like', 'TEST_%'),
    supabase.from('accounts').select('id', { count: 'estimated', head: true }).eq('status', 'ACTIVE').not('account_number', 'like', 'TEST_%'),
    supabase.from('accounts').select('id', { count: 'exact', head: true }).eq('status', 'PENDING_APPROVAL').not('account_number', 'like', 'TEST_%'),
    supabase.from('accounts').select('id', { count: 'estimated', head: true }).eq('status', 'CLOSED').not('account_number', 'like', 'TEST_%')
  ]);
  const value = {
    all: all ?? 0,
    active: active ?? 0,
    pendingApproval: pendingApproval ?? 0,
    closed: closed ?? 0
  };
  cachedStatusCounts = { value, expiresAt: Date.now() + STATUS_COUNTS_TTL_MS };
  return value;
}

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const { page, pageSize, from, to, searchLike } = parsePaginationParams(request);
    const statusFilter = searchParams.get('status');
    const rawCursor = (searchParams.get('cursor') || '').trim();
    const useKeyset = Boolean(rawCursor) || page === 1;

    let query = supabase
      .from('accounts')
      .select(`
        id,
        account_number,
        account_type,
        scheme_code,
        status,
        current_balance,
        maker_user_id,
        approved_by_user_id,
        approved_at,
        created_at,
        customers (
          id,
          cif_number,
          full_name,
          phone,
          address_line,
          village_taluk,
          pincode,
          state,
          created_by_user_id,
          bank_account_no,
          bank_ifsc,
          penny_drop_status,
          penny_drop_confidence,
          kyc_documents (
            doc_type,
            masked_identifier
          )
        ),
        loan_details (
          loan_purpose,
          principal_amount,
          interest_rate_percent,
          tenure_months,
          emi_amount,
          disbursed_amount,
          disbursed_at
        )
      `, useKeyset ? undefined : { count: 'estimated' })
      .not('account_number', 'like', 'TEST_%')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (rawCursor && rawCursor.includes('|')) {
      const [cursorTs, cursorId] = rawCursor.split('|');
      if (cursorTs && cursorId && !Number.isNaN(Date.parse(cursorTs)) && /^[0-9a-f-]{36}$/i.test(cursorId)) {
        query = query.or('created_at.lt.' + cursorTs + ',and(created_at.eq.' + cursorTs + ',id.lt.' + cursorId + ')');
      }
    }
    query = useKeyset ? query.limit(pageSize + 1) : query.range(from, to);

    if (statusFilter && statusFilter !== 'ALL') {
      query = query.eq('status', statusFilter);
    }
    if (searchLike) {
      const { data: matchedCustomers, error: custSearchErr } = await supabase
        .from('customers')
        .select('id')
        .or(`full_name.ilike.%${searchLike}%,cif_number.ilike.%${searchLike}%,address_line.ilike.%${searchLike}%,village_taluk.ilike.%${searchLike}%`)
        .limit(500);
      if (custSearchErr) {
        console.error('[API /api/accounts GET] Customer search error:', custSearchErr);
      }
      const matchedCustIds = (matchedCustomers || []).map((c: any) => c.id).filter(Boolean);
      if (matchedCustIds.length > 0) {
        query = query.or(`account_number.ilike.%${searchLike}%,customer_id.in.(${matchedCustIds.join(',')})`);
      } else {
        query = query.ilike('account_number', `%${searchLike}%`);
      }
    }

    const [{ data: rawData, count, error }, statusCounts] = await Promise.all([
      query,
      getAccountStatusCounts(supabase)
    ]);
    const hasMoreKeyset = useKeyset && Array.isArray(rawData) && rawData.length > pageSize;
    const data = useKeyset && Array.isArray(rawData) ? rawData.slice(0, pageSize) : rawData;
    const lastRow = Array.isArray(data) && data.length > 0 ? data[data.length - 1] : null;
    const nextCursor = hasMoreKeyset && lastRow ? (lastRow.created_at + '|' + lastRow.id) : null;

    if (error) {
      console.error('[API /api/accounts GET] Supabase query error:', error);
      return NextResponse.json({ success: false, message: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const staffIds = Array.from(
      new Set(
        (data || []).flatMap((acc: any) => {
          const cust = Array.isArray(acc.customers) ? acc.customers[0] : acc.customers;
          return [acc.maker_user_id, cust?.created_by_user_id, acc.approved_by_user_id].filter(Boolean);
        })
      )
    );
    const { data: staffList } = staffIds.length > 0
      ? await supabase.from('users').select('id, staff_number, full_name, username').in('id', staffIds)
      : { data: [] as any[] };

    const staffMap = new Map((staffList || []).map((s: any) => [s.id, s]));

    const accounts = (data || []).map((acc: any) => {
      const cust = Array.isArray(acc.customers) ? acc.customers[0] : acc.customers;
      const loan = Array.isArray(acc.loan_details) ? acc.loan_details[0] : acc.loan_details;

      const effectiveMakerUuid = acc.maker_user_id || cust?.created_by_user_id;
      const makerStaff = effectiveMakerUuid ? staffMap.get(effectiveMakerUuid) : null;
      const makerId = makerStaff?.staff_number || makerStaff?.username || '202015';
      const makerName = makerStaff?.full_name || makerStaff?.username || 'Field Officer';

      const checkerStaff = acc.approved_by_user_id ? staffMap.get(acc.approved_by_user_id) : null;
      const checkerId = checkerStaff?.staff_number || checkerStaff?.username || null;
      const checkerName = checkerStaff?.full_name || checkerStaff?.username || null;

      const kycDocs = cust?.kyc_documents;
      const primaryKyc = Array.isArray(kycDocs) ? (kycDocs.find((k: any) => k?.doc_type === 'AADHAAR') || kycDocs[0]) : kycDocs;
      const maskedAadhaar = primaryKyc?.masked_identifier || 'XXXX-XXXX-8421';

      const isLoan = acc.account_type === 'LOAN';
      return {
        id: acc.id,
        accountNumber: acc.account_number,
        accountType: acc.account_type || 'LOAN',
        schemeCode: acc.scheme_code || (isLoan ? 'LOAN_STD' : 'SAVINGS_STD'),
        customerId: cust?.cif_number || 'CIF-PENDING',
        customerUuid: cust?.id || null,
        bankAccountNo: cust?.bank_account_no || '',
        bankIfsc: cust?.bank_ifsc || '',
        pennyDropStatus: cust?.penny_drop_status || 'UNVERIFIED',
        pennyDropConfidence: Number(cust?.penny_drop_confidence || 0),
        borrowerName: cust?.full_name || 'Borrower',
        phone: cust?.phone || '',
        taluk: cust?.village_taluk || cust?.address_line || 'Karnataka SOL',
        address: cust?.address_line || '',
        maskedAadhaar,
        product: isLoan
          ? (loan?.loan_purpose || 'Micro-Enterprise Facility')
          : `${acc.account_type || 'SAVINGS'} (${acc.scheme_code || 'STANDARD'})`,
        principal: isLoan ? Number(loan?.principal_amount || 0) : Number(acc.current_balance || 0),
        balance: Number(acc.current_balance || 0),
        interestRate: isLoan ? Number(loan?.interest_rate_percent || 12.0) : 0,
        tenureMonths: isLoan ? Number(loan?.tenure_months || 12) : 0,
        emiAmount: isLoan ? Number(loan?.emi_amount || 0) : 0,
        status: acc.status,
        makerId,
        makerName,
        approvedByUserId: acc.approved_by_user_id,
        checkerId,
        checkerName,
        approvedAt: acc.approved_at,
        disbursedAt: loan?.disbursed_at,
        createdAt: acc.created_at
      };
    });

    const estimatedTotal = statusFilter && statusFilter !== 'ALL'
      ? (statusFilter === 'ACTIVE' ? statusCounts.active : statusFilter === 'PENDING_APPROVAL' ? statusCounts.pendingApproval : statusFilter === 'CLOSED' ? statusCounts.closed : statusCounts.all)
      : statusCounts.all;
    const paginationMeta = buildPaginationMeta(page, pageSize, count ?? estimatedTotal);
    if (useKeyset) {
      paginationMeta.hasMore = hasMoreKeyset;
    }

    return NextResponse.json(
      {
        success: true,
        accounts,
        nextCursor,
        statusCounts,
        pagination: paginationMeta
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/accounts GET] Internal error:', err);
    return NextResponse.json({ success: false, message: 'Failed to fetch CBS accounts' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN', 'SUPER_ADMIN_IT']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action || 'CREATE_APPLICATION';
    if (auth.session.role === 'SUPER_ADMIN_IT' && !['NORMALIZE_LEGACY_ACCOUNTS', 'CLEAR_LEGACY_MOCK_DATA'].includes(action)) {
      return NextResponse.json({ success: false, message: 'Forbidden: SUPER_ADMIN_IT can only perform CBS numbering maintenance actions.' }, { status: 403 });
    }
    if (['DECIDE_APPROVAL', 'UPDATE_STATUS', 'DELETE_APPLICATION'].includes(action) && !['AUTHORIZER', 'BRANCH_MANAGER', 'SYSTEM_ADMIN'].includes(auth.session.role)) {
      return NextResponse.json({ success: false, message: 'Forbidden: Only Authorizer, Branch Manager, or System Admin can adjudicate or mutate account lifecycle.' }, { status: 403 });
    }
    const supabase = getSupabaseAdminClient();

    // -----------------------------------------------------------------
    // ACTION: OPEN_STANDARD_ACCOUNT (5-Step Guided Account Opening)
    // -----------------------------------------------------------------
    if (action === 'OPEN_STANDARD_ACCOUNT') {
      const parsed = AccountOpeningSchema.safeParse(body.payload);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        return NextResponse.json(
          {
            success: false,
            message: `${firstIssue?.path?.join('.') || 'Input'}: ${firstIssue?.message || 'Validation failed'}`,
            issues: parsed.error.issues
          },
          { status: 400 }
        );
      }

      const data = parsed.data;
      const productPerms = await getProductPermissions(supabase);
      const permCheck = checkProductPermission(data.accountType, productPerms);
      if (!permCheck.allowed) {
        return NextResponse.json({ success: false, message: permCheck.message }, { status: 403 });
      }
      const firstName = normalizeTitleCase(data.firstName);
      const middleName = data.middleName ? normalizeTitleCase(data.middleName) : null;
      const lastName = data.lastName ? normalizeTitleCase(data.lastName) : null;
      const fullName = [firstName, middleName, lastName].filter(Boolean).join(' ');

      const maskedAadhaarClean = body.maskedAadhaar ? String(body.maskedAadhaar).trim() : '';
      if (maskedAadhaarClean && !AadhaarMaskRegex.test(maskedAadhaarClean)) {
        return NextResponse.json(
          { success: false, message: 'UIDAI Compliance: Aadhaar must be masked as XXXX-XXXX-1234 before transmission.' },
          { status: 400 }
        );
      }

      if (data.legacyAccountNumber) {
        const { data: dupLegacy } = await supabase
          .from('accounts')
          .select('id')
          .eq('legacy_account_number', data.legacyAccountNumber)
          .limit(1)
          .maybeSingle();
        if (dupLegacy) {
          return NextResponse.json(
            { success: false, message: `Legacy Account Number ${data.legacyAccountNumber} is already registered.` },
            { status: 409 }
          );
        }
      }

      // Derive Maker UUID strictly from verified server session
      const makerUuid = auth.session.userId;

      // Check existing CIF by mobile number (1 CIF -> Many Accounts)
      let customerId: string = '';
      let cifNumber: string = '';
      let createdNewCustomer = false;
      const { data: existingCust } = await supabase
        .from('customers')
        .select('id, cif_number')
        .eq('phone', data.mobileNumber)
        .limit(1)
        .maybeSingle();

      if (existingCust) {
        customerId = existingCust.id;
        cifNumber = existingCust.cif_number;
      } else {
        const cbsSeed = await getCbsSeedConfig(supabase);
        const baseCifSeq = await getNextCbsCifSerial(supabase, cbsSeed.seedCifSerial);
        let custErr: any = null;
        for (let attempt = 0; attempt < 10; attempt++) {
          cifNumber = generateCustomerId(cbsSeed.bankCode, baseCifSeq + attempt);
          const { data: newCust, error } = await supabase
            .from('customers')
            .insert({
              cif_number: cifNumber,
              first_name: firstName,
              middle_name: middleName,
              last_name: lastName,
              full_name: fullName,
              father_or_spouse_name: normalizeTitleCase(data.fatherOrSpouseName),
              phone: data.mobileNumber,
              alternate_phone: data.alternatePhone || null,
              email: data.email || null,
              dob: data.dob,
              gender: data.gender,
              occupation: data.occupation,
              annual_household_income: data.annualHouseholdIncome,
              address_line: data.addressLine,
              village_taluk: data.villageTaluk,
              district: data.district,
              state: data.state,
              pincode: data.pincode,
              pan_or_form60: data.panOrForm60,
              ckyc_number: data.ckycNumber || null,
              pep_declared: data.pepDeclared,
              kyc_completion_status: 'COMPLETE',
              consent_granted: true,
              consent_granted_at: new Date().toISOString(),
              created_by_user_id: makerUuid
            })
            .select('id')
            .single();

          if (!error && newCust) {
            customerId = newCust.id;
            createdNewCustomer = true;
            custErr = null;
            break;
          }
          custErr = error;
          if (error?.code !== '23505') break;
        }

        if (custErr || !customerId) {
          return NextResponse.json(
            { success: false, message: custErr?.message || 'Failed to create customer CIF' },
            { status: 500 }
          );
        }
      }

      // Persist masked Aadhaar in KYC Vault if provided
      if (maskedAadhaarClean) {
        const { error: kycErr } = await supabase.from('kyc_documents').insert({
          customer_id: customerId,
          doc_type: 'AADHAAR',
          masked_identifier: maskedAadhaarClean,
          storage_path: `vault/kyc/${customerId}/aadhaar_masked.enc`,
          encryption_algorithm: 'AES-256-GCM',
          status: 'PENDING',
          verification_notes: 'Captured in 5-step Standard Account Opening Wizard'
        });
        if (kycErr) {
          if (createdNewCustomer) await supabase.from('customers').delete().eq('id', customerId);
          return NextResponse.json({ success: false, message: `KYC Vault insert failed: ${kycErr.message}` }, { status: 500 });
        }
      }

      const accSeedCfg = await getCbsSeedConfig(supabase);
      const baseAccSeq = await getNextCbsAccountSerial(supabase, accSeedCfg.seedAccountSerial);
      let newAcc: any = null;
      let accountNumber = '';
      let accErr: any = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        accountNumber = generateCBSAccountNumber(accSeedCfg.bankCode, data.branchCode, data.schemeCode || '501', baseAccSeq + attempt, false);
        const { data: insertedAcc, error } = await supabase
          .from('accounts')
          .insert({
            account_number: accountNumber,
            legacy_account_number: data.legacyAccountNumber || null,
            customer_id: customerId,
            branch_code: data.branchCode,
            scheme_code: data.schemeCode,
            account_type: data.accountType,
            mode_of_operation: data.modeOfOperation,
            opening_date: data.openingDate,
            status: 'PENDING_APPROVAL',
            current_balance: 0.0,
            maker_user_id: makerUuid
          })
          .select()
          .single();

        if (!error && insertedAcc) {
          newAcc = insertedAcc;
          accErr = null;
          break;
        }
        accErr = error;
        if (error?.code !== '23505') break;
      }

      if (accErr || !newAcc) {
        if (createdNewCustomer) await supabase.from('customers').delete().eq('id', customerId);
        return NextResponse.json(
          { success: false, message: accErr?.message || 'Failed to create CBS account' },
          { status: 500 }
        );
      }

      // Insert Mandatory Nominee / Opt-Out Record (with rollback on failure)
      const { error: nomErr } = await supabase.from('account_nominees').insert({
        account_id: newAcc.id,
        nominee_opt_out: data.nominee.nomineeOptOut,
        nominee_name: data.nominee.nomineeOptOut ? null : normalizeTitleCase(data.nominee.nomineeName || ''),
        relationship: data.nominee.nomineeOptOut ? null : data.nominee.relationship || null,
        nominee_dob: data.nominee.nomineeOptOut ? null : data.nominee.nomineeDob || null,
        guardian_name: data.nominee.nomineeOptOut ? null : (data.nominee.guardianName ? normalizeTitleCase(data.nominee.guardianName) : null),
        guardian_relationship: data.nominee.nomineeOptOut ? null : data.nominee.guardianRelationship || null
      });
      if (nomErr) {
        await supabase.from('accounts').delete().eq('id', newAcc.id);
        if (createdNewCustomer) await supabase.from('customers').delete().eq('id', customerId);
        return NextResponse.json({ success: false, message: `Nominee registration failed: ${nomErr.message}` }, { status: 500 });
      }

      if (data.accountType === 'LOAN' && data.loanPrincipal && data.tenureMonths) {
        const roi = Number(data.interestRatePercent ?? 14);
        const emi = calculateEMI(data.loanPrincipal, roi, data.tenureMonths);
        const { error: loanErr } = await supabase.from('loan_details').insert({
          account_id: newAcc.id,
          loan_purpose: data.loanPurpose || 'Micro-Enterprise Facility',
          principal_amount: data.loanPrincipal,
          interest_rate_percent: roi,
          tenure_months: data.tenureMonths,
          emi_amount: emi,
          disbursed_amount: 0
        });
        if (loanErr) {
          await supabase.from('account_nominees').delete().eq('account_id', newAcc.id);
          await supabase.from('accounts').delete().eq('id', newAcc.id);
          if (createdNewCustomer) await supabase.from('customers').delete().eq('id', customerId);
          return NextResponse.json({ success: false, message: `Loan details failed: ${loanErr.message}` }, { status: 500 });
        }
      }

      cachedStatusCounts = null;

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'STANDARD_ACCOUNT_SUBMITTED',
        entityType: 'ACCOUNT',
        entityId: accountNumber,
        payloadAfter: {
          cifNumber,
          accountNumber,
          legacyAccountNumber: data.legacyAccountNumber || null,
          accountType: data.accountType,
          branchCode: data.branchCode
        },
        details: `Account ${accountNumber} (CIF: ${cifNumber}) submitted for Checker approval.`
      });

      return NextResponse.json({
        success: true,
        message: `Account ${accountNumber} (CIF: ${cifNumber}) submitted for Checker approval.`,
        account: { ...newAcc, cifNumber, fullName }
      }, { headers: NO_CACHE_HEADERS });
    }

    // -----------------------------------------------------------------
    // ACTION: CREATE_APPLICATION (Field Officer Maker Initiation)
    // -----------------------------------------------------------------
    if (action === 'CREATE_APPLICATION') {
      const {
        borrowerName,
        phone,
        dob,
        gender,
        taluk,
        address,
        pincode,
        state,
        product,
        principal,
        interestRate,
        tenureMonths,
        branchCode,
        makerId,
        selfieDataUrl,
        idProofDataUrl,
        idProofFileName
      } = body;

      if (!borrowerName || !phone || !principal) {
        return NextResponse.json({ success: false, message: 'Missing required applicant details' }, { status: 400 });
      }

      const cleanNameInput = String(borrowerName).trim();
      if (!/^[a-zA-Z\s.'-]{2,70}$/.test(cleanNameInput)) {
        return NextResponse.json({ success: false, message: 'Borrower legal name must be 2-70 valid characters.' }, { status: 400 });
      }
      const cleanPhoneInput = String(phone).trim();
      if (!/^[6-9]\d{9}$/.test(cleanPhoneInput)) {
        return NextResponse.json(
          { success: false, message: 'Mobile number must be a valid 10-digit Indian number starting with 6-9.' },
          { status: 400 }
        );
      }

      if (pincode && !/^\d{6}$/.test(String(pincode).trim())) {
        return NextResponse.json({ success: false, message: 'PIN code must be exactly 6 digits.' }, { status: 400 });
      }

      if (selfieDataUrl && !isValidKycDataUrl(selfieDataUrl, false)) {
        return NextResponse.json(
          { success: false, message: 'Invalid or oversized customer selfie capture.' },
          { status: 400 }
        );
      }

      if (idProofDataUrl && !isValidKycDataUrl(idProofDataUrl, true)) {
        return NextResponse.json(
          { success: false, message: 'Invalid or oversized masked ID proof attachment.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      // Validate Aadhaar mask and loan terms BEFORE creating Customer / KYC rows
      const rawMaskedAadhaar = body.maskedAadhaar || body.aadhaarMasked || (body.aadhaarLast4 ? `XXXX-XXXX-${body.aadhaarLast4}` : 'XXXX-XXXX-8421');
      const cleanMaskedAadhaar = String(rawMaskedAadhaar).trim();
      if (!AadhaarMaskRegex.test(cleanMaskedAadhaar)) {
        return NextResponse.json(
          { success: false, message: 'UIDAI Compliance: Aadhaar must be masked as XXXX-XXXX-1234.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const safePrincipal = Number(principal);
      if (!Number.isFinite(safePrincipal) || safePrincipal < 10000 || safePrincipal > 200000) {
        return NextResponse.json(
          { success: false, message: 'Principal sanction must be between ₹10,000 and ₹2,00,000.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const hasExplicitInterest = interestRate !== '' && interestRate !== null && interestRate !== undefined;
      const parsedInterest = Number(interestRate);
      const safeInterest = hasExplicitInterest && Number.isFinite(parsedInterest) && parsedInterest >= 0 ? parsedInterest : 12.0;
      const parsedTenure = Number(tenureMonths);
      const safeTenure = Number.isFinite(parsedTenure) && parsedTenure > 0 ? Math.floor(parsedTenure) : 12;

      // Resolve Maker User UUID from staff number, username, or id
      let creatorUuid: string | null = null;
      if (makerId) {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(makerId);
        if (isUuid) {
          creatorUuid = makerId;
        } else {
          const cleanMaker = String(makerId).trim().replace(/[^a-zA-Z0-9_-]/g, '');
          if (cleanMaker) {
            const { data: u } = await supabase
              .from('users')
              .select('id')
              .or(`staff_number.eq.${cleanMaker},username.ilike.${cleanMaker}`)
              .limit(1)
              .maybeSingle();
            if (u) creatorUuid = u.id;
          }
        }
      }

      // Check if applicant already has a registered Customer CIF profile (1 CIF -> multiple accounts)
      const cleanPhone = String(phone).trim();
      let targetCust: any = null;
      let isNewCustomer = false;

      const { data: existingCust } = await supabase
        .from('customers')
        .select('id, cif_number, full_name, phone')
        .eq('phone', cleanPhone)
        .limit(1)
        .maybeSingle();

      if (existingCust) {
        targetCust = existingCust;
      } else {
        isNewCustomer = true;
        const cifSeedCfg = await getCbsSeedConfig(supabase);
        const baseCifSeq = await getNextCbsCifSerial(supabase, cifSeedCfg.seedCifSerial);

        const cleanTaluk = String(taluk || '').replace(/[<>]/g, '').trim().slice(0, 100);
        const cleanGender = ['MALE', 'FEMALE', 'OTHER'].includes(String(gender || '').toUpperCase())
          ? String(gender).toUpperCase()
          : 'FEMALE';
        const cleanDob = dob && /^\d{4}-\d{2}-\d{2}$/.test(String(dob)) ? String(dob) : '1988-06-15';
        const cleanPincode = pincode && /^\d{6}$/.test(String(pincode).trim()) ? String(pincode).trim() : '571428';
        const cleanState = String(state || 'Karnataka').replace(/[<>]/g, '').trim().slice(0, 60) || 'Karnataka';

        let custErr: any = null;
        for (let attempt = 0; attempt < 5; attempt++) {
          const cifNumber = generateCustomerId(cifSeedCfg.bankCode, baseCifSeq + attempt);
          const { data: newCust, error } = await supabase.from('customers').insert({
            cif_number: cifNumber,
            full_name: borrowerName.trim(),
            phone: cleanPhone,
            dob: cleanDob,
            gender: cleanGender,
            address_line: address || (cleanTaluk ? `${cleanTaluk}, ${cleanState}` : `${cleanState} Rural Operational Zone`),
            village_taluk: cleanTaluk || null,
            pincode: cleanPincode,
            state: cleanState,
            consent_granted: true,
            created_by_user_id: creatorUuid
          }).select().single();

          if (!error && newCust) {
            targetCust = newCust;
            custErr = null;
            break;
          }
          custErr = error;
          if (error?.code !== '23505') break;
        }

        if (custErr || !targetCust) {
          return NextResponse.json({ success: false, message: custErr?.message || 'Customer creation failed' }, { status: 500, headers: NO_CACHE_HEADERS });
        }
      }

      // Persist / Update KYC National ID (Masked Aadhaar / NIC)
      const safeProofName = String(idProofFileName || 'masked_id_proof').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);

      // Check if Aadhaar KYC document already exists for this customer
      const { data: existingKyc, error: existingKycErr } = await supabase
        .from('kyc_documents')
        .select('id')
        .eq('customer_id', targetCust.id)
        .eq('doc_type', 'AADHAAR')
        .limit(1)
        .maybeSingle();

      if (existingKycErr) {
        if (isNewCustomer) {
          await supabase.from('customers').delete().eq('id', targetCust.id);
        }
        return NextResponse.json(
          { success: false, message: `KYC lookup failed: ${existingKycErr.message}` },
          { status: 500 }
        );
      }

      const aadhaarPayload = {
        customer_id: targetCust.id,
        doc_type: 'AADHAAR',
        masked_identifier: cleanMaskedAadhaar,
        storage_path: idProofDataUrl
          ? `vault/kyc/${targetCust.id}/id_proof_${safeProofName}.enc`
          : `vault/kyc/${targetCust.id}/aadhaar_masked.enc`,
        encryption_algorithm: 'AES-256-GCM',
        status: 'VERIFIED',
        verification_notes: idProofDataUrl
          ? `Masked ID proof captured in field (${safeProofName}, ${Math.round((idProofDataUrl.length * 3) / 4 / 1024)} KB)`
          : 'Verified during digital application creation'
      };

      if (!existingKyc) {
        const { error: aadhaarInsertErr } = await supabase.from('kyc_documents').insert(aadhaarPayload);
        if (aadhaarInsertErr) {
          if (isNewCustomer) {
            await supabase.from('customers').delete().eq('id', targetCust.id);
          }
          return NextResponse.json(
            { success: false, message: `Failed to store Aadhaar KYC record: ${aadhaarInsertErr.message}` },
            { status: 500 }
          );
        }
      } else if (idProofDataUrl) {
        const { error: aadhaarUpdateErr } = await supabase
          .from('kyc_documents')
          .update(aadhaarPayload)
          .eq('id', existingKyc.id);
        if (aadhaarUpdateErr) {
          return NextResponse.json(
            { success: false, message: `Failed to update masked ID proof record: ${aadhaarUpdateErr.message}` },
            { status: 500 }
          );
        }
      }

      if (selfieDataUrl) {
        const { data: existingSelfie, error: selfieLookupErr } = await supabase
          .from('kyc_documents')
          .select('id')
          .eq('customer_id', targetCust.id)
          .eq('doc_type', 'CUSTOMER_PHOTO')
          .limit(1)
          .maybeSingle();

        if (selfieLookupErr) {
          if (isNewCustomer) {
            await supabase.from('kyc_documents').delete().eq('customer_id', targetCust.id);
            await supabase.from('customers').delete().eq('id', targetCust.id);
          }
          return NextResponse.json(
            { success: false, message: `Selfie KYC lookup failed: ${selfieLookupErr.message}` },
            { status: 500 }
          );
        }

        const selfiePayload = {
          customer_id: targetCust.id,
          doc_type: 'CUSTOMER_PHOTO',
          masked_identifier: `SELFIE-${targetCust.cif_number || cleanPhone.slice(-4)}`,
          storage_path: `vault/kyc/${targetCust.id}/live_selfie_${Date.now()}.enc`,
          encryption_algorithm: 'AES-256-GCM',
          status: 'VERIFIED',
          verification_notes: `Live customer selfie captured in field (${Math.round((selfieDataUrl.length * 3) / 4 / 1024)} KB)`
        };

        const { error: selfiePersistErr } = existingSelfie
          ? await supabase.from('kyc_documents').update(selfiePayload).eq('id', existingSelfie.id)
          : await supabase.from('kyc_documents').insert(selfiePayload);

        if (selfiePersistErr) {
          if (isNewCustomer) {
            await supabase.from('kyc_documents').delete().eq('customer_id', targetCust.id);
            await supabase.from('customers').delete().eq('id', targetCust.id);
          }
          return NextResponse.json(
            { success: false, message: `Failed to store customer selfie KYC record: ${selfiePersistErr.message}` },
            { status: 500 }
          );
        }
      }

      // Generate pure 16-digit CBS Core Banking Account Number from configured seed
      const sol = branchCode || auth.session.branchCode || '2020';
      const cbsSeed = await getCbsSeedConfig(supabase);
      const nextAccSerial = await getNextCbsAccountSerial(supabase, cbsSeed.seedAccountSerial);

      let cbsAccountNo = '';
      let newAcc: any = null;
      let accErr: any = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        cbsAccountNo = generateCBSAccountNumber(cbsSeed.bankCode, sol, '701', nextAccSerial + attempt, false);
        const { data: insAcc, error: insErr } = await supabase.from('accounts').insert({
          account_number: cbsAccountNo,
          customer_id: targetCust.id,
          branch_code: sol,
          account_type: 'LOAN',
          status: 'PENDING_APPROVAL',
          current_balance: String(safePrincipal),
          currency: 'INR',
          maker_user_id: auth.session.userId
        }).select().single();
        if (!insErr && insAcc) { newAcc = insAcc; accErr = null; break; }
        accErr = insErr;
        if (insErr?.code !== '23505') break;
      }

      if (accErr || !newAcc) {
        if (isNewCustomer) {
          await supabase.from('kyc_documents').delete().eq('customer_id', targetCust.id);
          await supabase.from('customers').delete().eq('id', targetCust.id);
        }
        return NextResponse.json({ success: false, message: accErr?.message || 'CBS account creation failed' }, { status: 500 });
      }

      const emi = calculateEMI(safePrincipal, safeInterest, safeTenure);
      const { error: loanErr } = await supabase.from('loan_details').insert({
        account_id: newAcc.id,
        loan_purpose: product || 'Kirana & Retail Working Capital',
        principal_amount: String(safePrincipal),
        interest_rate_percent: String(safeInterest),
        tenure_months: safeTenure,
        emi_amount: String(emi),
        disbursed_amount: '0.00'
      });

      if (loanErr) {
        await supabase.from('accounts').delete().eq('id', newAcc.id);
        if (isNewCustomer) {
          await supabase.from('kyc_documents').delete().eq('customer_id', targetCust.id);
          await supabase.from('customers').delete().eq('id', targetCust.id);
        }
        return NextResponse.json({ success: false, message: loanErr?.message || 'Loan details creation failed' }, { status: 500 });
      }

      cachedStatusCounts = null;
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'LOAN_APPLICATION_SUBMITTED',
        entityType: 'ACCOUNT',
        entityId: newAcc.account_number,
        payloadAfter: {
          accountNumber: newAcc.account_number,
          cifNumber: targetCust.cif_number,
          principal,
          interestRate,
          tenureMonths
        },
        details: `Loan application ${newAcc.account_number} submitted for Checker approval (₹${principal})`
      });

      return NextResponse.json({
        success: true,
        message: 'Loan application submitted for Checker approval',
        account: {
          id: newAcc.id,
          accountNumber: newAcc.account_number,
          customerId: targetCust.cif_number,
          borrowerName: targetCust.full_name || borrowerName,
          status: 'PENDING_APPROVAL'
        }
      });
    }

    // -----------------------------------------------------------------
    // ACTION: DECIDE_APPROVAL (RBI Four-Eyes Checker Sanction)
    // -----------------------------------------------------------------
    if (action === 'DECIDE_APPROVAL') {
      const { accountId, decision, checkerId, remarks } = body;
      if (!accountId || !['APPROVED', 'REJECTED'].includes(String(decision))) {
        return NextResponse.json({ success: false, message: 'Missing accountId or valid decision (APPROVED / REJECTED)' }, { status: 400 });
      }

      // Fetch target account and applicant creator
      const { data: targetAcc, error: fetchErr } = await supabase
        .from('accounts')
        .select(`
          id,
          status,
          account_number,
          account_type,
          branch_code,
          scheme_code,
          current_balance,
          maker_user_id,
          customers (
            id,
            created_by_user_id,
            bank_account_no,
            bank_ifsc,
            penny_drop_status,
            penny_drop_confidence
          )
        `)
        .eq('id', accountId)
        .maybeSingle();

      if (fetchErr || !targetAcc) {
        return NextResponse.json({ success: false, message: 'Target loan account not found' }, { status: 404 });
      }

      if (targetAcc.status !== 'PENDING_APPROVAL') {
        return NextResponse.json({
          success: false,
          message: `Application is already in ${targetAcc.status} status and cannot be re-adjudicated.`
        }, { status: 409 });
      }

      // Always derive Checker identity from verified server session (never client body)
      const checkerUuid: string | null = auth.session.userId;
      const checkerStaffNumber: string = auth.session.staffNumber || auth.session.username || 'CHECKER';

      // RBI Four-Eyes Principle Enforcement: Maker cannot act as Checker
      const custObj = Array.isArray(targetAcc.customers) ? targetAcc.customers[0] : targetAcc.customers;
      const effectiveMakerId = targetAcc.maker_user_id || custObj?.created_by_user_id;
      if (effectiveMakerId && checkerUuid && effectiveMakerId === checkerUuid) {
        return NextResponse.json({
          success: false,
          message: 'Maker-Checker Governance (Four-Eyes Principle): You cannot approve or reject an application submitted by yourself.'
        }, { status: 403 });
      }

      const isLoanAccount = targetAcc.account_type === 'LOAN';
      let validatedLoan: { principal_amount: any; emi_amount: any; tenure_months: any; interest_rate_percent?: any; loan_purpose?: any; disbursed_amount?: any; disbursed_at?: any } | null = null;
      if (decision === 'APPROVED' && isLoanAccount) {
        const { data: loan } = await supabase
          .from('loan_details')
          .select('principal_amount, emi_amount, tenure_months, interest_rate_percent, loan_purpose, disbursed_amount, disbursed_at')
          .eq('account_id', accountId)
          .maybeSingle();

        const principalNum = Number(loan?.principal_amount || 0);
        const tenureNum = Number(loan?.tenure_months || 0);
        if (!loan || !Number.isFinite(principalNum) || principalNum <= 0 || tenureNum < 1) {
          return NextResponse.json({
            success: false,
            message: 'Loan Sanction Blocked: Loan principal and tenure must be positive before sanction.'
          }, { status: 422 });
        }

        const isSecuredLoan = String(targetAcc.scheme_code || '').toUpperCase().includes('GOLD') || String(loan.loan_purpose || '').toUpperCase().includes('GOLD');
        const rateEval = await ComplianceEvaluator.evaluate(supabase, 'KA_INTEREST_CAP', {
          entityType: 'ACCOUNT',
          entityId: targetAcc.account_number,
          roiPercent: Number(loan.interest_rate_percent || 14),
          isSecured: isSecuredLoan
        });
        if (rateEval.blocked) {
          return NextResponse.json({ success: false, message: rateEval.message }, { status: 422 });
        }

        const microEval = await ComplianceEvaluator.evaluate(supabase, 'KA_2025_MICROLOAN_GUARD', {
          entityType: 'ACCOUNT',
          entityId: targetAcc.account_number,
          isSecured: isSecuredLoan,
          hasCollateral: isSecuredLoan,
          productCategory: loan.loan_purpose || 'MICRO_BUSINESS'
        });
        if (microEval.blocked) {
          return NextResponse.json({ success: false, message: microEval.message }, { status: 422 });
        }

        if (isSecuredLoan) {
          await ComplianceEvaluator.evaluate(supabase, 'RBI_GOLD_TIERED_LTV', {
            entityType: 'ACCOUNT',
            entityId: targetAcc.account_number,
            principalAmount: principalNum,
            totalMaturityInterest: Math.max(0, Number(loan.emi_amount || 0) * tenureNum - principalNum),
            netWeightGrams: Math.max(1, Math.round(principalNum / 4500)),
            itemCategory: 'ORNAMENT',
            tenureMonths: tenureNum
          });
        }

        // Direct Bank-to-Bank & Penny-Drop Verification Gate (RBI Digital Lending 2025)
        const pennyEval = evaluatePennyDropDirectDisbursement({
          disbursementChannel: body.disbursementChannel || 'DIRECT_COMPANY_BANK',
          bankAccountNo: custObj?.bank_account_no,
          bankIfsc: custObj?.bank_ifsc,
          pennyDropStatus: custObj?.penny_drop_status,
          pennyDropConfidence: custObj?.penny_drop_confidence != null ? Number(custObj.penny_drop_confidence) : 0
        });
        if (!pennyEval.passed) {
          return NextResponse.json({ success: false, message: pennyEval.reason }, { status: 422 });
        }
        validatedLoan = loan;
      }

      const nextStatus = decision === 'APPROVED' ? 'ACTIVE' : 'CLOSED';
      const nowIso = new Date().toISOString();

      // State Guard: Only mutate if still PENDING_APPROVAL
      const { data: updated, error: updErr } = await supabase
        .from('accounts')
        .update({
          status: nextStatus,
          approved_by_user_id: checkerUuid || null,
          approved_at: nowIso
        })
        .eq('id', accountId)
        .eq('status', 'PENDING_APPROVAL')
        .select()
        .maybeSingle();

      if (updErr || !updated) {
        return NextResponse.json({
          success: false,
          message: updErr?.message || 'Application was concurrently updated or is no longer pending.'
        }, { status: 409 });
      }

      if (decision === 'APPROVED' && isLoanAccount && validatedLoan) {
        const sanctionAmt = validatedLoan.principal_amount;
        const prevDisbAmt = validatedLoan.disbursed_amount ?? 0;
        const prevDisbAt = validatedLoan.disbursed_at ?? null;
        const prevBalance = updated.current_balance ?? '0';

        const { error: balUpdErr } = await supabase
          .from('accounts')
          .update({ current_balance: String(sanctionAmt) })
          .eq('id', accountId);
        if (balUpdErr) {
          await supabase.from('accounts').update({ status: 'PENDING_APPROVAL', approved_by_user_id: null, approved_at: null }).eq('id', accountId);
          return NextResponse.json({ success: false, message: sanitizeDbError(balUpdErr, 'Failed to set loan principal balance; sanction rolled back.') }, { status: 500, headers: NO_CACHE_HEADERS });
        }

        const { error: ldUpdErr } = await supabase
          .from('loan_details')
          .update({
            disbursed_amount: sanctionAmt,
            disbursed_at: nowIso
          })
          .eq('account_id', accountId);
        if (ldUpdErr) {
          await supabase.from('accounts').update({ status: 'PENDING_APPROVAL', current_balance: prevBalance, approved_by_user_id: null, approved_at: null }).eq('id', accountId);
          return NextResponse.json({ success: false, message: sanitizeDbError(ldUpdErr, 'Failed to update loan disbursement details; sanction rolled back.') }, { status: 500, headers: NO_CACHE_HEADERS });
        }

        // Idempotent disbursement check: prevent duplicate DEBIT entry if retried
        const { data: existingDisb } = await supabase
          .from('transactions')
          .select('id')
          .eq('account_id', accountId)
          .eq('txn_type', 'DEBIT')
          .limit(1)
          .maybeSingle();

        let insertedDisbId: string | null = null;
        if (!existingDisb) {
          const disburseRef = `DISB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          const { data: insertedDisb, error: disbErr } = await supabase.from('transactions').insert({
            account_id: accountId,
            txn_ref_number: disburseRef,
            txn_type: 'DEBIT',
            mode: 'BANK_TRANSFER',
            amount: String(sanctionAmt),
            balance_after: String(sanctionAmt),
            notes: `Loan sanctioned and disbursed by Authorizer (${checkerStaffNumber}). Ref: ${disburseRef}`
          }).select('id').single();
          if (disbErr) {
            await supabase.from('loan_details').update({ disbursed_amount: prevDisbAmt, disbursed_at: prevDisbAt }).eq('account_id', accountId);
            await supabase.from('accounts').update({ status: 'PENDING_APPROVAL', current_balance: prevBalance, approved_by_user_id: null, approved_at: null }).eq('id', accountId);
            return NextResponse.json({ success: false, message: sanitizeDbError(disbErr, 'Disbursement ledger entry failed; sanction rolled back.') }, { status: 500, headers: NO_CACHE_HEADERS });
          }
          insertedDisbId = insertedDisb?.id || null;
          const glRes = await postBalancedGlBatch(supabase, {
            sourceModule: 'LOAN_DISBURSEMENT',
            sourceEntityId: targetAcc.account_number,
            narration: `Loan sanctioned & disbursed (${disburseRef})`,
            postedByUserId: checkerUuid,
            legs: [
              { glCode: '1101', entryType: 'DEBIT', amount: Number(sanctionAmt), narration: `Principal disbursed ${targetAcc.account_number}` },
              { glCode: '1002', entryType: 'CREDIT', amount: Number(sanctionAmt), narration: `Bank disbursement ${disburseRef}` }
            ]
          });
          if (!glRes.ok) {
            if (insertedDisbId) await supabase.from('transactions').delete().eq('id', insertedDisbId);
            await supabase.from('loan_details').update({ disbursed_amount: prevDisbAmt, disbursed_at: prevDisbAt }).eq('account_id', accountId);
            await supabase.from('accounts').update({ status: 'PENDING_APPROVAL', current_balance: prevBalance, approved_by_user_id: null, approved_at: null }).eq('id', accountId);
            return NextResponse.json({ success: false, message: `GL batch posting failed (${glRes.error}); sanction rolled back.` }, { status: 500, headers: NO_CACHE_HEADERS });
          }
        }

        // Generate Reducing Balance Repayment Schedule in loan_repayment_schedule
        const schedEntries = generateAmortizationSchedule(
          Number(sanctionAmt),
          Number(validatedLoan.interest_rate_percent || 14),
          Number(validatedLoan.tenure_months || 12),
          new Date(nowIso)
        );
        if (schedEntries.length > 0) {
          const schedRows = schedEntries.map((s) => ({
            loan_account_id: accountId,
            installment_number: s.installmentNumber,
            due_date: s.dueDate,
            opening_principal: s.openingBalance,
            emi_amount: s.emiAmount,
            principal_component: s.principalComponent,
            interest_component: s.interestComponent,
            closing_principal: s.closingBalance,
            status: 'PENDING'
          }));
          const { error: schedErr } = await supabase
            .from('loan_repayment_schedule')
            .upsert(schedRows, { onConflict: 'loan_account_id,installment_number' });
          if (schedErr) {
            if (insertedDisbId) await supabase.from('transactions').delete().eq('id', insertedDisbId);
            await supabase.from('loan_details').update({ disbursed_amount: prevDisbAmt, disbursed_at: prevDisbAt }).eq('account_id', accountId);
            await supabase.from('accounts').update({ status: 'PENDING_APPROVAL', current_balance: prevBalance, approved_by_user_id: null, approved_at: null }).eq('id', accountId);
            return NextResponse.json({ success: false, message: sanitizeDbError(schedErr, 'Repayment schedule generation failed; sanction rolled back.') }, { status: 500, headers: NO_CACHE_HEADERS });
          }
        }
        cachedStatusCounts = null;

        // Provision per-loan dedicated Virtual Account (VA) & dynamic UPI Intent
        const branchCode = targetAcc.branch_code || '2020';
        const vaNo = buildLoanVirtualAccountNumber(branchCode, targetAcc.account_number);
        const vaVpa = process.env.GGY_COLLECTION_VPA || 'ggyfinance@icici';
        const vaIfsc = process.env.GGY_VA_IFSC || 'ICIC0000104';
        const upiIntentUri = buildLoanVirtualUpiUri({
          vpa: vaVpa,
          payeeName: 'GGY Finance Pvt Ltd',
          amount: Number(validatedLoan.emi_amount || sanctionAmt),
          virtualAccountNo: vaNo,
          accountNumber: targetAcc.account_number
        });
        const { error: vaErr } = await supabase.from('loan_virtual_accounts').upsert(
          {
            account_id: accountId,
            branch_code: branchCode,
            virtual_account_no: vaNo,
            ifsc_code: vaIfsc,
            upi_vpa: vaVpa,
            upi_intent_uri: upiIntentUri,
            status: 'ACTIVE'
          },
          { onConflict: 'account_id' }
        );
        if (vaErr) {
          console.warn('[Accounts API] Virtual account provisioning failed:', vaErr.message);
        }

        // Trigger Statutory TRAI DLT & WhatsApp Alert
        try {
          const targetCustId = custObj?.id;
          if (targetCustId) {
            const { data: cData } = await supabase
              .from('customers')
              .select('id, cif_number, phone, full_name')
              .eq('id', targetCustId)
              .maybeSingle();

            if (cData?.phone) {
              const pAmtNum = Number(sanctionAmt);
              const emiNum = Number(validatedLoan.emi_amount || Math.round(pAmtNum / 12));
              dispatchBorrowerNotification({
                recipientPhone: cData.phone,
                eventType: NotificationEventType.LOAN_APPROVED,
                customerId: cData.cif_number,
                accountNumber: targetAcc.account_number,
                variables: {
                  var1: targetAcc.account_number,
                  var2: pAmtNum,
                  var3: emiNum,
                  var4: '5'
                }
              }).catch(() => {});
            }
          }
        } catch (notifErr) {
          console.warn('[Accounts API] Failed to dispatch sanction notification:', notifErr);
        }
      }

      const auditAction = isLoanAccount
        ? (decision === 'APPROVED' ? 'LOAN_APPROVED' : 'LOAN_REJECTED')
        : (decision === 'APPROVED' ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_REJECTED');

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: auditAction,
        entityType: 'ACCOUNT',
        entityId: targetAcc.account_number,
        payloadBefore: { status: 'PENDING_APPROVAL' },
        payloadAfter: { status: nextStatus, accountType: targetAcc.account_type, remarks: remarks || null },
        details: `${isLoanAccount ? 'Loan' : `${targetAcc.account_type || 'Account'} (${targetAcc.scheme_code || 'STD'})`} ${targetAcc.account_number} ${decision.toLowerCase()} by ${checkerStaffNumber}`
      });
      return NextResponse.json({
        success: true,
        message: `Application ${decision.toLowerCase()} successfully`,
        account: updated
      });
    }

    // -----------------------------------------------------------------
    // ACTION: VERIFY_PENNY_DROP (RBI Digital Lending 2025 Bank Gate)
    // -----------------------------------------------------------------
    if (action === 'VERIFY_PENNY_DROP') {
      const { customerId, bankAccountNo, bankIfsc, pennyDropConfidence, pennyDropStatus } = body;
      const cleanAcc = String(bankAccountNo || '').trim();
      const cleanIfsc = String(bankIfsc || '').trim().toUpperCase();
      const conf = Number(pennyDropConfidence ?? 0);
      const status = String(pennyDropStatus || (conf >= 85 ? 'VERIFIED_ACTIVE' : 'NAME_MISMATCH')).toUpperCase();

      if (!customerId || !/^\d{9,18}$/.test(cleanAcc) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
        return NextResponse.json({ success: false, message: 'Valid customerId, 9-18 digit bankAccountNo, and bankIfsc are required.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      if (!['UNVERIFIED', 'VERIFIED_ACTIVE', 'NAME_MISMATCH', 'INACTIVE_ACCOUNT', 'FAILED'].includes(status)) {
        return NextResponse.json({ success: false, message: 'Invalid pennyDropStatus.' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: existingCust } = await supabase
        .from('customers')
        .select('id, branch_code')
        .eq('id', customerId)
        .maybeSingle();
      if (!existingCust) {
        return NextResponse.json({ success: false, message: 'Customer not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && existingCust.branch_code && existingCust.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch penny-drop verification is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }

      const { data: custUpd, error: custErr } = await supabase
        .from('customers')
        .update({
          bank_account_no: cleanAcc,
          bank_ifsc: cleanIfsc,
          penny_drop_confidence: Math.max(0, Math.min(100, conf)),
          penny_drop_status: status,
          penny_drop_verified_at: new Date().toISOString()
        })
        .eq('id', customerId)
        .select('id, cif_number, bank_account_no, bank_ifsc, penny_drop_status, penny_drop_confidence')
        .single();

      if (custErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(custErr, 'Failed to update penny-drop verification') }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'PENNY_DROP_VERIFIED',
        entityType: 'CUSTOMER',
        entityId: custUpd.cif_number || customerId,
        payloadAfter: { bankIfsc: cleanIfsc, pennyDropStatus: status, pennyDropConfidence: conf },
        details: `Penny-drop verification recorded (${status}, ${conf}% confidence)`
      });

      return NextResponse.json({ success: true, customer: custUpd }, { headers: NO_CACHE_HEADERS });
    }

    // -----------------------------------------------------------------
    // ACTION: UPDATE_STATUS (Account Lifecycle with Zero-Balance Rule)
    // -----------------------------------------------------------------
    if (action === 'UPDATE_STATUS') {
      const { accountId, status, reason } = body;
      if (!accountId || !['ACTIVE', 'SUSPENDED', 'CLOSED'].includes(String(status))) {
        return NextResponse.json({ success: false, message: 'Missing accountId or valid status (ACTIVE / SUSPENDED / CLOSED)' }, { status: 400 });
      }

      // Fetch account first to inspect current balance
      const { data: currentAcc, error: accFetchErr } = await supabase
        .from('accounts')
        .select('id, current_balance, status')
        .eq('id', accountId)
        .maybeSingle();

      if (accFetchErr || !currentAcc) {
        return NextResponse.json({ success: false, message: 'Account not found' }, { status: 404 });
      }

      // State transition & Four-Eyes bypass guard
      if (currentAcc.status === 'PENDING_APPROVAL') {
        return NextResponse.json({
          success: false,
          message: 'Four-Eyes Governance: PENDING_APPROVAL accounts must be adjudicated via DECIDE_APPROVAL.'
        }, { status: 409, headers: NO_CACHE_HEADERS });
      }
      if (currentAcc.status === 'CLOSED' && status !== 'CLOSED') {
        return NextResponse.json({
          success: false,
          message: 'Closed accounts cannot be reopened via UPDATE_STATUS.'
        }, { status: 409, headers: NO_CACHE_HEADERS });
      }

      // Statutory Zero-Balance Rule Enforcement
      if (status === 'CLOSED') {
        const outstanding = Number(currentAcc.current_balance || 0);
        if (Math.abs(outstanding) > 0.01) {
          return NextResponse.json({
            success: false,
            message: `Zero-Balance Rule Violation: Cannot close loan account with a non-zero balance of ₹${outstanding.toLocaleString('en-IN')}.`
          }, { status: 400, headers: NO_CACHE_HEADERS });
        }
      }

      let statusUpdQuery = supabase
        .from('accounts')
        .update({ status })
        .eq('id', accountId)
        .eq('status', currentAcc.status);
      if (status === 'CLOSED') statusUpdQuery = statusUpdQuery.eq('current_balance', currentAcc.current_balance);
      const { data: updated, error: updErr } = await statusUpdQuery
        .select(`
          id,
          account_number,
          status,
          current_balance,
          customers (
            id,
            cif_number,
            phone,
            full_name
          )
        `)
        .maybeSingle();

      if (updErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(updErr, 'Failed to update account status') }, { status: 500 });
      }
      if (!updated) {
        return NextResponse.json({ success: false, message: 'Concurrent account update detected; please retry.' }, { status: 409 });
      }
      cachedStatusCounts = null;

      // Trigger Notification for Account Closure / Suspension
      try {
        const custRecord = Array.isArray(updated.customers) ? updated.customers[0] : updated.customers;
        if (custRecord?.phone) {
          if (status === 'CLOSED') {
            dispatchBorrowerNotification({
              recipientPhone: custRecord.phone,
              eventType: NotificationEventType.ACCOUNT_CLOSED,
              customerId: custRecord.cif_number,
              accountNumber: updated.account_number,
              variables: {
                var1: updated.account_number,
                var2: `NOC-2026-${updated.id.slice(-6).toUpperCase()}`
              }
            }).catch(() => {});
          } else if (status === 'SUSPENDED') {
            dispatchBorrowerNotification({
              recipientPhone: custRecord.phone,
              eventType: NotificationEventType.ACCOUNT_SUSPENDED,
              customerId: custRecord.cif_number,
              accountNumber: updated.account_number,
              variables: {
                var1: updated.account_number,
                var2: reason || 'Audit review hold',
                var3: '2020'
              }
            }).catch(() => {});
          }
        }
      } catch (e) {
        console.warn('[Accounts API] Status notification dispatch error:', e);
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: status === 'CLOSED' ? 'ACCOUNT_CLOSED' : status === 'SUSPENDED' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_REACTIVATED',
        entityType: 'ACCOUNT',
        entityId: updated.account_number,
        payloadBefore: { status: currentAcc.status, balance: Number(currentAcc.current_balance || 0) },
        payloadAfter: { status, reason: reason || null },
        details: `Account ${updated.account_number} status changed from ${currentAcc.status} to ${status}`
      });
      return NextResponse.json({
        success: true,
        message: `Account status updated to ${status}`,
        account: updated
      });
    }

    // -----------------------------------------------------------------
    // ACTION: DELETE_APPLICATION
    // -----------------------------------------------------------------
    if (action === 'DELETE_APPLICATION') {
      const { accountId } = body;
      if (!accountId) {
        return NextResponse.json({ success: false, message: 'Missing accountId' }, { status: 400 });
      }

      const { data: existingApp, error: readErr } = await supabase
        .from('accounts')
        .select('id, status')
        .eq('id', accountId)
        .maybeSingle();
      if (readErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(readErr, 'Failed to read application') }, { status: 500 });
      }
      if (!existingApp) {
        return NextResponse.json({ success: false, message: 'Application not found' }, { status: 404 });
      }
      if (!['DRAFT', 'PENDING_APPROVAL'].includes(existingApp.status)) {
        return NextResponse.json(
          { success: false, message: `Cannot delete account in ${existingApp.status} status; only DRAFT or PENDING_APPROVAL applications can be deleted.` },
          { status: 409 }
        );
      }

      const { error: delErr } = await supabase
        .from('accounts')
        .delete()
        .eq('id', accountId)
        .in('status', ['DRAFT', 'PENDING_APPROVAL']);

      if (delErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(delErr, 'Failed to delete application') }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      cachedStatusCounts = null;

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'APPLICATION_DELETED',
        entityType: 'ACCOUNT',
        entityId: String(accountId),
        details: `Draft/application ${accountId} deleted by ${auth.session.staffNumber}`
      });
      return NextResponse.json({
        success: true,
        message: 'Application deleted successfully'
      });
    }


    if (action === 'NORMALIZE_LEGACY_ACCOUNTS') {
      if (!['SUPER_ADMIN_IT', 'SYSTEM_ADMIN'].includes(auth.session.role)) {
        return NextResponse.json({ success: false, message: 'Forbidden: Only System Admin or Super IT Admin can normalize account numbers.' }, { status: 403 });
      }
      const cbsSeed = await getCbsSeedConfig(supabase);
      let nextAccSeq = await getNextCbsAccountSerial(supabase, cbsSeed.seedAccountSerial);
      let nextCifSeq = await getNextCbsCifSerial(supabase, cbsSeed.seedCifSerial);

      const { data: allCusts, error: cReadErr } = await fetchAllRows((rFrom, rTo) => supabase.from('customers').select('id, cif_number').order('created_at', { ascending: true }).order('id', { ascending: true }).range(rFrom, rTo));
      if (cReadErr) return NextResponse.json({ success: false, message: sanitizeDbError(cReadErr, 'Failed to read customers') }, { status: 500 });
      let normalizedCifs = 0;
      for (const c of allCusts || []) {
        const cifStr = String(c.cif_number || '');
        if (!cifStr.startsWith('TEST_') && !/^\d{10}$/.test(cifStr)) {
          const newCif = generateCustomerId(cbsSeed.bankCode, nextCifSeq++);
          const { error: uErr } = await supabase.from('customers').update({ cif_number: newCif }).eq('id', c.id);
          if (!uErr) normalizedCifs++;
        }
      }

      const { data: allAccs, error: aReadErr } = await fetchAllRows((rFrom, rTo) => supabase.from('accounts').select('id, account_number').order('created_at', { ascending: true }).order('id', { ascending: true }).range(rFrom, rTo));
      if (aReadErr) return NextResponse.json({ success: false, message: sanitizeDbError(aReadErr, 'Failed to read accounts') }, { status: 500 });
      let normalizedAccounts = 0;
      for (const a of allAccs || []) {
        const accStr = String(a.account_number || '');
        if (!accStr.startsWith('TEST_') && !/^\d{16}$/.test(accStr)) {
          const newAccNo = generateCBSAccountNumber(cbsSeed.bankCode, '2020', '701', nextAccSeq++, false);
          const { error: uErr } = await supabase.from('accounts').update({ account_number: newAccNo }).eq('id', a.id);
          if (!uErr) normalizedAccounts++;
        }
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'LEGACY_ACCOUNT_NUMBERS_NORMALIZED',
        entityType: 'ACCOUNT',
        entityId: 'CBS_NORMALIZE',
        payloadAfter: { normalizedAccounts, normalizedCifs, bankCode: cbsSeed.bankCode },
        details: `Normalized ${normalizedAccounts} account(s) and ${normalizedCifs} CIF(s) to standard 16-digit/10-digit CBS format`
      });
      return NextResponse.json({ success: true, normalizedAccounts, normalizedCifs, message: `Normalized ${normalizedAccounts} account(s) & ${normalizedCifs} CIF(s) to 16-digit/10-digit CBS format.` });
    }

    if (action === 'CLEAR_LEGACY_MOCK_DATA') {
      if (!['SUPER_ADMIN_IT', 'SYSTEM_ADMIN'].includes(auth.session.role)) {
        return NextResponse.json({ success: false, message: 'Forbidden: Only System Admin or Super IT Admin can clear legacy mock data.' }, { status: 403 });
      }
      const { data: legacyAccs, error: accReadErr } = await fetchAllRows((rFrom, rTo) => supabase.from('accounts').select('id, account_number, customer_id, status, current_balance').order('id', { ascending: true }).range(rFrom, rTo));
      if (accReadErr) return NextResponse.json({ success: false, message: sanitizeDbError(accReadErr, 'Failed to scan accounts') }, { status: 500 });

      const isLegacyMockTarget = (a: any) =>
        !/^\d{16}$/.test(String(a.account_number || '')) &&
        !(a.status === 'ACTIVE' && Number(a.current_balance || 0) > 0);
      const retainedCustIds = new Set(
        (legacyAccs || [])
          .filter((a: any) => !isLegacyMockTarget(a))
          .map((a: any) => a.customer_id)
      );
      const targetAccIds = (legacyAccs || []).filter(isLegacyMockTarget).map((a: any) => a.id);
      cachedStatusCounts = null;
      if (targetAccIds.length > 0) {
        const { data: formERows } = await supabase.from('ka_pawn_form_e_register').select('id').in('account_id', targetAccIds);
        const formEIds = (formERows || []).map((r: any) => r.id);
        const { data: rdRows } = await supabase.from('recurring_deposits').select('id').in('account_id', targetAccIds);
        const rdIds = (rdRows || []).map((r: any) => r.id);
        const { data: txRows } = await supabase.from('transactions').select('id').in('account_id', targetAccIds);
        const txIds = (txRows || []).map((r: any) => r.id);

        const cleanupSteps: Array<PromiseLike<{ error: any }>> = [];
        if (formEIds.length > 0) {
          cleanupSteps.push(supabase.from('ka_pawn_form_g_sale_book').delete().in('form_e_id', formEIds));
        }
        if (rdIds.length > 0) {
          cleanupSteps.push(supabase.from('rd_installments').delete().in('rd_id', rdIds));
        }
        cleanupSteps.push(
          supabase.from('ka_pawn_form_e_register').delete().in('account_id', targetAccIds),
          supabase.from('cash_receipts').delete().in('account_id', targetAccIds),
          supabase.from('issued_cheques').delete().in('account_id', targetAccIds)
        );
        if (txIds.length > 0) {
          cleanupSteps.push(
            supabase.from('rd_installments').delete().in('transaction_id', txIds),
            supabase.from('gl_journal_entries').delete().in('transaction_id', txIds),
            supabase.from('pigmy_collections').delete().in('transaction_id', txIds)
          );
        }
        for (const step of cleanupSteps) {
          const { error: stepErr } = await step;
          if (stepErr) {
            return NextResponse.json({ success: false, message: sanitizeDbError(stepErr, 'Legacy child record cleanup failed') }, { status: 500 });
          }
        }
        await supabase.from('fixed_deposits').update({ lien_loan_account_id: null }).in('lien_loan_account_id', targetAccIds);
        const orderedAccountDeps = [
          supabase.from('transactions').delete().in('account_id', targetAccIds),
          supabase.from('loan_details').delete().in('account_id', targetAccIds),
          supabase.from('account_nominees').delete().in('account_id', targetAccIds),
          supabase.from('fixed_deposits').delete().in('account_id', targetAccIds),
          supabase.from('recurring_deposits').delete().in('account_id', targetAccIds),
          supabase.from('pigmy_accounts').delete().in('account_id', targetAccIds),
          supabase.from('accounts').delete().in('id', targetAccIds)
        ];
        for (const step of orderedAccountDeps) {
          const { error: stepErr } = await step;
          if (stepErr) {
            return NextResponse.json({ success: false, message: sanitizeDbError(stepErr, 'Legacy account cleanup failed') }, { status: 500 });
          }
        }
      }

      const { data: legacyCusts, error: custReadErr } = await fetchAllRows((rFrom, rTo) => supabase.from('customers').select('id, cif_number').order('id', { ascending: true }).range(rFrom, rTo));
      if (custReadErr) return NextResponse.json({ success: false, message: sanitizeDbError(custReadErr, 'Failed to scan customers') }, { status: 500 });
      const targetCustIds = (legacyCusts || [])
        .filter((c: any) => !/^\d{10}$/.test(String(c.cif_number || '')) && !retainedCustIds.has(c.id))
        .map((c: any) => c.id);
      let deletedCusts = 0;
      if (targetCustIds.length > 0) {
        const { error: guarErr } = await supabase.from('loan_guarantors').delete().in('guarantor_customer_id', targetCustIds);
        if (guarErr) return NextResponse.json({ success: false, message: sanitizeDbError(guarErr, 'Failed to clear legacy guarantors') }, { status: 500 });
        const { error: kycErr } = await supabase.from('kyc_documents').delete().in('customer_id', targetCustIds);
        if (kycErr) return NextResponse.json({ success: false, message: sanitizeDbError(kycErr, 'Failed to clear legacy KYC records') }, { status: 500 });
        const { error: cDelErr } = await supabase.from('customers').delete().in('id', targetCustIds);
        if (cDelErr) return NextResponse.json({ success: false, message: sanitizeDbError(cDelErr, 'Failed to clear legacy customers') }, { status: 500 });
        deletedCusts = targetCustIds.length;
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'LEGACY_MOCK_DATA_CLEARED',
        entityType: 'ACCOUNT',
        entityId: 'CBS_CLEAR_LEGACY',
        payloadAfter: { deletedAccounts: targetAccIds.length, deletedCustomers: deletedCusts },
        details: `Cleared ${targetAccIds.length} legacy/mock account(s) and ${deletedCusts} customer(s)`
      });
      return NextResponse.json({ success: true, deletedAccounts: targetAccIds.length, deletedCustomers: deletedCusts, message: `Cleared ${targetAccIds.length} legacy/mock account(s) and ${deletedCusts} customer(s).` });
    }

    return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/accounts POST] Error:', err);
    return NextResponse.json({ success: false, message: err.message || 'Server error' }, { status: 500 });
  }
}
