import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import {
  TEST_NAME_MARKER,
  TEST_PIGMY_PREFIX,
  TEST_RCPT_PREFIX,
  addMonthsClamped
} from '@nbfc/shared';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

const MOCK_PIGMY_SPECS = [
  {
    cifNumber: 'TEST_CIF_PIGMY_01',
    accountNumber: 'TEST_ACC_PIGMY_01',
    pigmyNumber: `${TEST_PIGMY_PREFIX}01`,
    fullName: `${TEST_NAME_MARKER} Pigmy Mock Member 01`,
    firstName: 'PigmyMock',
    lastName: 'Member01',
    phone: '9999900101',
    dailyDepositAmount: 200,
    sampleAmount: 200,
    receiptSuffix: 'PGM_01_SAMPLE'
  },
  {
    cifNumber: 'TEST_CIF_PIGMY_02',
    accountNumber: 'TEST_ACC_PIGMY_02',
    pigmyNumber: `${TEST_PIGMY_PREFIX}02`,
    fullName: `${TEST_NAME_MARKER} Pigmy Mock Member 02`,
    firstName: 'PigmyMock',
    lastName: 'Member02',
    phone: '9999900102',
    dailyDepositAmount: 500,
    sampleAmount: 500,
    receiptSuffix: 'PGM_02_SAMPLE'
  }
];

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT']);
    if (auth.errorResponse) return auth.errorResponse;

    const supabase = getSupabaseAdminClient();
    const today = new Date().toISOString().slice(0, 10);
    const maturityDate = addMonthsClamped(today, 12);
    const createdRecords: Array<{ pigmyNumber: string; accountNumber: string; cifNumber: string; dailyDepositAmount: number }> = [];

    for (const spec of MOCK_PIGMY_SPECS) {
      // 1. Upsert mock customer with TEST_CIF_PIGMY_* marker
      let { data: cust } = await supabase
        .from('customers')
        .select('id')
        .eq('cif_number', spec.cifNumber)
        .maybeSingle();

      if (!cust) {
        const { data: insertedCust, error: custErr } = await supabase
          .from('customers')
          .insert({
            cif_number: spec.cifNumber,
            first_name: spec.firstName,
            last_name: spec.lastName,
            full_name: spec.fullName,
            phone: spec.phone,
            dob: '1990-01-01',
            gender: 'FEMALE',
            address_line: `${TEST_NAME_MARKER} Sandbox Test Address, Mandya`,
            village_taluk: 'Mandya',
            district: 'Mandya',
            pincode: '571401',
            state: 'Karnataka',
            kyc_completion_status: 'COMPLETE',
            consent_granted: true
          })
          .select('id')
          .single();
        if (custErr || !insertedCust) {
          return NextResponse.json(
            { success: false, message: `Failed to seed mock customer ${spec.cifNumber}: ${custErr?.message}` },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }
        cust = insertedCust;
      }

      // 2. Upsert mock PIGMY account with TEST_ACC_PIGMY_* & legacy_account_number TEST_PGM_* markers
      let { data: acc } = await supabase
        .from('accounts')
        .select('id')
        .eq('account_number', spec.accountNumber)
        .maybeSingle();

      if (!acc) {
        const { data: insertedAcc, error: accErr } = await supabase
          .from('accounts')
          .insert({
            account_number: spec.accountNumber,
            legacy_account_number: spec.pigmyNumber,
            customer_id: cust.id,
            branch_code: '2020',
            scheme_code: 'PIGMY_TEST',
            account_type: 'PIGMY',
            mode_of_operation: 'SELF',
            opening_date: today,
            status: 'ACTIVE',
            current_balance: '0.00'
          })
          .select('id')
          .single();
        if (accErr || !insertedAcc) {
          return NextResponse.json(
            { success: false, message: `Failed to seed mock account ${spec.accountNumber}: ${accErr?.message}` },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }
        acc = insertedAcc;
      }

      // 3. Upsert mock pigmy_accounts record linked to TEST_ACC_PIGMY_*
      let { data: pigmyAcc } = await supabase
        .from('pigmy_accounts')
        .select('id, total_deposited')
        .eq('account_id', acc.id)
        .maybeSingle();

      if (!pigmyAcc) {
        const { data: insertedPigmy, error: pigmyErr } = await supabase
          .from('pigmy_accounts')
          .insert({
            account_id: acc.id,
            assigned_agent_user_id: auth.session?.userId || null,
            expected_daily_amount: String(spec.dailyDepositAmount),
            tenure_months: 12,
            roi_percent: '6.50',
            opening_date: today,
            maturity_date: maturityDate,
            total_deposited: '0.00'
          })
          .select('id, total_deposited')
          .single();
        if (pigmyErr || !insertedPigmy) {
          return NextResponse.json(
            { success: false, message: `Failed to seed mock pigmy account ${spec.pigmyNumber}: ${pigmyErr?.message}` },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }
        pigmyAcc = insertedPigmy;
      }

      // 4. Seed 1 sample current-month collection if not already seeded
      const sampleReceipt = `${TEST_RCPT_PREFIX}${spec.receiptSuffix}`;
      const { data: existingCol } = await supabase
        .from('pigmy_collections')
        .select('id')
        .eq('receipt_number', sampleReceipt)
        .maybeSingle();

      if (!existingCol && auth.session?.userId) {
        const { error: colErr } = await supabase.from('pigmy_collections').insert({
          pigmy_account_id: pigmyAcc.id,
          collection_date: today,
          amount: String(spec.sampleAmount),
          payment_mode: 'CASH',
          receipt_number: sampleReceipt,
          collected_by_agent_id: auth.session.userId
        });

        if (!colErr) {
          const newTotal = Number(pigmyAcc.total_deposited || 0) + spec.sampleAmount;
          const { error: paUpdErr } = await supabase
            .from('pigmy_accounts')
            .update({ total_deposited: String(newTotal) })
            .eq('id', pigmyAcc.id);
          if (paUpdErr) {
            return NextResponse.json({ success: false, message: `Failed to update seeded Pigmy balance: ${paUpdErr.message}` }, { status: 500, headers: NO_CACHE_HEADERS });
          }
          await supabase
            .from('accounts')
            .update({ current_balance: String(newTotal) })
            .eq('id', acc.id);
        }
      }

      createdRecords.push({
        pigmyNumber: spec.pigmyNumber,
        accountNumber: spec.accountNumber,
        cifNumber: spec.cifNumber,
        dailyDepositAmount: spec.dailyDepositAmount
      });
    }

    // 5. Audit log
    const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip')?.trim() || '127.0.0.1';
    await supabase.from('audit_logs').insert({
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'TEST_PIGMY_MOCK_SEEDED',
      entity_type: 'TEST_SUITE_ENGINE',
      entity_id: 'TEST_PGM_MOCK_BATCH',
      user_id: auth.session?.userId || null,
      ip_address: clientIp,
      payload_after: {
        records: createdRecords,
        actorStaffNumber: auth.session?.staffNumber || 'SYSTEM',
        actorUsername: auth.session?.username || 'system',
        actorRole: auth.session?.role || 'SUPER_ADMIN_IT',
        details: 'Seeded 2 isolated Pigmy mock test records (TEST_PGM_01, TEST_PGM_02)'
      }
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Seeded 2 isolated Pigmy mock test records (TEST_PGM_01, TEST_PGM_02).',
        records: createdRecords
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/test-suite/pigmy-seed] Error:', err);
    return NextResponse.json(
      { success: false, message: err?.message || 'Failed to seed Pigmy mock records' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
