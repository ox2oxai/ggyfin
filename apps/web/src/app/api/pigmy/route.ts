import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS, getIstToday, fetchAllRows } from '../../../lib/api-utils';
import { ComplianceEvaluator } from '../../../lib/compliance-evaluator';
import { postBalancedGlBatch } from '../../../lib/gl-poster';
import { getProductPermissions, checkProductPermission } from '../../../lib/product-permissions';
import {
  CreatePigmyAccountSchema,
  RecordPigmyCollectionSchema,
  addMonthsClamped,
  roundInr,
  isTestRecord,
  TEST_RCPT_PREFIX
} from '@nbfc/shared';

export const dynamic = 'force-dynamic';

const NO_CACHE = NO_CACHE_HEADERS;

/**
 * GET /api/pigmy?month=YYYY-MM&place=...&search=...&collectionDate=YYYY-MM-DD&dateStatus=PENDING_ON_DATE|COLLECTED_ON_DATE|ALL&includeMatrix=true|false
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
      : getIstToday().slice(0, 7);
    const startDate = `${monthParam}-01`;
    const [y, m] = monthParam.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const endDate = `${monthParam}-${String(lastDay).padStart(2, '0')}`;

    const placeFilter = (searchParams.get('place') || '').trim().toLowerCase();
    const searchFilter = (searchParams.get('search') || '').trim().toLowerCase();
    const rawColDate = (searchParams.get('collectionDate') || '').trim();
    const targetCollectionDate = /^\d{4}-\d{2}-\d{2}$/.test(rawColDate)
      ? rawColDate
      : getIstToday();
    const dateStatus = (searchParams.get('dateStatus') || 'ALL').trim().toUpperCase();
    const includeMatrix = searchParams.get('includeMatrix') !== 'false';

    const [{ data: mockModeLogs }, { data: pigmyAccounts, error: pErr }, { data: dateCols, error: dErr }] = await Promise.all([
      supabase
        .from('audit_logs')
        .select('payload_after')
        .eq('action', 'PIGMY_MOCK_MODE_UPDATED')
        .order('created_at', { ascending: false })
        .limit(1),
      fetchAllRows((rFrom, rTo) =>
        supabase
          .from('pigmy_accounts')
          .select(
            '*, accounts ( account_number, legacy_account_number, customers ( full_name, cif_number, phone, village_taluk, district, address_line ) )'
          )
          .order('created_at', { ascending: true }).order('id', { ascending: true })
          .range(rFrom, rTo)
      ),
      fetchAllRows((rFrom, rTo) =>
        supabase
          .from('pigmy_collections')
          .select('pigmy_account_id, amount')
          .eq('collection_date', targetCollectionDate)
          .order('id', { ascending: true })
          .range(rFrom, rTo)
      )
    ]);

    if (pErr || dErr) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(pErr || dErr, 'Failed to load Pigmy register') },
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
    const filteredByPlaceAndSearch = visiblePool.filter((pa: any) => {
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

    // Map collections for targetCollectionDate
    const collectedOnDateMap = new Map<string, number>();
    for (const dc of dateCols || []) {
      const prev = collectedOnDateMap.get(dc.pigmy_account_id) || 0;
      collectedOnDateMap.set(dc.pigmy_account_id, roundInr(prev + Number(dc.amount || 0)));
    }

    let collectedCount = 0;
    let collectedAmountOnDate = 0;
    for (const pa of filteredByPlaceAndSearch) {
      const amt = collectedOnDateMap.get(pa.id);
      if (amt && amt > 0) {
        collectedCount++;
        collectedAmountOnDate = roundInr(collectedAmountOnDate + amt);
      }
    }
    const totalAccounts = filteredByPlaceAndSearch.length;
    const pendingCount = totalAccounts - collectedCount;

    // Apply Date Status filter
    const filteredAccounts =
      dateStatus === 'PENDING_ON_DATE'
        ? filteredByPlaceAndSearch.filter((pa: any) => !collectedOnDateMap.has(pa.id))
        : dateStatus === 'COLLECTED_ON_DATE'
          ? filteredByPlaceAndSearch.filter((pa: any) => collectedOnDateMap.has(pa.id))
          : filteredByPlaceAndSearch;

    const totalFiltered = filteredAccounts.length;
    const pagedAccounts = filteredAccounts.slice(from, to + 1);

    const dailyTotals: Record<number, number> = {};
    const collectionsByAccount = new Map<string, Record<number, number>>();

    if (includeMatrix) {
      for (let d = 1; d <= lastDay; d++) dailyTotals[d] = 0;
      const pigmyIds = pagedAccounts.map((pa: any) => pa.id).filter(Boolean);
      if (pigmyIds.length > 0) {
        const { data: collections, error: cErr } = await fetchAllRows((rFrom, rTo) =>
          supabase
            .from('pigmy_collections')
            .select('id, pigmy_account_id, collection_date, amount')
            .in('pigmy_account_id', pigmyIds)
            .gte('collection_date', startDate)
            .lte('collection_date', endDate)
            .order('collection_date', { ascending: true })
            .order('id', { ascending: true })
            .range(rFrom, rTo)
        );

        if (cErr) {
          return NextResponse.json(
            { success: false, message: cErr.message || 'Failed to load Pigmy collections' },
            { status: 500, headers: NO_CACHE }
          );
        }

        for (const col of collections || []) {
          const day = Number(String(col.collection_date).split('-')[2]);
          const amt = Number(col.amount || 0);
          if (!collectionsByAccount.has(col.pigmy_account_id)) {
            collectionsByAccount.set(col.pigmy_account_id, {});
          }
          const map = collectionsByAccount.get(col.pigmy_account_id)!;
          map[day] = roundInr((map[day] || 0) + amt);
          dailyTotals[day] = roundInr((dailyTotals[day] || 0) + amt);
        }
      }
    }

    let grandMonthTotal = 0;
    const matrix = pagedAccounts.map((pa: any, idx: number) => {
      const days = collectionsByAccount.get(pa.id) || {};
      const monthTotal = roundInr(Object.values(days).reduce((acc, v) => acc + v, 0));
      grandMonthTotal = roundInr(grandMonthTotal + monthTotal);
      const isTest = isTestRecord(pa.accounts) || isTestRecord(pa.accounts?.customers);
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
        collectedOnDate: collectedOnDateMap.get(pa.id) || 0,
        monthTotal,
        days
      };
    });

    return NextResponse.json(
      {
        success: true,
        month: monthParam,
        collectionDate: targetCollectionDate,
        daysInMonth: lastDay,
        places,
        mockModeEnabled: includeTest,
        summary: {
          totalAccounts,
          pendingCount,
          collectedCount,
          collectedAmountOnDate
        },
        matrix,
        dailyTotals,
        grandMonthTotal,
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
      const perms = await getProductPermissions(supabase);
      const permCheck = checkProductPermission('PIGMY', perms);
      if (!permCheck.allowed) {
        return NextResponse.json({ success: false, message: permCheck.message }, { status: 403, headers: NO_CACHE_HEADERS });
      }
      const parsed = CreatePigmyAccountSchema.safeParse(body.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json({ success: false, message: `${issue?.path?.join('.')}: ${issue?.message}` }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      const p = parsed.data;
      const { data: targetAcc, error: targetAccErr } = await supabase
        .from('accounts')
        .select('id, status, branch_code')
        .eq('id', p.accountId)
        .maybeSingle();
      if (targetAccErr || !targetAcc) {
        return NextResponse.json({ success: false, message: 'Target member account not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (targetAcc.status !== 'ACTIVE') {
        return NextResponse.json({ success: false, message: `Account is ${targetAcc.status}; Pigmy requires an ACTIVE account.` }, { status: 409, headers: NO_CACHE_HEADERS });
      }
      if (auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode && targetAcc.branch_code && targetAcc.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch Pigmy activation is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }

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

      if (error) return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Failed to activate Pigmy account') }, { status: 500, headers: NO_CACHE_HEADERS });
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'PIGMY_ACCOUNT_CREATED',
        entityType: 'PIGMY_ACCOUNT',
        entityId: data.id,
        payloadAfter: { accountId: p.accountId, expectedDailyAmount: p.expectedDailyAmount, tenureMonths: p.tenureMonths, roiPercent: p.roiPercent },
        details: `Pigmy account ${data.id} activated (₹${p.expectedDailyAmount}/day, ${p.tenureMonths} months)`
      });
      return NextResponse.json({ success: true, pigmyAccount: data, message: 'Pigmy account activated.' }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'RECORD_COLLECTION') {
      const parsed = RecordPigmyCollectionSchema.safeParse(body.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json({ success: false, message: `${issue?.path?.join('.')}: ${issue?.message}` }, { status: 400 });
      }

      const p = parsed.data;
      const todayStr = getIstToday();
      if (p.collectionDate > todayStr) {
        return NextResponse.json(
          { success: false, message: 'Collection date cannot be in the future. Backfill past dates or use today.' },
          { status: 400, headers: NO_CACHE }
        );
      }

      const agentUuid = auth.session.userId;
      if (!Number.isFinite(p.amount) || p.amount <= 0) {
        return NextResponse.json({ success: false, message: 'Collection amount must be greater than ₹0.' }, { status: 400, headers: NO_CACHE });
      }
      const cashEval = await ComplianceEvaluator.evaluate(supabase, 'SEC_269SS_269T_CASH_LIMIT', {
        entityType: 'PIGMY_COLLECTION',
        entityId: p.pigmyAccountId,
        paymentMode: p.paymentMode,
        amount: p.amount
      });
      if (cashEval.blocked) {
        return NextResponse.json({ success: false, message: cashEval.message }, { status: 400, headers: NO_CACHE });
      }
      const { data: targetPa } = await supabase
        .from('pigmy_accounts')
        .select('id, account_id, closed_date, accounts ( account_number, legacy_account_number, status )')
        .eq('id', p.pigmyAccountId)
        .maybeSingle();

      if (!targetPa) {
        return NextResponse.json({ success: false, message: 'Pigmy account not found' }, { status: 404, headers: NO_CACHE });
      }
      if (targetPa.closed_date || (targetPa as any)?.accounts?.status === 'CLOSED') {
        return NextResponse.json({ success: false, message: 'Cannot record collection on a closed Pigmy account.' }, { status: 409, headers: NO_CACHE });
      }

      const isTestTarget = isTestRecord((targetPa as any)?.accounts);
      const receiptPrefix = isTestTarget ? `${TEST_RCPT_PREFIX}PGM` : 'PGM';
      const receiptNumber = `${receiptPrefix}-${Date.now()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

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
            if (existingCol.pigmy_account_id !== p.pigmyAccountId || Math.abs(Number(existingCol.amount) - p.amount) >= 0.01) {
              return NextResponse.json(
                { success: false, message: 'Idempotency conflict: offlineClientId belongs to another Pigmy account or amount.' },
                { status: 409, headers: NO_CACHE_HEADERS }
              );
            }
            return NextResponse.json({
              success: true,
              idempotentReplay: true,
              collection: existingCol,
              message: `Collection already synced (Receipt #${existingCol.receipt_number}).`
            }, { headers: NO_CACHE_HEADERS });
          }
        }
        return NextResponse.json({ success: false, message: colErr.message }, { status: 500, headers: NO_CACHE_HEADERS });
      }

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
          .update({ total_deposited: nextTotal.toFixed(2), updated_at: new Date().toISOString() })
          .eq('id', p.pigmyAccountId)
          .eq('total_deposited', pa.total_deposited)
          .is('closed_date', null)
          .select('id')
          .maybeSingle();
        if (updatedPa) {
          updatedTotal = nextTotal;
          break;
        }
      }

      if (updatedTotal === null) {
        await supabase.from('pigmy_collections').delete().eq('id', col.id);
        return NextResponse.json(
          { success: false, message: 'High concurrent activity on this account. Please tap Collect again.' },
          { status: 409, headers: NO_CACHE }
        );
      }

      if (!isTestTarget) {
        const glRes = await postBalancedGlBatch(supabase, {
          sourceModule: 'PIGMY_COLLECTION',
          sourceEntityId: (targetPa as any)?.accounts?.account_number || p.pigmyAccountId,
          narration: `Pigmy collection ${receiptNumber} (${p.paymentMode})`,
          postedByUserId: auth.session.userId,
          legs: [
            { glCode: p.paymentMode === 'CASH' ? '1001' : '1002', entryType: 'DEBIT', amount: p.amount, narration: `Pigmy ${p.paymentMode} receipt ${receiptNumber}` },
            { glCode: '2003', entryType: 'CREDIT', amount: p.amount, narration: `Pigmy daily deposit liability ${receiptNumber}` }
          ]
        });
        if (!glRes.ok) {
          await supabase.from('pigmy_collections').delete().eq('id', col.id);
          await supabase
            .from('pigmy_accounts')
            .update({ total_deposited: roundInr(updatedTotal - p.amount).toFixed(2) })
            .eq('id', p.pigmyAccountId)
            .eq('total_deposited', updatedTotal.toFixed(2));
          return NextResponse.json(
            { success: false, message: `GL batch posting failed (${glRes.error}); Pigmy collection rolled back.` },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }

        // Sync parent account balance & ledger transaction for non-test records
        const parentAccountId = (targetPa as any)?.account_id;
        if (parentAccountId) {
          const { data: parentAcc } = await supabase
            .from('accounts')
            .select('id, current_balance')
            .eq('id', parentAccountId)
            .maybeSingle();
          if (parentAcc) {
            const newAccBal = roundInr(Number(parentAcc.current_balance || 0) + p.amount).toFixed(2);
            await supabase
              .from('accounts')
              .update({ current_balance: newAccBal })
              .eq('id', parentAcc.id)
              .eq('current_balance', parentAcc.current_balance);
            await supabase.from('transactions').insert({
              account_id: parentAcc.id,
              txn_ref_number: receiptNumber,
              txn_type: 'CREDIT',
              mode: p.paymentMode,
              amount: p.amount.toFixed(2),
              balance_after: newAccBal,
              notes: `Pigmy collection for ${p.collectionDate} (${receiptNumber})`
            });
          }
        }
      }

      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'PIGMY_COLLECTION_RECORDED',
        entityType: 'PIGMY_COLLECTION',
        entityId: receiptNumber,
        payloadAfter: { pigmyAccountId: p.pigmyAccountId, collectionDate: p.collectionDate, amount: p.amount, paymentMode: p.paymentMode, newTotalDeposited: updatedTotal },
        details: `Pigmy collection ₹${p.amount.toLocaleString('en-IN')} recorded for ${p.collectionDate} (${receiptNumber})`
      });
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
        .is('verified_by_manager_id', null)
        .select()
        .maybeSingle();

      if (error) return NextResponse.json({ success: false, message: sanitizeDbError(error, 'Verification failed') }, { status: 500 });
      if (!updated) return NextResponse.json({ success: false, message: `Receipt #${existing.receipt_number} is already verified.` }, { status: 409 });
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'PIGMY_EOD_VERIFIED',
        entityType: 'PIGMY_COLLECTION',
        entityId: existing.receipt_number,
        payloadAfter: { collectionId, verifiedBy: managerUuid },
        details: `Pigmy EOD receipt #${existing.receipt_number} verified`
      });
      return NextResponse.json({ success: true, collection: updated, message: `Receipt #${existing.receipt_number} verified.` });
    }

    return NextResponse.json({ success: false, message: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/pigmy POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Pigmy operation failed' }, { status: 500 });
  }
}
