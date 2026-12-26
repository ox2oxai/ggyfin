import type { SupabaseClient } from '@supabase/supabase-js';

export interface ProductPermissions {
  enableSavingsAccounts: boolean;
  enableFixedDeposits: boolean;
  enableRecurringDeposits: boolean;
}

export const DEFAULT_PRODUCT_PERMISSIONS: ProductPermissions = {
  enableSavingsAccounts: false,
  enableFixedDeposits: false,
  enableRecurringDeposits: false
};

/** Reads IT-Admin configured regulatory product permissions (all deposit products default to false). */
export async function getProductPermissions(supabase: SupabaseClient): Promise<ProductPermissions> {
  try {
    const { data } = await supabase
      .from('audit_logs')
      .select('payload_after')
      .eq('action', 'PRODUCT_PERMISSIONS_UPDATED')
      .order('created_at', { ascending: false })
      .limit(1);
    const meta = (data?.[0]?.payload_after && typeof data[0].payload_after === 'object' ? data[0].payload_after : {}) as Record<string, unknown>;
    return {
      enableSavingsAccounts: meta.enableSavingsAccounts === true,
      enableFixedDeposits: meta.enableFixedDeposits === true,
      enableRecurringDeposits: meta.enableRecurringDeposits === true
    };
  } catch {
    return { ...DEFAULT_PRODUCT_PERMISSIONS };
  }
}

export function checkProductPermission(
  kind: 'SAVINGS' | 'FD' | 'RD' | string,
  perms: ProductPermissions
): { allowed: boolean; message?: string } {
  const upper = String(kind || '').toUpperCase();
  if (upper === 'SAVINGS' && !perms.enableSavingsAccounts) {
    return {
      allowed: false,
      message:
        'Product Not Permitted (Regulatory Mode): Savings Accounts are disabled for Money Lending / NBFC-ND operations under RBI Act Sec 45S & BUDS Act 2019. A System/IT Admin can enable this in IT Admin if legally licensed.'
    };
  }
  if (upper === 'FD' && !perms.enableFixedDeposits) {
    return {
      allowed: false,
      message:
        'Product Not Permitted (Regulatory Mode): Fixed Deposits (FD) are disabled for Money Lending / NBFC-ND operations under RBI Act Sec 45S & BUDS Act 2019. A System/IT Admin can enable this in IT Admin once RBI NBFC-D licensed.'
    };
  }
  if (upper === 'RD' && !perms.enableRecurringDeposits) {
    return {
      allowed: false,
      message:
        'Product Not Permitted (Regulatory Mode): Recurring Deposits (RD) are disabled for Money Lending / NBFC-ND operations under RBI Act Sec 45S & BUDS Act 2019. A System/IT Admin can enable this in IT Admin once RBI NBFC-D licensed.'
    };
  }
  return { allowed: true };
}
