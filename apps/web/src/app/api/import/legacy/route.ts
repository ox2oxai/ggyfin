import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import {
  generateCBSAccountNumber,
  generateCustomerId,
  isValidCalendarDate,
  normalizeTitleCase,
  sanitizeDigits
} from '@nbfc/shared';
import { writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS } from '../../../../lib/api-utils';
import { getCbsSeedConfig, getNextCbsAccountSerial, getNextCbsCifSerial } from '../../../../lib/cbs-numbering';

export const dynamic = 'force-dynamic';

interface LegacyRowInput {
  slNo?: string | number;
  accountNo: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  openingDate: string;
  accountType?: 'SAVINGS' | 'LOAN' | 'FD' | 'RD' | 'PIGMY';
  mobileNumber?: string;
  branchCode?: string;
}

function parseFlexibleDate(raw: string): string | null {
  const s = (raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidCalendarDate(s) ? s : null;
  const ddmmyyyy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (ddmmyyyy) {
    const iso = `${ddmmyyyy[3]}-${ddmmyyyy[2]}-${ddmmyyyy[1]}`;
    return isValidCalendarDate(iso) ? iso : null;
  }
  return null;
}

/**
 * POST /api/import/legacy
 * Dry-run validates or commits legacy Excel/CSV account sheets
 * (e.g. SLNo | Account No | First Name | Middle Name | Last Name | A/C Opening date).
 */
export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'SYSTEM_ADMIN', 'SUPER_ADMIN_IT']);
    if (auth.errorResponse) return auth.errorResponse;
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const dryRun: boolean = body?.dryRun !== false;
    const rows: LegacyRowInput[] = Array.isArray(body?.rows) ? body.rows : [];
    const ALLOWED_TYPES = ['SAVINGS', 'LOAN', 'FD', 'RD', 'PIGMY'] as const;
    const defaultAccountType = ALLOWED_TYPES.includes(String(body?.defaultAccountType || 'PIGMY') as any)
      ? String(body.defaultAccountType)
      : 'PIGMY';
    const requestedBranch = /^\d{4}$/.test(String(body?.branchCode || '')) ? String(body.branchCode) : (auth.session.branchCode || '2020');
    if (auth.session.role === 'BRANCH_MANAGER' && auth.session.branchCode && requestedBranch !== auth.session.branchCode) {
      return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch legacy import is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
    }
    const branchCode = requestedBranch;

    if (rows.length === 0) {
      return NextResponse.json({ success: false, message: 'No rows provided for import' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    if (rows.length > 500) {
      return NextResponse.json({ success: false, message: 'Maximum 500 rows per batch' }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    const supabase = getSupabaseAdminClient();

    // Check existing legacy account numbers to prevent duplicate imports (using normalized digits)
    const legacyNos = rows.map((r) => sanitizeDigits(String(r.accountNo || ''), 16)).filter(Boolean);
    const { data: existingLegacy, error: existingErr } = legacyNos.length > 0
      ? await supabase.from('accounts').select('legacy_account_number').in('legacy_account_number', legacyNos)
      : { data: [], error: null };
    if (existingErr) {
      return NextResponse.json({ success: false, message: sanitizeDbError(existingErr, 'Failed to check existing legacy accounts') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const existingSet = new Set((existingLegacy || []).map((e: any) => e.legacy_account_number));
    const seenInBatch = new Set<string>();

    const preview = rows.map((row, idx) => {
      const legacyNo = sanitizeDigits(String(row.accountNo || ''), 16);
      const firstName = normalizeTitleCase(row.firstName || '');
      const middleName = normalizeTitleCase(row.middleName || '');
      const lastName = normalizeTitleCase(row.lastName || '');
      const fullName = [firstName, middleName, lastName].filter(Boolean).join(' ');
      const isoDate = parseFlexibleDate(row.openingDate || '');
      const phone = sanitizeDigits(row.mobileNumber || '', 10);
      const accType = row.accountType ? String(row.accountType).toUpperCase() : defaultAccountType;

      const errors: string[] = [];
      if (!legacyNo || legacyNo.length < 6) errors.push('Invalid legacy Account No (min 6 digits)');
      if (!firstName) errors.push('First Name is required');
      if (!lastName) errors.push('Last Name is required');
      if (!isoDate) errors.push('Invalid A/C Opening Date (use DD-MM-YYYY or YYYY-MM-DD)');
      if (!ALLOWED_TYPES.includes(accType as any)) errors.push(`Unsupported accountType '${accType}'`);
      if (row.mobileNumber && !/^[6-9]\d{9}$/.test(phone)) errors.push('Invalid 10-digit Indian mobile number (must start with 6-9)');
      if (existingSet.has(legacyNo)) errors.push(`Legacy Account ${legacyNo} already exists in CBS`);
      if (seenInBatch.has(legacyNo)) errors.push(`Duplicate Legacy Account ${legacyNo} inside CSV batch`);
      seenInBatch.add(legacyNo);

      return {
        rowIndex: idx + 1,
        legacyAccountNumber: legacyNo,
        firstName,
        middleName,
        lastName,
        fullName,
        openingDate: isoDate,
        accountType: accType as any,
        phone: /^[6-9]\d{9}$/.test(phone) ? phone : '',
        kycPending: true,
        valid: errors.length === 0,
        errors
      };
    });

    const validRows = preview.filter((p) => p.valid);
    const invalidRows = preview.filter((p) => !p.valid);

    if (dryRun) {
      return NextResponse.json({
        success: true,
        dryRun: true,
        total: preview.length,
        validCount: validRows.length,
        invalidCount: invalidRows.length,
        preview
      }, { headers: NO_CACHE_HEADERS });
    }

    if (validRows.length === 0) {
      return NextResponse.json(
        { success: false, message: 'No valid rows to import. Resolve validation errors first.', preview },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Commit valid rows with monotonic CBS CIF & 16-digit CBS Account Number generation
    const seedCfg = await getCbsSeedConfig(supabase);
    let nextCifSeq = await getNextCbsCifSerial(supabase, seedCfg.seedCifSerial);
    let nextAccSeq = await getNextCbsAccountSerial(supabase, seedCfg.seedAccountSerial);
    const prepared = validRows.map((r) => {
      const cifSeq = nextCifSeq++;
      const accSeq = nextAccSeq++;
      const schemeNum = r.accountType === 'PIGMY' ? '301' : r.accountType === 'LOAN' ? '701' : '501';
      return {
        row: r,
        cifNumber: generateCustomerId(seedCfg.bankCode, cifSeq),
        cbsAccountNumber: generateCBSAccountNumber(seedCfg.bankCode, branchCode, schemeNum, accSeq, false)
      };
    });

    const { data: insertedCusts, error: custBatchErr } = await supabase
      .from('customers')
      .insert(
        prepared.map(({ row: r, cifNumber }) => ({
          cif_number: cifNumber,
          first_name: r.firstName,
          middle_name: r.middleName || null,
          last_name: r.lastName,
          full_name: r.fullName,
          phone: r.phone,
          dob: '1985-01-01',
          gender: 'FEMALE',
          address_line: 'Legacy Migrated Record (Pending Address KYC)',
          pincode: '571428',
          state: 'Karnataka',
          kyc_completion_status: 'KYC_PENDING_MIGRATION',
          consent_granted: true
        }))
      )
      .select('id');

    if (custBatchErr || !insertedCusts || insertedCusts.length !== prepared.length) {
      return NextResponse.json(
        { success: false, message: 'Batch customer import failed: ' + (custBatchErr?.message || 'Row count mismatch') },
        { status: 500 }
      );
    }

    const { error: accBatchErr } = await supabase.from('accounts').insert(
      prepared.map(({ row: r, cbsAccountNumber }, idx) => ({
        account_number: cbsAccountNumber,
        legacy_account_number: r.legacyAccountNumber,
        customer_id: insertedCusts[idx].id,
        branch_code: branchCode,
        scheme_code: r.accountType === 'PIGMY' ? 'PIGMY_LEGACY' : 'SAVINGS_LEGACY',
        account_type: r.accountType,
        mode_of_operation: 'SELF',
        opening_date: r.openingDate,
        status: 'ACTIVE',
        current_balance: 0.0
      }))
    );

    if (accBatchErr) {
      await supabase.from('customers').delete().in('id', insertedCusts.map((c) => c.id));
      return NextResponse.json(
        { success: false, message: sanitizeDbError(accBatchErr, 'Batch account insert failed') },
        { status: 500 }
      );
    }

    const imported = prepared.map(({ row: r, cbsAccountNumber, cifNumber }) => ({
      legacyAccountNumber: r.legacyAccountNumber,
      cbsAccountNumber,
      cifNumber,
      fullName: r.fullName
    }));

    await writeServerAuditLog(supabase, auth.session, request, {
      category: 'LEGACY_DATA_MIGRATION',
      action: 'BULK_LEGACY_ACCOUNTS_IMPORTED',
      entityType: 'ACCOUNTS_BATCH',
      entityId: `BATCH_${Date.now()}`,
      payloadAfter: { count: imported.length, sample: imported.slice(0, 5) },
      details: `Imported ${imported.length} legacy accounts into CBS`
    });

    return NextResponse.json({
      success: true,
      dryRun: false,
      importedCount: imported.length,
      skippedCount: invalidRows.length,
      imported
    });
  } catch (err: any) {
    console.error('[API /api/import/legacy POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Legacy import failed' }, { status: 500 });
  }
}
