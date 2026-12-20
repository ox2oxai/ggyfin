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

/**
 * GET /api/pigmy?month=YYYY-MM&place=...&search=...&collectionDate=YYYY-MM-DD&dateStatus=ALL|PENDING_ON_DATE|COLLECTED_ON_DATE
 * Returns filtered, paginated Pigmy accounts, 31-day crosstab matrix, place list, and daily totals.
 */
export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const { page, pageSize, from, to } = parsePaginationParams(request, 25, 100);

    const rawMonth = (searchParams.get('month') || '').trim();
    const monthParam = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)
      ? rawMonth
      : new Date().toISOString().slice(0, 7);
    const startDate = `${monthParam}-01`;
    const [y, m] = monthParam.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const endDate = `${monthParam}-${String(lastDay).padStart(2, '0')}`;

    const placeFilter = (searchParams.get('place') || '').trim().toLowerCase();
    const searchFilter = (searchParams.get('search') || '').trim().toLowerCase();
    const rawColDate = (searchParams.get('collectionDate') || '').trim();
    const targetCollectionDate = /^\d{4}-\d{2}-\d{2}$/.test(rawColDate)
      ? rawColDate
      : new Date().toISOString().slice(0, 10);
    const dateStatus = (searchParams.get('dateStatus') || 'ALL').trim().toUpperCase();

    const [{ data: mockModeLogs }, { data: pigmyAccounts, error: pErr }] = await Promise.all([
      supabase
        .from('audit_logs')
        .select('payload_after')
        .eq('action', 'PIGMY_MOCK_MODE_UPDATED')
        .order('created_at', { ascending: false })
        .limit(1),
      supabase
        .from('pigmy_accounts')
        .select(
          '*, accounts ( account_number, legacy_account_number, customers ( full_name, cif_number, phone, village_taluk, district, address_line ) )'
        )
        .order('created_at', { ascending: true })
        .limit(2000)
    ]);

    if (pErr) {
      return NextResponse.json(
        { success: false, message: pErr.message || 'Failed to load Pigmy register' },
        { status: 500, headers: NO_CACHE }
      );
    }

    const includeTest = Boolean((mockModeLogs?.[0]?.payload_after as any)?.enabled);

    const visiblePool = (pigmyAccounts || []).filter((pa: any) => {
      const isTest = isTestRecord(pa.accounts) || isTestRecord(pa.accounts?.customers);
      return includeTest || !isTest;
    });

    // Collect distinct places for the Route / Place dropdown
    const placeSet = new Set<string>();
    for (const pa of visiblePool) {
      const cust = pa.accounts?.customers;
      const pName = (cust?.village_taluk || cust?.district || '').trim();
      if (pName) placeSet.add(pName);
    }
    const places = Array.from(placeSet).sort((a, b) => a.localeCompare(b));

    // Apply Place & Search filters
    let filteredAccounts = visiblePool.filter((pa: any) => {
      const cust = pa.accounts?.customers;
      if (placeFilter && placeFilter !== 'all') {
        const pFields = [cust?.village_taluk, cust?.district, cust?.address_line]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!pFields.includes(placeFilter)) return false;
      }
      if (searchFilter) {
        const sFields = [
          cust?.full_name,
          cust?.phone,
          cust?.cif_number,
          pa.accounts?.account_number,
          pa.accounts?.legacy_account_number
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!sFields.includes(searchFilter)) return false;
      }
      return true;
    });

    // Optional Date Status filter (Pending vs Collected on targetCollectionDate)
    if (dateStatus === 'PENDING_ON_DATE' || dateStatus === 'COLLECTED_ON_DATE') {
      const candidateIds = filteredAccounts.map((pa: any) => pa.id).filter(Boolean);
      const collectedTodaySet = new Set<string>();
      if (candidateIds.length > 0) {
        const { data: dateCols } = await supabase
          .from('pigmy_collections')
          .select('pigmy_account_id')
          .in('pigmy_account_id', candidateIds)
          .eq('collection_date', targetCollectionDate);
        for (const dc of dateCols || []) {
          collectedTodaySet.add(dc.pigmy_account_id);
        }
      }
      filteredAccounts = filteredAccounts.filter((pa: any) =>
        dateStatus === 'COLLECTED_ON_DATE'
          ? collectedTodaySet.has(pa.id)
          : !collectedTodaySet.has(pa.id)
      );
    }

    const totalFiltered = filteredAccounts.length;
    const pagedAccounts = filteredAccounts.slice(from, to + 1);

    const testPigmySet = new Set(
      pagedAccounts
        .filter((pa: any) => isTestRecord(pa.accounts) || isTestRecord(pa.accounts?.customers))
        .map((pa: any) => pa.id)
    );

    const pigmyIds = pagedAccounts.map((pa: any) => pa.id).filter(Boolean);
    const { data: collections, error: cErr } =
      pigmyIds.length > 0
        ? await supabase
            .from('pigmy_collections')
            .select('id, pigmy_account_id, collection_date, amount, payment_mode, receipt_number')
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
    const matrix = pagedAccounts.map((pa: any, idx: number) => {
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
        phone: cust?.phone || '',
        place: cust?.village_taluk || cust?.district || cust?.address_line || 'Unassigned',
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
        places,
        mockModeEnabled: includeTest,
        matrix,
        dailyTotals,
        grandMonthTotal,
        testMonthTotal,
        pagination: buildPaginationMeta(page, pageSize, totalFiltered)
      },
      { headers: NO_CACHE }
    );
  } catch (err: any) {
    console.error('[API /api/pigmy GET] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Failed to load Pigmy statement' },
      { status: 500, headers: NO_CACHE }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['FIELD_OFFICER', 'BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const action = body.action;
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

      const p = parsed.data;
      const todayStr = new Date().toISOString().slice(0, 10);
      if (p.collectionDate > todayStr) {
        return NextResponse.json(
          { success: false, message: 'Collection date cannot be in the future. Backfill past dates or use today.' },
          { status: 400, headers: NO_CACHE }
        );
      }

      const agentUuid = auth.session.userId;
      const { data: targetPa } = await supabase
        .from('pigmy_accounts')
        .select('id, accounts ( account_number, legacy_account_number )')
        .eq('id', p.pigmyAccountId)
        .maybeSingle();

      if (!targetPa) {
        return NextResponse.json({ success: false, message: 'Pigmy account not found' }, { status: 404, headers: NO_CACHE });
      }

      const isTestTarget = isTestRecord((targetPa as any)?.accounts);
      const receiptPrefix = isTestTarget ? `${TEST_RCPT_PREFIX}PGM` : 'PGM';
      const receiptNumber = `${receiptPrefix}-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`;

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
        return NextResponse.json({ success: false, message: colErr.message }, { status: 500, headers: NO_CACHE });
      }

      // Update cumulative deposited total with strict optimistic concurrency retry & rollback on failure
      let updatedTotal: number | null = null;
      for (let attempt = 0; attempt < 10; attempt++) {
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
        if (updatedPa) {
          updatedTotal = nextTotal;
          break;
        }
      }

      if (updatedTotal === null) {
        // Roll back collection insert so pigmy_collections and total_deposited never drift
        await supabase.from('pigmy_collections').delete().eq('id', col.id);
        return NextResponse.json(
          { success: false, message: 'High concurrent activity on this account. Please tap Collect again.' },
          { status: 409, headers: NO_CACHE }
        );
      }

      const isBackfill = p.collectionDate < todayStr;
      return NextResponse.json(
        {
          success: true,
          isBackfill,
          newTotalDeposited: updatedTotal,
          collection: col,
          message: `${isBackfill ? 'Backfill' : 'Pigmy'} collection ₹${p.amount.toLocaleString('en-IN')} for ${p.collectionDate} saved (Receipt #${receiptNumber}).`
        },
        { headers: NO_CACHE }
      );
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
