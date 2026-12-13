import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { roundInr } from '@nbfc/shared';

export const dynamic = 'force-dynamic';

const DEFAULT_COA = [
  { gl_code: '1001', gl_name: 'Cash in Hand (Branch Vault)', gl_category: 'ASSET' },
  { gl_code: '1002', gl_name: 'Bank Current Account (Operating)', gl_category: 'ASSET' },
  { gl_code: '1101', gl_name: 'Micro-Loan Portfolio Principal', gl_category: 'ASSET' },
  { gl_code: '2001', gl_name: 'Fixed Deposits (FD) Liability', gl_category: 'LIABILITY' },
  { gl_code: '2002', gl_name: 'Recurring Deposits (RD) Liability', gl_category: 'LIABILITY' },
  { gl_code: '2003', gl_name: 'Pigmy Daily Deposits Liability', gl_category: 'LIABILITY' },
  { gl_code: '4001', gl_name: 'Loan Interest & Processing Fee Income', gl_category: 'INCOME' },
  { gl_code: '5001', gl_name: 'Deposit Interest Expense (FD/RD/Pigmy)', gl_category: 'EXPENSE' }
];

export async function GET() {
  try {
    const supabase = getSupabaseAdminClient();
    const [{ data: accounts, error: aErr }, { data: entries, error: eErr }] = await Promise.all([
      supabase.from('gl_accounts').select('*').order('gl_code', { ascending: true }),
      supabase.from('gl_journal_entries').select('*, gl_accounts(gl_code, gl_name)').order('posted_at', { ascending: false }).limit(100)
    ]);

    if (aErr || eErr) {
      return NextResponse.json({ success: false, message: aErr?.message || eErr?.message }, { status: 500 });
    }

    let totalDebits = 0;
    let totalCredits = 0;
    for (const e of entries || []) {
      if (e.entry_type === 'DEBIT') totalDebits = roundInr(totalDebits + Number(e.amount || 0));
      if (e.entry_type === 'CREDIT') totalCredits = roundInr(totalCredits + Number(e.amount || 0));
    }

    return NextResponse.json({
      success: true,
      glAccounts: accounts || [],
      journalEntries: entries || [],
      trialBalance: {
        totalDebits,
        totalCredits,
        isBalanced: Math.abs(totalDebits - totalCredits) < 0.01
      }
    });
  } catch (err: any) {
    console.error('[API /api/gl GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load General Ledger' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const action = body.action || 'POST_BALANCED_JOURNAL';
    const supabase = getSupabaseAdminClient();

    if (action === 'SEED_DEFAULT_COA') {
      const { error } = await supabase.from('gl_accounts').upsert(DEFAULT_COA, { onConflict: 'gl_code' });
      if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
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
        if (!leg.glAccountId || !leg.amount || leg.amount <= 0) {
          return NextResponse.json({ success: false, message: 'All journal legs require valid GL account and positive amount.' }, { status: 400 });
        }
        if (leg.entryType === 'DEBIT') debits = roundInr(debits + Number(leg.amount));
        else if (leg.entryType === 'CREDIT') credits = roundInr(credits + Number(leg.amount));
        else return NextResponse.json({ success: false, message: 'entryType must be DEBIT or CREDIT' }, { status: 400 });
      }

      if (Math.abs(debits - credits) > 0.001) {
        return NextResponse.json(
          { success: false, message: `Double-Entry Violation: Total Debits (₹${debits}) != Total Credits (₹${credits}).` },
          { status: 400 }
        );
      }

      const rows = legs.map((l) => ({
        transaction_id: body.transactionId || null,
        gl_account_id: l.glAccountId,
        entry_type: l.entryType,
        amount: l.amount,
        narration: l.narration || 'CBS Journal Entry'
      }));

      const { data, error } = await supabase.from('gl_journal_entries').insert(rows).select();
      if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });

      return NextResponse.json({ success: true, entries: data, message: `Balanced journal posted (₹${debits.toLocaleString('en-IN')}).` });
    }

    return NextResponse.json({ success: false, message: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/gl POST] Error:', err);
    return NextResponse.json({ success: false, message: 'GL operation failed' }, { status: 500 });
  }
}
