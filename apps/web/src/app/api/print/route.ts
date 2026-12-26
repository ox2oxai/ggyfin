import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { isTestRecord } from '@nbfc/shared';
import { escapePostgrestLike } from '../../../lib/server-auth';
import { writeServerAuditLog, fetchAllRows, NO_CACHE_HEADERS } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const NO_CACHE = NO_CACHE_HEADERS;

function sanitizeSearchToken(raw: string): string {
  return escapePostgrestLike(raw.replace(/[,()]/g, ' ').trim());
}

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;

    const supabase = getSupabaseAdminClient();
    const { searchParams } = new URL(request.url);
    const rawQ = (searchParams.get('q') || '').trim();
    const q = sanitizeSearchToken(rawQ);
    const accountIdParam = (searchParams.get('accountId') || '').trim();

    const [{ data: instConfig }, { data: branches }, { data: mockModeLogs }] = await Promise.all([
      supabase
        .from('institution_config')
        .select('organization_name, registration_number, head_office_address, phone, email')
        .eq('id', 'PRIMARY_CONFIG')
        .maybeSingle(),
      supabase.from('branches').select('sol_id, name, address, phone').order('sol_id', { ascending: true }).limit(10),
      supabase
        .from('audit_logs')
        .select('payload_after')
        .eq('action', 'PIGMY_MOCK_MODE_UPDATED')
        .order('created_at', { ascending: false })
        .limit(1)
    ]);

    const includeTest =
      Boolean((mockModeLogs?.[0]?.payload_after as any)?.enabled) ||
      q.toUpperCase().startsWith('TEST_');

    let matchedAccounts: any[] = [];

    if (accountIdParam && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountIdParam)) {
      const { data: acc } = await supabase
        .from('accounts')
        .select('*, customers (*)')
        .eq('id', accountIdParam)
        .maybeSingle();
      if (acc) matchedAccounts = [acc];
    } else if (q) {
      const [
        { data: accMatches },
        { data: custMatches },
        { data: fdMatches },
        { data: rdMatches }
      ] = await Promise.all([
        supabase
          .from('accounts')
          .select('*, customers (*)')
          .or(`account_number.ilike.%${q}%,legacy_account_number.ilike.%${q}%`)
          .limit(10),
        supabase
          .from('customers')
          .select('id')
          .or(`full_name.ilike.%${q}%,cif_number.ilike.%${q}%,phone.ilike.%${q}%`)
          .limit(10),
        supabase
          .from('fixed_deposits')
          .select('account_id')
          .ilike('fd_receipt_number', `%${q}%`)
          .limit(5),
        supabase
          .from('recurring_deposits')
          .select('account_id')
          .ilike('rd_certificate_number', `%${q}%`)
          .limit(5)
      ]);

      const extraAccountIds = new Set<string>();
      for (const fd of fdMatches || []) {
        if (fd.account_id) extraAccountIds.add(fd.account_id);
      }
      for (const rd of rdMatches || []) {
        if (rd.account_id) extraAccountIds.add(rd.account_id);
      }

      const custIds = (custMatches || []).map((c: any) => c.id).filter(Boolean);
      const extraPromises: PromiseLike<any>[] = [];
      if (custIds.length > 0) {
        extraPromises.push(supabase.from('accounts').select('*, customers (*)').in('customer_id', custIds).limit(15));
      }
      if (extraAccountIds.size > 0) {
        extraPromises.push(
          supabase.from('accounts').select('*, customers (*)').in('id', Array.from(extraAccountIds)).limit(10)
        );
      }
      const extraResults = await Promise.all(extraPromises);

      const seen = new Set<string>();
      const combined: any[] = [];
      for (const list of [accMatches || [], ...extraResults.map((r) => r.data || [])]) {
        for (const acc of list) {
          if (!acc?.id || seen.has(acc.id)) continue;
          seen.add(acc.id);
          combined.push(acc);
        }
      }
      matchedAccounts = combined;
    } else {
      const { data: recentAccs } = await supabase
        .from('accounts')
        .select('*, customers (*)')
        .order('created_at', { ascending: false })
        .limit(15);
      matchedAccounts = recentAccs || [];
    }

    const visibleMatches = matchedAccounts.filter((acc) => {
      const isTest = isTestRecord(acc) || isTestRecord(acc.customers);
      return includeTest || !isTest;
    });

    const selectedAccount = visibleMatches[0] || null;
    let fixedDeposits: any[] = [];
    let recurringDeposits: any[] = [];
    let pigmyAccount: any = null;
    let nominee: any = null;
    let ledgerEntries: any[] = [];

    if (selectedAccount) {
      const [{ data: fds }, { data: rds }, { data: pa }, { data: txns }, { data: nom }] = await Promise.all([
        supabase
          .from('fixed_deposits')
          .select('*')
          .eq('account_id', selectedAccount.id)
          .order('deposit_date', { ascending: false }),
        supabase
          .from('recurring_deposits')
          .select('*')
          .eq('account_id', selectedAccount.id)
          .order('opening_date', { ascending: false }),
        supabase
          .from('pigmy_accounts')
          .select('*')
          .eq('account_id', selectedAccount.id)
          .maybeSingle(),
        fetchAllRows((rFrom, rTo) =>
          supabase
            .from('transactions')
            .select('*')
            .eq('account_id', selectedAccount.id)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(rFrom, rTo)
        ),
        supabase.from('account_nominees').select('*').eq('account_id', selectedAccount.id).maybeSingle()
      ]);

      fixedDeposits = fds || [];
      recurringDeposits = rds || [];
      pigmyAccount = pa || null;
      nominee = nom || null;

      if (txns && txns.length > 0) {
        ledgerEntries = txns.map((t: any, idx: number) => {
          const typeUpper = String(t.txn_type || '').toUpperCase();
          const isDebit =
            typeUpper.includes('DEBIT') ||
            typeUpper.includes('WITHDRAW') ||
            typeUpper.includes('DISBURSE') ||
            typeUpper.includes('PAYOUT');
          const amt = Number(t.amount || 0);
          return {
            id: t.id,
            lineNumber: idx + 1,
            date: String(t.created_at || '').slice(0, 10),
            particulars: t.notes || t.txn_type || 'Account Entry',
            refNumber: t.txn_ref_number || t.id?.slice(0, 8)?.toUpperCase() || '-',
            debit: isDebit ? amt : 0,
            credit: isDebit ? 0 : amt,
            balanceAfter: Number(t.balance_after ?? 0),
            initials: 'SYS'
          };
        });
      } else if (pigmyAccount) {
        const { data: pCols } = await fetchAllRows((rFrom, rTo) =>
          supabase
            .from('pigmy_collections')
            .select('*')
            .eq('pigmy_account_id', pigmyAccount.id)
            .order('collection_date', { ascending: true })
            .order('created_at', { ascending: true })
            .range(rFrom, rTo)
        );

        let running = 0;
        ledgerEntries = (pCols || []).map((c: any, idx: number) => {
          const amt = Number(c.amount || 0);
          running += amt;
          return {
            id: c.id,
            lineNumber: idx + 1,
            date: c.collection_date,
            particulars: `Pigmy Deposit (${c.payment_mode || 'CASH'})`,
            refNumber: c.receipt_number || '-',
            debit: 0,
            credit: amt,
            balanceAfter: running,
            initials: 'FO'
          };
        });
      }
    }

    const branchMatch =
      (branches || []).find((b: any) => b.sol_id === selectedAccount?.branch_code) ||
      (branches || [])[0] || {
        sol_id: '2020',
        name: 'DHAVALESHWAR - 587312',
        address: 'Dhavaleshwar, Karnataka - 587312',
        phone: '+91 8350 000000'
      };

    return NextResponse.json(
      {
        success: true,
        institution: instConfig || {
          organization_name: 'GGY FINANCE',
          registration_number: 'NBFC / KARNATAKA REG',
          head_office_address: 'Dhavaleshwar - 587312, Karnataka'
        },
        branch: branchMatch,
        matches: visibleMatches.map((acc: any) => ({
          id: acc.id,
          accountNumber: acc.account_number,
          legacyAccountNumber: acc.legacy_account_number,
          accountType: acc.account_type,
          schemeCode: acc.scheme_code,
          status: acc.status,
          currentBalance: Number(acc.current_balance || 0),
          customerName: acc.customers?.full_name || 'Member',
          cifNumber: acc.customers?.cif_number || '-',
          phone: acc.customers?.phone || '-'
        })),
        selectedAccount,
        fixedDeposits,
        recurringDeposits,
        pigmyAccount,
        nominee,
        ledgerEntries
      },
      { headers: NO_CACHE }
    );
  } catch (err: any) {
    console.error('[API /api/print GET] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load print data' }, { status: 500, headers: NO_CACHE });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['BRANCH_MANAGER', 'AUTHORIZER', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const printType = String(body?.printType || '').toUpperCase();
    const entityId = String(body?.entityId || '').trim();
    const accountNumber = String(body?.accountNumber || '').trim();

    if (!['RECEIPT', 'PASSBOOK'].includes(printType) || !entityId) {
      return NextResponse.json({ success: false, message: 'Valid printType and entityId required' }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    const supabase = getSupabaseAdminClient();
    if (accountNumber && auth.session.role !== 'SYSTEM_ADMIN' && auth.session.branchCode) {
      const { data: accBranch } = await supabase
        .from('accounts')
        .select('branch_code')
        .eq('account_number', accountNumber)
        .maybeSingle();
      if (accBranch?.branch_code && accBranch.branch_code !== auth.session.branchCode) {
        return NextResponse.json({ success: false, message: 'Forbidden: Cross-branch print operation is not permitted.' }, { status: 403, headers: NO_CACHE_HEADERS });
      }
    }
    const action = printType === 'RECEIPT' ? 'PHYSICAL_RECEIPT_PRINTED' : 'PASSBOOK_PRINTED';

    const auditRes = await writeServerAuditLog(supabase, auth.session, request, {
      category: 'OPERATIONAL_BANKING_EVENT',
      action,
      entityType: printType === 'RECEIPT' ? 'DEPOSIT_RECEIPT' : 'PASSBOOK',
      entityId,
      payloadAfter: { accountNumber, printMode: body.printMode || 'FULL', lineRange: body.lineRange || null },
      details: `${action} for ${entityId} (${accountNumber})`
    });
    if (!auditRes.ok) return NextResponse.json({ success: false, message: 'Failed to persist print audit log' }, { status: 500, headers: NO_CACHE });
    

    return NextResponse.json({ success: true, message: `${action} logged` }, { headers: NO_CACHE });
  } catch (err: any) {
    console.error('[API /api/print POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Failed to log print audit' }, { status: 500, headers: NO_CACHE });
  }
}
