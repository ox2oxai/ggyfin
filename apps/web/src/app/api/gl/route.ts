import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { roundInr } from '@nbfc/shared';
import { fetchAllRows, writeServerAuditLog, sanitizeDbError, NO_CACHE_HEADERS } from '../../../lib/api-utils';
import { postBalancedGlBatch } from '../../../lib/gl-poster';

export const dynamic = 'force-dynamic';

const DEFAULT_COA = [
  { gl_code: '1001', gl_name: 'Cash in Hand (Branch Vault)', gl_category: 'ASSET' },
  { gl_code: '1002', gl_name: 'Bank Current Account (Operating)', gl_category: 'ASSET' },
  { gl_code: '1090', gl_name: 'Unreconciled Bank Suspense (24h SLA)', gl_category: 'LIABILITY' },
  { gl_code: '1101', gl_name: 'Micro-Loan Portfolio Principal', gl_category: 'ASSET' },
  { gl_code: '1102', gl_name: 'Interest Receivable (Accrued)', gl_category: 'ASSET' },
  { gl_code: '2001', gl_name: 'Fixed Deposits (FD) Liability', gl_category: 'LIABILITY' },
  { gl_code: '2002', gl_name: 'Recurring Deposits (RD) Liability', gl_category: 'LIABILITY' },
  { gl_code: '2003', gl_name: 'Pigmy Daily Deposits Liability', gl_category: 'LIABILITY' },
  { gl_code: '2101', gl_name: 'Passive Partner Capital & Unsecured Loan Liability', gl_category: 'LIABILITY' },
  { gl_code: '2201', gl_name: 'TDS Payable (Sec 194A Interest / Sec 194 Dividend)', gl_category: 'LIABILITY' },
  { gl_code: '3001', gl_name: 'Partner Equity Capital (NOF Eligible)', gl_category: 'EQUITY' },
  { gl_code: '4001', gl_name: 'Loan Interest & Processing Fee Income', gl_category: 'INCOME' },
  { gl_code: '4002', gl_name: 'Flat Delayed Penal Charge Income (Non-Compounding)', gl_category: 'INCOME' },
  { gl_code: '5001', gl_name: 'Deposit Interest Expense (FD/RD/Pigmy)', gl_category: 'EXPENSE' },
  { gl_code: '5002', gl_name: 'Partner Interest & Dividend Distribution Expense', gl_category: 'EXPENSE' },
  { gl_code: '5101', gl_name: 'Software & Cloud Operating Expense (NOF-Safe OPEX)', gl_category: 'EXPENSE' }
];

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN', 'BRANCH_MANAGER', 'AUTHORIZER']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { page, pageSize, from, to } = parsePaginationParams(request);
    const [{ data: accounts, error: aErr }, { data: entries, count: entryCount, error: eErr }, sumsResult, { data: batches, error: bErr }, batchLinesSums] =
      await Promise.all([
        supabase.from('gl_accounts').select('*').order('gl_code', { ascending: true }),
        supabase
          .from('gl_journal_entries')
          .select('*, gl_accounts(gl_code, gl_name)', { count: 'exact' })
          .order('posted_at', { ascending: false })
          .range(from, to),
        fetchAllRows((rFrom, rTo) => supabase.from('gl_journal_entries').select('entry_type, amount').order('id', { ascending: true }).range(rFrom, rTo)),
        supabase.from('gl_journal_batches').select('*, gl_journal_lines(id, gl_code, entry_type, amount, fee_component, narration)').order('posted_at', { ascending: false }).limit(25),
        fetchAllRows((rFrom, rTo) => supabase.from('gl_journal_lines').select('entry_type, amount').order('id', { ascending: true }).range(rFrom, rTo))
      ]);

    const allLedgerSums = sumsResult.data;
    const sErr = sumsResult.error;
    if (aErr || eErr || sErr || bErr || batchLinesSums.error) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(aErr || eErr || sErr || bErr || batchLinesSums.error, 'Failed to load General Ledger') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    let totalDebits = 0;
    let totalCredits = 0;
    for (const e of allLedgerSums || []) {
      if (e.entry_type === 'DEBIT') totalDebits = roundInr(totalDebits + Number(e.amount || 0));
      if (e.entry_type === 'CREDIT') totalCredits = roundInr(totalCredits + Number(e.amount || 0));
    }

    let batchDebits = 0;
    let batchCredits = 0;
    for (const b of batchLinesSums.data || []) {
      if (b.entry_type === 'DEBIT') batchDebits = roundInr(batchDebits + Number(b.amount || 0));
      if (b.entry_type === 'CREDIT') batchCredits = roundInr(batchCredits + Number(b.amount || 0));
    }

    return NextResponse.json({
      success: true,
      glAccounts: accounts || [],
      journalEntries: entries || [],
      glBatches: batches || [],
      pagination: buildPaginationMeta(page, pageSize, entryCount ?? (entries || []).length),
      trialBalance: {
        totalDebits,
        totalCredits,
        isBalanced: Math.abs(totalDebits - totalCredits) < 0.01,
        truncated: Boolean(sumsResult.truncated)
      },
      subLedgerTrialBalance: {
        totalDebits: batchDebits,
        totalCredits: batchCredits,
        isBalanced: Math.abs(batchDebits - batchCredits) < 0.01,
        truncated: Boolean(batchLinesSums.truncated)
      }
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/gl GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load General Ledger' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN', 'BRANCH_MANAGER']);
    if (auth.errorResponse) return auth.errorResponse;
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const action = body?.action || 'POST_BALANCED_JOURNAL';
    const supabase = getSupabaseAdminClient();

    if (action === 'SEED_DEFAULT_COA') {
      const { error } = await supabase.from('gl_accounts').upsert(DEFAULT_COA, { onConflict: 'gl_code' });
      if (error) return NextResponse.json({ success: false, message: sanitizeDbError(error, 'GL operation failed') }, { status: 500 });
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'GL_COA_SEEDED',
        entityType: 'GL_ACCOUNT',
        entityId: 'DEFAULT_COA',
        payloadAfter: { count: DEFAULT_COA.length },
        details: `Seeded ${DEFAULT_COA.length} default NBFC Chart of Accounts codes`
      });
      return NextResponse.json({ success: true, message: 'Default NBFC Chart of Accounts seeded.' });
    }

    if (action === 'POST_BALANCED_JOURNAL') {
      const legs: Array<{ glAccountId: string; entryType: 'DEBIT' | 'CREDIT'; amount: number; narration: string }> =
        Array.isArray(body.legs) ? body.legs : [];

      if (legs.length < 2) {
        return NextResponse.json({ success: false, message: 'Double-entry journal requires at least 2 legs.' }, { status: 400 });
      }

      let debits = 0;
      let credits = 0;
      for (const leg of legs) {
        const amt = Number(leg.amount);
        if (!leg.glAccountId || !Number.isFinite(amt) || amt <= 0) {
          return NextResponse.json(
            { success: false, message: 'All journal legs require valid GL account and finite positive amount.' },
            { status: 400 }
          );
        }
        if (leg.entryType === 'DEBIT') debits = roundInr(debits + amt);
        else if (leg.entryType === 'CREDIT') credits = roundInr(credits + amt);
        else return NextResponse.json({ success: false, message: 'entryType must be DEBIT or CREDIT' }, { status: 400 });
      }

      if (Math.abs(debits - credits) > 0.001) {
        return NextResponse.json(
          { success: false, message: `Double-Entry Violation: Total Debits (₹${debits}) != Total Credits (₹${credits}).` },
          { status: 400 }
        );
      }

      const glIds = Array.from(new Set(legs.map((l) => l.glAccountId)));
      const { data: glAccountRows, error: glLookupErr } = await supabase
        .from('gl_accounts')
        .select('id, gl_code')
        .in('id', glIds);
      if (glLookupErr) {
        return NextResponse.json({ success: false, message: sanitizeDbError(glLookupErr, 'GL account lookup failed') }, { status: 500 });
      }
      const idToCode = new Map<string, string>((glAccountRows || []).map((r: any) => [r.id, r.gl_code]));
      if (glIds.some((id) => !idToCode.has(id))) {
        return NextResponse.json({ success: false, message: 'One or more GL account IDs do not exist.' }, { status: 400 });
      }

      const rows = legs.map((l) => ({
        transaction_id: body.transactionId || null,
        gl_account_id: l.glAccountId,
        entry_type: l.entryType,
        amount: Number(l.amount),
        narration: l.narration || 'CBS Manual Journal Entry',
        posted_by_user_id: auth.session.userId || null
      }));

      const { data, error } = await supabase.from('gl_journal_entries').insert(rows).select();
      if (error) return NextResponse.json({ success: false, message: sanitizeDbError(error, 'GL operation failed') }, { status: 500 });

      const appliedAdjustments: Array<{ glAccountId: string; delta: number }> = [];
      const rollbackEntriesAndBalances = async () => {
        for (const adj of appliedAdjustments) {
          for (let attempt = 0; attempt < 5; attempt++) {
            const { data: curGl } = await supabase.from('gl_accounts').select('current_balance').eq('id', adj.glAccountId).single();
            if (!curGl) break;
            const { data: reverted } = await supabase
              .from('gl_accounts')
              .update({ current_balance: roundInr(Number(curGl.current_balance || 0) - adj.delta) })
              .eq('id', adj.glAccountId)
              .eq('current_balance', curGl.current_balance)
              .select('id')
              .maybeSingle();
            if (reverted) break;
          }
        }
        const insertedIds = (data || []).map((r: any) => r.id).filter(Boolean);
        if (insertedIds.length > 0) await supabase.from('gl_journal_entries').delete().in('id', insertedIds);
      };

      for (const leg of legs) {
        const amt = Number(leg.amount);
        let applied = false;
        for (let attempt = 0; attempt < 5; attempt++) {
          const { data: glAcc } = await supabase.from('gl_accounts').select('gl_category, current_balance').eq('id', leg.glAccountId).single();
          if (!glAcc) break;
          const isDebitNormal = glAcc.gl_category === 'ASSET' || glAcc.gl_category === 'EXPENSE';
          const delta = isDebitNormal ? (leg.entryType === 'DEBIT' ? amt : -amt) : (leg.entryType === 'CREDIT' ? amt : -amt);
          const nextBal = roundInr(Number(glAcc.current_balance || 0) + delta);
          const { data: updatedGl } = await supabase.from('gl_accounts').update({ current_balance: nextBal }).eq('id', leg.glAccountId).eq('current_balance', glAcc.current_balance).select('id').maybeSingle();
          if (updatedGl) {
            applied = true;
            appliedAdjustments.push({ glAccountId: leg.glAccountId, delta });
            break;
          }
        }
        if (!applied) {
          await rollbackEntriesAndBalances();
          return NextResponse.json({ success: false, message: 'Concurrent GL account balance update conflict; journal entry rolled back.' }, { status: 409, headers: NO_CACHE_HEADERS });
        }
      }

      const batchRes = await postBalancedGlBatch(supabase, {
        sourceModule: String(body.sourceModule || 'MANUAL_JOURNAL'),
        sourceEntityId: String(body.sourceEntityId || body.transactionId || 'MANUAL'),
        narration: legs[0]?.narration || 'CBS Manual Journal Entry',
        postedByUserId: auth.session.userId || null,
        isOpexSoftware: Boolean(body.isOpexSoftware),
        legs: legs.map((l) => ({
          glCode: idToCode.get(l.glAccountId)!,
          entryType: l.entryType,
          amount: Number(l.amount),
          narration: l.narration || 'CBS Journal Entry'
        }))
      });
      if (!batchRes.ok) {
        await rollbackEntriesAndBalances();
        return NextResponse.json({ success: false, message: batchRes.error || 'Failed to post GL batch; journal entry rolled back.' }, { status: 400 });
      }
      await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'GL_JOURNAL_POSTED',
        entityType: 'GL_JOURNAL',
        entityId: data?.[0]?.id || 'JOURNAL',
        payloadAfter: { legCount: legs.length, totalAmount: debits, batchRef: batchRes.batchRef },
        details: `Balanced GL journal posted (₹${debits.toLocaleString('en-IN')}, ${legs.length} legs, Batch: ${batchRes.batchRef})`
      });

      return NextResponse.json({ success: true, entries: data, batchRef: batchRes.batchRef, message: `Balanced journal posted (₹${debits.toLocaleString('en-IN')}).` }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: false, message: 'Unsupported action' }, { status: 400, headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/gl POST] Error:', err);
    return NextResponse.json({ success: false, message: 'GL operation failed' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
