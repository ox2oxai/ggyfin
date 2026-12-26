'use client';

import React from 'react';

export interface PassbookEntryRow {
  id: string;
  lineNumber: number;
  date: string;
  particulars: string;
  refNumber: string;
  debit: number;
  credit: number;
  balanceAfter: number;
  initials: string;
}

export interface PassbookPrintProps {
  organizationName: string;
  branchName: string;
  branchCode: string;
  branchAddress: string;
  accountNumber: string;
  legacyAccountNumber?: string | null;
  cifNumber: string;
  accountType: string;
  schemeCode: string;
  openingDate: string;
  status: string;
  memberName: string;
  memberAddress: string;
  memberPhone: string;
  nomineeName?: string;
  currentBalance: number;
  entries: PassbookEntryRow[];
  showCover?: boolean;
  hideHeadersForContinuation?: boolean;
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '-';
  const d = String(iso).slice(0, 10);
  const parts = d.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return d;
}

function fmtInr(val: number): string {
  return Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function PassbookPrint({
  organizationName,
  branchName,
  branchCode,
  branchAddress,
  accountNumber,
  legacyAccountNumber,
  cifNumber,
  accountType,
  schemeCode,
  openingDate,
  status,
  memberName,
  memberAddress,
  memberPhone,
  nomineeName,
  currentBalance,
  entries,
  showCover = true,
  hideHeadersForContinuation = false
}: PassbookPrintProps) {
  return (
    <div className="mx-auto w-full max-w-[820px] bg-white text-slate-900 shadow-lg border border-slate-200">
      {/* Modern Passbook Cover / Front Page Header */}
      {showCover && (
        <div className="border-b-2 border-slate-900">
          <div className="bg-slate-900 px-4 sm:px-6 py-4 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold tracking-[0.2em] text-emerald-300 uppercase">
                Member Statement &amp; Passbook
              </div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight mt-0.5">{organizationName || 'GGY FINANCE'}</h2>
              <p className="text-xs text-slate-300 break-words">
                Branch: {branchName} (SOL: {branchCode}) — {branchAddress}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="inline-block rounded border border-emerald-400/50 bg-emerald-500/15 px-3 py-1 text-xs font-bold tracking-wider text-emerald-200 uppercase">
                {accountType}
              </div>
              <div className="mt-1.5 font-mono text-xs text-slate-300">Status: {status}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 px-6 py-4 text-xs border-t border-slate-200">
            <div className="space-y-1">
              <div>
                <span className="text-slate-500 uppercase font-semibold">Member Name:</span>{' '}
                <span className="font-bold text-slate-900">{memberName}</span>
              </div>
              <div>
                <span className="text-slate-500 uppercase font-semibold">CIF ID:</span>{' '}
                <span className="font-mono font-semibold">{cifNumber}</span>
              </div>
              <div>
                <span className="text-slate-500 uppercase font-semibold">Mobile:</span>{' '}
                <span className="font-mono">{memberPhone || '-'}</span>
              </div>
            </div>

            <div className="space-y-1">
              <div>
                <span className="text-slate-500 uppercase font-semibold">Account No:</span>{' '}
                <span className="font-mono font-bold text-slate-900">{accountNumber}</span>
              </div>
              {legacyAccountNumber && (
                <div>
                  <span className="text-slate-500 uppercase font-semibold">Legacy A/C:</span>{' '}
                  <span className="font-mono">{legacyAccountNumber}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500 uppercase font-semibold">Scheme / Opened:</span>{' '}
                <span className="font-mono">
                  {schemeCode} | {fmtDate(openingDate)}
                </span>
              </div>
            </div>

            <div className="space-y-1 sm:text-right">
              <div className="text-slate-500 uppercase font-semibold">Address</div>
              <div className="text-slate-700">{memberAddress || 'Dhavaleshwar, Karnataka'}</div>
              <div>
                <span className="text-slate-500 uppercase font-semibold">Nominee:</span>{' '}
                <span className="font-semibold">{nomineeName || 'On File'}</span>
              </div>
              <div className="pt-1">
                <span className="text-slate-500 uppercase font-semibold mr-1">Current Bal:</span>
                <span className="font-mono text-sm font-extrabold text-emerald-700">₹ {fmtInr(currentBalance)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Line-Numbered Ledger Table */}
      <div className="p-3 sm:p-6">
        <p className="mb-2 text-[11px] font-medium text-slate-500 sm:hidden print:hidden">
          Swipe horizontally to view all ledger columns →
        </p>
        <div className="overflow-x-auto -mx-1 px-1 print:overflow-visible print:mx-0 print:px-0">
        <table className="w-full min-w-[600px] print:min-w-0 border-collapse text-xs">
          <thead>
            <tr
              className={`border-y-2 border-slate-800 bg-slate-100 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700 ${
                hideHeadersForContinuation ? 'opacity-0' : ''
              }`}
            >
              <th className="py-2 px-2 w-12 text-center">Line</th>
              <th className="py-2 px-2 w-24">Date</th>
              <th className="py-2 px-2">Particulars / Ref #</th>
              <th className="py-2 px-2 w-28 text-right">Debit (₹)</th>
              <th className="py-2 px-2 w-28 text-right">Credit (₹)</th>
              <th className="py-2 px-2 w-32 text-right">Balance (₹)</th>
              <th className="py-2 px-2 w-14 text-center">Init</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 font-mono">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center font-sans text-slate-500">
                  No ledger entries found in the selected line/date range.
                </td>
              </tr>
            ) : (
              entries.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70">
                  <td className="py-2 px-2 text-center text-slate-500">{String(row.lineNumber).padStart(2, '0')}</td>
                  <td className="py-2 px-2 whitespace-nowrap">{fmtDate(row.date)}</td>
                  <td className="py-2 px-2 font-sans text-slate-800">
                    <span className="font-medium">{row.particulars}</span>
                    {row.refNumber && row.refNumber !== '-' && (
                      <span className="ml-1.5 font-mono text-[11px] text-slate-500">[{row.refNumber}]</span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-right text-rose-700">
                    {row.debit > 0 ? fmtInr(row.debit) : '-'}
                  </td>
                  <td className="py-2 px-2 text-right text-emerald-700">
                    {row.credit > 0 ? fmtInr(row.credit) : '-'}
                  </td>
                  <td className="py-2 px-2 text-right font-bold text-slate-900">{fmtInr(row.balanceAfter)}</td>
                  <td className="py-2 px-2 text-center text-[11px] text-slate-500">{row.initials}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>

        {/* Footer */}
        <div
          className={`mt-6 flex items-center justify-between border-t border-slate-300 pt-3 text-[11px] text-slate-500 ${
            hideHeadersForContinuation ? 'opacity-0' : ''
          }`}
        >
          <span>
            Printed {entries.length} ledger line(s) | A/C: <strong className="font-mono">{accountNumber}</strong>
          </span>
          <span>*** END OF STATEMENT ***</span>
        </div>
      </div>
    </div>
  );
}
