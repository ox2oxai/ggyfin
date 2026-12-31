import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface GlBatchLeg {
  glCode: string;
  entryType: 'DEBIT' | 'CREDIT';
  amount: number;
  feeComponent?: string;
  narration?: string;
}

/**
 * Posts an immutable balanced batch to gl_journal_batches + gl_journal_lines
 * so vw_ka_ml_form5_debtor_ledger and deferred balance triggers stay in sync.
 */
const STANDARD_COA_DEFAULTS: Record<string, { gl_name: string; gl_category: string }> = {
  '1001': { gl_name: 'Cash in Hand (Branch Vault)', gl_category: 'ASSET' },
  '1002': { gl_name: 'Bank Current Account (Operating)', gl_category: 'ASSET' },
  '1090': { gl_name: 'Unreconciled Bank Suspense (24h SLA)', gl_category: 'LIABILITY' },
  '1101': { gl_name: 'Micro-Loan Portfolio Principal', gl_category: 'ASSET' },
  '1102': { gl_name: 'Interest Receivable (Accrued)', gl_category: 'ASSET' },
  '2001': { gl_name: 'Fixed Deposits (FD) Liability', gl_category: 'LIABILITY' },
  '2002': { gl_name: 'Recurring Deposits (RD) Liability', gl_category: 'LIABILITY' },
  '2003': { gl_name: 'Pigmy Daily Deposits Liability', gl_category: 'LIABILITY' },
  '2101': { gl_name: 'Passive Partner Capital & Unsecured Loan Liability', gl_category: 'LIABILITY' },
  '2201': { gl_name: 'TDS Payable (Sec 194A Interest / Sec 194 Dividend)', gl_category: 'LIABILITY' },
  '3001': { gl_name: 'Partner Equity Capital (NOF Eligible)', gl_category: 'EQUITY' },
  '4001': { gl_name: 'Loan Interest & Processing Fee Income', gl_category: 'INCOME' },
  '4002': { gl_name: 'Flat Delayed Penal Charge Income (Non-Compounding)', gl_category: 'INCOME' },
  '5001': { gl_name: 'Deposit Interest Expense (FD/RD/Pigmy)', gl_category: 'EXPENSE' },
  '5002': { gl_name: 'Partner Interest & Dividend Distribution Expense', gl_category: 'EXPENSE' },
  '5101': { gl_name: 'Software & Cloud Operating Expense (NOF-Safe OPEX)', gl_category: 'EXPENSE' }
};

export async function postBalancedGlBatch(
  supabase: SupabaseClient,
  input: {
    sourceModule: string;
    sourceEntityId: string;
    narration: string;
    postedByUserId?: string | null;
    isOpexSoftware?: boolean;
    legs: GlBatchLeg[];
  }
): Promise<{ ok: boolean; batchRef?: string; error?: string }> {
  try {
    if (input.legs.length < 2 || input.legs.some((l) => !Number.isFinite(l.amount) || l.amount <= 0)) {
      return { ok: false, error: 'All GL batch legs must have positive finite amounts' };
    }
    const roundedLegs = input.legs.map((l) => ({ ...l, roundedAmount: Number(l.amount.toFixed(2)) }));
    const totalDebit = roundedLegs.filter((l) => l.entryType === 'DEBIT').reduce((s, l) => s + l.roundedAmount, 0);
    const totalCredit = roundedLegs.filter((l) => l.entryType === 'CREDIT').reduce((s, l) => s + l.roundedAmount, 0);
    if (Math.abs(totalDebit - totalCredit) >= 0.01) {
      return { ok: false, error: 'Unbalanced GL batch' };
    }

    const codes = Array.from(new Set(roundedLegs.map((l) => l.glCode)));
    let { data: glRows, error: glSelectErr } = await supabase.from('gl_accounts').select('id, gl_code').in('gl_code', codes);
    if (glSelectErr) return { ok: false, error: glSelectErr.message };
    let codeToId = new Map<string, string>((glRows || []).map((r: any) => [r.gl_code, r.id]));

    const missingCodes = codes.filter((c) => !codeToId.has(c) && STANDARD_COA_DEFAULTS[c]);
    if (missingCodes.length > 0) {
      const { error: upsertErr } = await supabase
        .from('gl_accounts')
        .upsert(
          missingCodes.map((c) => ({ gl_code: c, ...STANDARD_COA_DEFAULTS[c] })),
          { onConflict: 'gl_code' }
        );
      if (upsertErr) return { ok: false, error: upsertErr.message };
      const refetch = await supabase.from('gl_accounts').select('id, gl_code').in('gl_code', codes);
      if (refetch.error) return { ok: false, error: refetch.error.message };
      glRows = refetch.data;
      codeToId = new Map<string, string>((glRows || []).map((r: any) => [r.gl_code, r.id]));
    }

    if (codes.some((c) => !codeToId.has(c))) {
      return { ok: false, error: 'GL COA not seeded for one or more codes' };
    }

    const batchRef = `GLB-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
    const { data: batch, error: bErr } = await supabase
      .from('gl_journal_batches')
      .insert({
        batch_ref: batchRef,
        source_module: input.sourceModule,
        source_entity_id: input.sourceEntityId,
        narration: input.narration,
        is_opex_software: Boolean(input.isOpexSoftware),
        posted_by_user_id: input.postedByUserId || null
      })
      .select('id')
      .single();
    if (bErr || !batch) return { ok: false, error: bErr?.message || 'GL batch insert failed' };

    const linesPayload = roundedLegs.map((l) => ({
      batch_id: batch.id,
      gl_account_id: codeToId.get(l.glCode)!,
      gl_code: l.glCode,
      entry_type: l.entryType,
      amount: l.roundedAmount,
      fee_component: l.feeComponent || null,
      narration: l.narration || input.narration
    }));
    const { error: lErr } = await supabase.from('gl_journal_lines').insert(linesPayload);
    if (lErr) {
      const { error: rbErr } = await supabase.from('gl_journal_batches').delete().eq('id', batch.id);
      if (rbErr) console.error('[gl-poster] Batch rollback delete failed:', rbErr.message);
      return { ok: false, error: lErr.message };
    }

    return { ok: true, batchRef };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'GL batch error' };
  }
}
