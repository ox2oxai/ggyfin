import { parseCBSAccountSerial, parseCustomerCifSerial } from '@nbfc/shared';

export async function getCbsSeedConfig(supabase: any): Promise<{ bankCode: string; seedAccountSerial: number; seedCifSerial: number }> {
  try {
    const { data } = await supabase
      .from('audit_logs')
      .select('payload_after')
      .eq('action', 'CBS_NUMBERING_SEED_UPDATED')
      .order('created_at', { ascending: false })
      .limit(1);
    const p = (data?.[0]?.payload_after && typeof data[0].payload_after === 'object' ? data[0].payload_after : {}) as any;
    return {
      bankCode: typeof p.cbsBankCode === 'string' && /^\d{4}$/.test(p.cbsBankCode) ? p.cbsBankCode : '1084',
      seedAccountSerial: Number.isFinite(Number(p.cbsSeedAccountSerial)) && Number(p.cbsSeedAccountSerial) >= 1 ? Math.floor(Number(p.cbsSeedAccountSerial)) : 1001,
      seedCifSerial: Number.isFinite(Number(p.cbsSeedCifSerial)) && Number(p.cbsSeedCifSerial) >= 1 ? Math.floor(Number(p.cbsSeedCifSerial)) : 100001
    };
  } catch {
    return { bankCode: '1084', seedAccountSerial: 1001, seedCifSerial: 100001 };
  }
}

export async function getNextCbsAccountSerial(supabase: any, seedAccountSerial: number): Promise<number> {
  const { data: rpcSeq, error: rpcErr } = await supabase.rpc('next_cbs_account_serial');
  let maxSerial = seedAccountSerial - 1;
  const { data: recent } = await supabase.from('accounts').select('account_number').order('created_at', { ascending: false }).limit(200);
  for (const r of recent || []) {
    const parsed = parseCBSAccountSerial(r.account_number);
    if (parsed !== null && parsed > maxSerial) maxSerial = parsed;
  }
  const rpcVal = !rpcErr && typeof rpcSeq === 'number' && rpcSeq > 0 ? rpcSeq : 0;
  return Math.max(seedAccountSerial, maxSerial + 1, rpcVal);
}

export async function getNextCbsCifSerial(supabase: any, seedCifSerial: number): Promise<number> {
  const { data: rpcSeq, error: rpcErr } = await supabase.rpc('next_cbs_cif_serial');
  let maxSerial = seedCifSerial - 1;
  const { data: recent } = await supabase.from('customers').select('cif_number').order('created_at', { ascending: false }).limit(200);
  for (const r of recent || []) {
    const parsed = parseCustomerCifSerial(r.cif_number);
    if (parsed !== null && parsed > maxSerial) maxSerial = parsed;
  }
  const rpcVal = !rpcErr && typeof rpcSeq === 'number' && rpcSeq > 0 ? rpcSeq : 0;
  return Math.max(seedCifSerial, maxSerial + 1, rpcVal);
}
