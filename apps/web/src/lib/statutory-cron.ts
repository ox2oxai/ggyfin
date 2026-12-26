import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildKarnatakaRegisterCsv, getIndianIsoDate } from '@nbfc/shared';
import { fetchAllRows } from './api-utils';

export interface StatutoryAlert {
  code: 'DC_RENEWAL_T75' | 'QUARTERLY_RETURN_DUE_10TH' | 'PAWN_DAY365_MATURED' | 'PAWN_DAY380_NOTICE_REQUIRED';
  severity: 'HIGH' | 'CRITICAL' | 'INFO';
  branchCode: string;
  message: string;
  entityRef?: string;
}

export async function runDailyStatutoryCron(supabase: SupabaseClient, asOfIso?: string): Promise<{
  asOfDate: string;
  alerts: StatutoryAlert[];
  snapshotsCompiled: number;
}> {
  const today = asOfIso ? asOfIso.slice(0, 10) : getIndianIsoDate();
  const todayDt = new Date(`${today}T00:00:00Z`);
  const alerts: StatutoryAlert[] = [];
  let snapshotsCompiled = 0;

  // 1. District DC Renewal Alert (T - 75 Days)
  const { data: branches, error: brErr } = await supabase.from('branch_licenses').select('*').eq('is_active', true);
  if (brErr) throw new Error(`Statutory cron failed reading branch_licenses: ${brErr.message}`);
  for (const b of branches || []) {
    if (b.ka_2025_dc_valid_till) {
      const validDt = new Date(`${String(b.ka_2025_dc_valid_till).slice(0, 10)}T00:00:00Z`);
      if (Number.isNaN(validDt.getTime())) continue;
      const daysRemaining = Math.floor((validDt.getTime() - todayDt.getTime()) / 86400000);
      if (daysRemaining <= 75) {
        alerts.push({
          code: 'DC_RENEWAL_T75',
          severity: daysRemaining <= 60 ? 'CRITICAL' : 'HIGH',
          branchCode: b.branch_code,
          entityRef: b.ka_2025_dc_reg_no || b.branch_code,
          message: `Branch ${b.branch_code} (${b.taluk}) DC registration expires in ${daysRemaining} day(s) (${b.ka_2025_dc_valid_till}). Submit renewal at least 60 days prior.`
        });
      }
    }
  }

  // 2. Quarterly / Annual Return Window (Day 1 to Day 10 of Jan, Apr, Jul, Oct)
  const month = todayDt.getUTCMonth() + 1;
  const day = todayDt.getUTCDate();
  if ([1, 4, 7, 10].includes(month) && day >= 1 && day <= 10) {
    const year = todayDt.getUTCFullYear();
    const prevQ = month === 1 ? `FY${year - 1}-Q4` : month === 4 ? `FY${year}-Q1` : month === 7 ? `FY${year}-Q2` : `FY${year}-Q3`;
    const dueDate = `${year}-${String(month).padStart(2, '0')}-10`;

    for (const b of branches || []) {
      const { data: existingSnap, error: snapReadErr } = await supabase
        .from('ka_statutory_filing_snapshots')
        .select('*')
        .eq('branch_code', b.branch_code)
        .eq('period_type', 'QUARTERLY')
        .eq('period_label', prevQ)
        .maybeSingle();
      if (snapReadErr) {
        throw new Error(`Statutory cron failed reading snapshot for ${b.branch_code}: ${snapReadErr.message}`);
      }

      if (!existingSnap) {
        const { data: accs, error: accErr } = await fetchAllRows((rFrom, rTo) =>
          supabase
            .from('accounts')
            .select('account_number, current_balance, status, customers(full_name), loan_details(principal_amount, interest_rate_percent)')
            .eq('branch_code', b.branch_code)
            .eq('account_type', 'LOAN')
            .not('account_number', 'like', 'TEST_%')
            .order('id', { ascending: true })
            .range(rFrom, rTo)
        );
        if (accErr) throw new Error(`Statutory cron failed reading loans: ${accErr.message}`);
        const rows = (accs || []).map((a: any) => {
          const cust = Array.isArray(a.customers) ? a.customers[0] : a.customers;
          const loan = Array.isArray(a.loan_details) ? a.loan_details[0] : a.loan_details;
          return {
            period: prevQ,
            account_number: a.account_number,
            borrower_name: cust?.full_name || '',
            principal_amount: loan?.principal_amount || 0,
            roi_percent: loan?.interest_rate_percent || 0,
            status: a.status,
            current_balance: a.current_balance || 0
          };
        });
        const csv = buildKarnatakaRegisterCsv('DISTRICT_QUARTERLY_STATEMENT', rows);
        const hash = crypto.createHash('sha256').update(csv).digest('hex');
        const totalPrincipal = rows.reduce((s, r) => s + Number(r.principal_amount || 0), 0);
        const maxRoi = rows.reduce((m, r) => Math.max(m, Number(r.roi_percent || 0)), 0);

        const { error: snapInsErr } = await supabase.from('ka_statutory_filing_snapshots').insert({
          branch_code: b.branch_code,
          period_type: 'QUARTERLY',
          period_label: prevQ,
          due_date: dueDate,
          total_active_loans: rows.length,
          total_principal_disbursed_inr: totalPrincipal,
          max_roi_charged_percent: maxRoi,
          export_csv_hash: hash,
          status: 'PENDING_FILING'
        });
        if (!snapInsErr) {
          snapshotsCompiled++;
        } else if (snapInsErr.code !== '23505') {
          throw new Error(`Statutory cron failed saving snapshot for ${b.branch_code}: ${snapInsErr.message}`);
        }
      }

      if (!existingSnap?.dc_acknowledgment_no) {
        alerts.push({
          code: 'QUARTERLY_RETURN_DUE_10TH',
          severity: day >= 8 ? 'CRITICAL' : 'HIGH',
          branchCode: b.branch_code,
          entityRef: prevQ,
          message: `District Authority ${prevQ} return for Branch ${b.branch_code} due by ${dueDate} (10th day). Log dc_acknowledgment_no.`
        });
      }
    }
  }

  // 3. Pawn Redemption & Auction Guard (Day 365 & Day 380)
  const { data: pledges, error: pErr } = await fetchAllRows((rFrom, rTo) =>
    supabase
      .from('ka_pawn_form_e_register')
      .select('id, branch_code, pawn_ticket_form_f_no, date_of_pawn, statutory_redemption_due_date, notice_sent_date, status')
      .in('status', ['PLEDGED', 'NOTICE_SENT'])
      .order('id', { ascending: true })
      .range(rFrom, rTo)
  );
  if (pErr) throw new Error(`Statutory cron failed reading pawn register: ${pErr.message}`);

  for (const p of pledges || []) {
    const pawnDt = new Date(`${String(p.date_of_pawn).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(pawnDt.getTime())) continue;
    const daysElapsed = Math.floor((todayDt.getTime() - pawnDt.getTime()) / 86400000);
    if (daysElapsed >= 380 && !p.notice_sent_date) {
      alerts.push({
        code: 'PAWN_DAY380_NOTICE_REQUIRED',
        severity: 'CRITICAL',
        branchCode: p.branch_code,
        entityRef: p.pawn_ticket_form_f_no,
        message: `Pledge ${p.pawn_ticket_form_f_no} passed 1-yr + 15-day grace (${daysElapsed}d). Send registered post notice before auction.`
      });
    } else if (daysElapsed >= 365) {
      alerts.push({
        code: 'PAWN_DAY365_MATURED',
        severity: 'HIGH',
        branchCode: p.branch_code,
        entityRef: p.pawn_ticket_form_f_no,
        message: `Pledge ${p.pawn_ticket_form_f_no} reached 1-year redemption date (${daysElapsed}d elapsed; 15-day grace active).`
      });
    }
  }

  return { asOfDate: today, alerts, snapshotsCompiled };
}
