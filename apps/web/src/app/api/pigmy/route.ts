import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import {
  CreatePigmyAccountSchema,
  RecordPigmyCollectionSchema,
  addMonthsClamped,
  roundInr,
  isTestRecord,
  TEST_RCPT_PREFIX
} from '@nbfc/shared';

export const dynamic = 'force-dynamic';

const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache'
};

async function resolveUserUuid(supabase: any, staffOrId?: string | null): Promise<string | null> {
  const clean = String(staffOrId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
    return clean;
  }
  const { data } = await supabase
    .from('users')
    .select('id')
    .or(`staff_number.eq.${clean},username.ilike.${clean}`)
    .limit(1)
    .maybeSingle();
  return data?.id || null;
}

/**
 * GET /api/pigmy?month=YYYY-MM
 * Returns Pigmy accounts and the 31-day crosstab matrix + daily totals for the selected month.
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const { page, pageSize, from, to } = parsePaginationParams(request);
    const { data: mockModeLogs } = await supabase
      .from('audit_logs')
      .select('payload_after')
      .eq('action', 'PIGMY_MOCK_MODE_UPDATED')
      .order('created_at', { ascending: false })
      .limit(1);
    const includeTest = Boolean((mockModeLogs?.[0]?.payload_after as any)?.enabled);
    const rawMonth = (searchParams.get('month') || '').trim();
    const monthParam = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)
      ? rawMonth
      : new Date().toISOString().slice(0, 7);
    const startDate = `${monthParam}-01`;
    const [y, m] = monthParam.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const endDate = `${monthParam}-${String(lastDay).padStart(2, '0')}`;

    const { data: pigmyAccounts, count, error: pErr } = await supabase
      .from('pigmy_accounts')
      .select(`*, accounts ( account_number, legacy_account_number, customers ( full_name, cif_number, phone ) )`, { count: 'exact' })
      .order('created_at', { ascending: true })
      .range(from, to);

    if (pErr) {
      return NextResponse.json(
        { success: false, message: pErr.message || 'Failed to load Pigmy register' },
        { status: 500, headers: NO_CACHE }
      );
    }

    const visiblePigmyAccounts = (pigmyAccounts || []).filter((pa: any) => {
      const isTest = isTestRecord(pa.accounts) || isTestRecord(pa.accounts?.customers);
      return includeTest || !isTest;
    });
    const testPigmySet = new Set(
      visiblePigmyAccounts
        .filter((pa: any) => isTestRecord(pa.accounts) || isTestRecord(pa.accounts?.customers))
        .map((pa: any) => pa.id)
    );
    const pigmyIds = visiblePigmyAccounts.map((pa: any) => pa.id).filter(Boolean);
    const { data: collections, error: cErr } = pigmyIds.length > 0
      ? await supabase
          .from('pigmy_collections')
          .select('*')
          .in('pigmy_account_id', pigmyIds)
          .gte('collection_date', startDate)
          .lte('collection_date', endDate)
      : { data: [] as any[], error: null };

    if (cErr) {
      return NextResponse.json(
        { success: false, message: cErr.message || 'Failed to load Pigmy collections' },
        { status: 500, headers: NO_CACHE }
      );
    }

    // Build 31-day matrix matching Sheet #5
    const dailyTotals: Record<number, number> = {};
    for (let d = 1; d <= lastDay; d++) dailyTotals[d] = 0;

    const collectionsByAccount = new Map<string, Record<number, number>>();
    for (const col of collections || []) {
      const day = Number(String(col.collection_date).split('-')[2]);
      const amt = Number(col.amount || 0);
      if (!collectionsByAccount.has(col.pigmy_account_id)) {
        collectionsByAccount.set(col.pigmy_account_id, {});
      }
      const map = collectionsByAccount.get(col.pigmy_account_id)!;
      map[day] = roundInr((map[day] || 0) + amt);
      if (!testPigmySet.has(col.pigmy_account_id) && !isTestRecord(col)) {
        dailyTotals[day] = roundInr((dailyTotals[day] || 0) + amt);
      }
    }

    let grandMonthTotal = 0;
    let testMonthTotal = 0;
    const matrix = visiblePigmyAccounts.map((pa: any, idx: number) => {
      const days = collectionsByAccount.get(pa.id) || {};
      const monthTotal = roundInr(Object.values(days).reduce((acc, v) => acc + v, 0));
      const isTest = testPigmySet.has(pa.id);
      if (isTest) {
        testMonthTotal = roundInr(testMonthTotal + monthTotal);
      } else {
        grandMonthTotal = roundInr(grandMonthTotal + monthTotal);
      }
      const cust = pa.accounts?.customers;
      return {
        slNo: from + idx + 1,
        pigmyAccountId: pa.id,
        accountId: pa.account_id,
        accountNo: pa.accounts?.legacy_account_number || pa.accounts?.account_number || 'N/A',
        name: cust?.full_name || 'Member',
        isTest,
        expectedDailyAmount: Number(pa.expected_daily_amount || 0),
        totalDeposited: Number(pa.total_deposited || 0),
        monthTotal,
        days
      };
    });

    return NextResponse.json(
      {
        success: true,
        month: monthParam,
        daysInMonth: lastDay,
        matrix,
        dailyTotals,
        grandMonthTotal,
        testMonthTotal,
        recentCollections: (collections || []).slice(0, 15),
        pagination: buildPaginationMeta(page, pageSize, includeTest ? (count ?? matrix.length) : matrix.length)
      },
      { headers: NO_CACHE }
    );
  } catch (err: any) {
    console.error('[API /api/pigmy GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load Pigmy statement' }, { status: 500, headers: NO_CACHE });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action || 'RECORD_COLLECTION';
    const supabase = getSupabaseAdminClient();

    if (action === 'CREATE_PIGMY_ACCOUNT') {
      const parsed = CreatePigmyAccountSchema.safeParse(body.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json({ success: false, message: `${issue?.path?.join('.')}: ${issue?.message}` }, { status: 400 });
      }
      const p = parsed.data;
      const maturityDate = addMonthsClamped(p.openingDate, p.tenureMonths);

      const { data, error } = await supabase
        .from('pigmy_accounts')
        .insert({
          account_id: p.accountId,
          assigned_agent_user_id: p.assignedAgentUserId || null,
          expected_daily_amount: p.expectedDailyAmount,
          tenure_months: p.tenureMonths,
          roi_percent: p.roiPercent,
          opening_date: p.openingDate,
          maturity_date: maturityDate
        })
        .select()
        .single();

      if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
      return NextResponse.json({ success: true, pigmyAccount: data, message: 'Pigmy account activated.' });
    }

    if (action === 'RECORD_COLLECTION') {
      const parsed = RecordPigmyCollectionSchema.safeParse(body.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json({ success: false, message: `${issue?.path?.join('.')}: ${issue?.message}` }, { status: 400 });
      }

      const agentUuid = auth.session.userId;

      const p = parsed.data;
      const { data: targetPa } = await supabase
        .from('pigmy_accounts')
        .select('accounts ( account_number, legacy_account_number )')
        .eq('id', p.pigmyAccountId)
        .maybeSingle();
      const isTestTarget = isTestRecord((targetPa as any)?.accounts);
      const receiptPrefix = isTestTarget ? TEST_RCPT_PREFIX + 'PGM' : 'PGM';
      const receiptNumber = receiptPrefix + '-' + Date.now() + '-' + Math.floor(Math.random() * 900 + 100);

      const { data: col, error: colErr } = await supabase
        .from('pigmy_collections')
        .insert({
          pigmy_account_id: p.pigmyAccountId,
          collection_date: p.collectionDate,
          amount: p.amount,
          payment_mode: p.paymentMode,
          receipt_number: receiptNumber,
          collected_by_agent_id: agentUuid,
          offline_client_id: p.offlineClientId || null
        })
        .select()
        .single();

      if (colErr) {
        if (colErr.code === '23505' && p.offlineClientId) {
          const { data: existingCol } = await supabase
            .from('pigmy_collections')
            .select('*')
            .eq('offline_client_id', p.offlineClientId)
            .maybeSingle();
          if (existingCol) {
            return NextResponse.json({
              success: true,
              idempotentReplay: true,
              collection: existingCol,
              message: `Collection already synced (Receipt #${existingCol.receipt_number}).`
            });
          }
        }
        return NextResponse.json({ success: false, message: colErr.message }, { status: 500 });
      }

      // Update cumulative deposited total with optimistic concurrency retry
      for (let attempt = 0; attempt < 5; attempt++) {
        const { data: pa } = await supabase
          .from('pigmy_accounts')
          .select('total_deposited')
          .eq('id', p.pigmyAccountId)
          .single();
        if (!pa) break;
        const nextTotal = roundInr(Number(pa.total_deposited || 0) + p.amount);
        const { data: updatedPa } = await supabase
          .from('pigmy_accounts')
          .update({ total_deposited: nextTotal, updated_at: new Date().toISOString() })
          .eq('id', p.pigmyAccountId)
          .eq('total_deposited', pa.total_deposited)
          .select('id')
          .maybeSingle();
        if (updatedPa) break;
      }

      return NextResponse.json({
        success: true,
        collection: col,
        message: `Pigmy collection ₹${p.amount.toLocaleString('en-IN')} recorded (Receipt #${receiptNumber}).`
      });
    }

    if (action === 'VERIFY_EOD_BATCH') {
      const collectionId = String(body.collectionId || '');
      const managerUuid = auth.session.userId;
      if (!['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN'].includes(auth.session.role)) {
        return NextResponse.json({ success: false, message: 'Only Branch Manager or Authorizer can verify EOD collections.' }, { status: 403 });
      }
      if (!collectionId) {
        return NextResponse.json({ success: false, message: 'Collection ID is required.' }, { status: 400 });
      }

      const { data: existing } = await supabase.from('pigmy_collections').select('*').eq('id', collectionId).single();
      if (!existing) return NextResponse.json({ success: false, message: 'Collection not found' }, { status: 404 });

      if (existing.collected_by_agent_id === managerUuid) {
        return NextResponse.json(
          { success: false, message: 'Dual-Control Violation: Field agent cannot verify their own Pigmy cash collection.' },
          { status: 403 }
        );
      }

      const { data: updated, error } = await supabase
        .from('pigmy_collections')
        .update({ verified_by_manager_id: managerUuid, verified_at: new Date().toISOString() })
        .eq('id', collectionId)
        .select()
        .single();

      if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
      return NextResponse.json({ success: true, collection: updated, message: `Receipt #${existing.receipt_number} verified.` });
    }

    return NextResponse.json({ success: false, message: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/pigmy POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Pigmy operation failed' }, { status: 500 });
  }
}
