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
    const totalDebit = input.legs.filter((l) => l.entryType === 'DEBIT').reduce((s, l) => s + l.amount, 0);
    const totalCredit = input.legs.filter((l) => l.entryType === 'CREDIT').reduce((s, l) => s + l.amount, 0);
    if (input.legs.length < 2 || Math.abs(totalDebit - totalCredit) >= 0.01) {
      return { ok: false, error: 'Unbalanced GL batch' };
    }

    const codes = Array.from(new Set(input.legs.map((l) => l.glCode)));
    const { data: glRows } = await supabase.from('gl_accounts').select('id, gl_code').in('gl_code', codes);
    const codeToId = new Map<string, string>((glRows || []).map((r: any) => [r.gl_code, r.id]));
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

    const linesPayload = input.legs.map((l) => ({
      batch_id: batch.id,
      gl_account_id: codeToId.get(l.glCode)!,
      gl_code: l.glCode,
      entry_type: l.entryType,
      amount: Number(l.amount.toFixed(2)),
      fee_component: l.feeComponent || null,
      narration: l.narration || input.narration
    }));
    const { error: lErr } = await supabase.from('gl_journal_lines').insert(linesPayload);
    if (lErr) return { ok: false, error: lErr.message };

    return { ok: true, batchRef };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'GL batch error' };
  }
}
