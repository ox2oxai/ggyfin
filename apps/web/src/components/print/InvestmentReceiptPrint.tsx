'use client';

import React from 'react';
import { amountToIndianWords } from '@nbfc/shared';

export interface InvestmentReceiptProps {
  organizationName: string;
  branchSubtitle: string;
  receiptTitle?: string;
  receiptNumber: string;
  branchCode: string;
  depositType: string;
  accountNumber: string;
  cifNumber: string;
  depositDate: string;
  memberName: string;
  memberAddress: string;
  memberPhone: string;
  principalAmount: number;
  tenureMonths: number;
  roiPercent: number;
  maturityDate: string;
  maturityAmount: number;
  nomineeName?: string;
  nomineeRelation?: string;
  prePrintedOverlay?: boolean;
  isDuplicateCopy?: boolean;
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

export function InvestmentReceiptPrint({
  organizationName,
  branchSubtitle,
  receiptTitle = 'INVESTMENT RECEIPT',
  receiptNumber,
  branchCode,
  depositType,
  accountNumber,
  cifNumber,
  depositDate,
  memberName,
  memberAddress,
  memberPhone,
  principalAmount,
  tenureMonths,
  roiPercent,
  maturityDate,
  maturityAmount,
  nomineeName,
  nomineeRelation,
  prePrintedOverlay = false,
  isDuplicateCopy = false
}: InvestmentReceiptProps) {
  const staticClass = prePrintedOverlay ? 'opacity-0 select-none' : '';
  const borderColor = prePrintedOverlay ? 'border-transparent' : 'border-[#8B1E24]';
  const subBorderColor = prePrintedOverlay ? 'border-transparent' : 'border-[#8B1E24]/40';
  const words = amountToIndianWords(principalAmount);

  return (
    <div
      className={`relative mx-auto w-full max-w-[820px] bg-[#FFFDF8] p-4 sm:p-6 text-[#1E1B18] ${
        prePrintedOverlay ? 'bg-white' : 'shadow-lg'
      }`}
      style={{ fontFamily: "'Georgia', 'Times New Roman', serif" }}
    >
      {isDuplicateCopy && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
          <span className="-rotate-24 text-5xl font-bold tracking-[0.25em] text-[#8B1E24]/10 uppercase">
            DUPLICATE COPY
          </span>
        </div>
      )}

      {/* Outer Maroon Double Frame */}
      <div className={`border-[3px] ${borderColor} p-1`}>
        <div className={`border ${borderColor} p-4 sm:p-6`}>
          {/* Top Header */}
          <div className={`flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4 border-b-2 ${borderColor} pb-3`}>
            <div className={`flex items-center gap-3 min-w-0 ${staticClass}`}>
              <div className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#8B1E24] bg-[#8B1E24]/5 text-center">
                <span className="text-xs font-extrabold tracking-tight text-[#8B1E24]">GGY</span>
              </div>
              <div className="min-w-0">
                <h2 className="text-lg sm:text-2xl font-extrabold tracking-wide text-[#8B1E24] uppercase break-words">
                  {organizationName || 'GGY FINANCE'}
                </h2>
                <p className="text-xs font-semibold tracking-wider sm:tracking-widest text-[#5C1A1E] uppercase break-words">
                  {branchSubtitle || 'DHAVALESHWAR - 587312'}
                </p>
                <p className="mt-0.5 text-[11px] font-sans text-[#5C1A1E]/80">
                  Branch SOL: {branchCode || '2020'} | Authorised Deposit &amp; Thrift Certificate
                </p>
              </div>
            </div>

            <div className="text-left sm:text-right shrink-0">
              <div
                className={`inline-block rounded-sm px-3 py-1 text-xs font-sans font-bold tracking-widest uppercase ${
                  prePrintedOverlay ? 'opacity-0' : 'bg-[#8B1E24] text-white'
                }`}
              >
                {receiptTitle}
              </div>
              <div className="mt-2 font-mono text-xs sm:text-sm font-bold text-[#1E1B18]">
                <span className={`font-sans text-[11px] font-semibold text-[#8B1E24] mr-1 ${staticClass}`}>
                  Receipt No:
                </span>
                {receiptNumber}
              </div>
              <div className="font-mono text-xs text-[#1E1B18]">
                <span className={`font-sans text-[11px] font-semibold text-[#8B1E24] mr-1 ${staticClass}`}>
                  Date:
                </span>
                {fmtDate(depositDate)}
              </div>
            </div>
          </div>

          {/* Account & Member Details */}
          <div className="mt-4 space-y-2.5 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline">
              <span className={`sm:col-span-3 font-sans text-xs font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Deposit Scheme
              </span>
              <span className={`sm:col-span-4 font-sans font-bold border-b border-dotted ${subBorderColor} pb-0.5`}>
                {depositType}
              </span>
              <span className={`sm:col-span-2 font-sans text-xs font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                A/C &amp; CIF
              </span>
              <span className={`sm:col-span-3 font-mono text-xs font-bold border-b border-dotted ${subBorderColor} pb-0.5`}>
                {accountNumber} / {cifNumber}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline">
              <span className={`sm:col-span-3 font-sans text-xs font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Received From
              </span>
              <span className={`sm:col-span-9 text-base font-bold border-b border-dotted ${subBorderColor} pb-0.5 uppercase`}>
                {memberName}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline">
              <span className={`sm:col-span-3 font-sans text-xs font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Address &amp; Mobile
              </span>
              <span className={`sm:col-span-9 font-sans text-xs border-b border-dotted ${subBorderColor} pb-0.5`}>
                {memberAddress || 'Dhavaleshwar'} {memberPhone ? `| Mob: ${memberPhone}` : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline">
              <span className={`sm:col-span-3 font-sans text-xs font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Rupees (In Words)
              </span>
              <span className={`sm:col-span-9 font-sans text-xs font-semibold italic border-b border-dotted ${subBorderColor} pb-0.5`}>
                {words}
              </span>
            </div>
          </div>

          {/* 5-Column Financial Terms Grid */}
          <div className={`mt-5 grid grid-cols-2 sm:grid-cols-5 border ${borderColor}`}>
            <div className={`border-b sm:border-b-0 border-r ${subBorderColor} p-2.5 text-center`}>
              <div className={`font-sans text-[10px] font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Deposit Date
              </div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-bold">{fmtDate(depositDate)}</div>
            </div>
            <div className={`border-b sm:border-b-0 sm:border-r ${subBorderColor} p-2.5 text-center`}>
              <div className={`font-sans text-[10px] font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Amount Deposited
              </div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-extrabold">₹ {fmtInr(principalAmount)}</div>
            </div>
            <div className={`border-b sm:border-b-0 border-r ${subBorderColor} p-2.5 text-center`}>
              <div className={`font-sans text-[10px] font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Period (Months)
              </div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-bold">
                {tenureMonths > 0 ? `${tenureMonths} Months` : 'Daily / Ongoing'}
              </div>
            </div>
            <div className={`border-b sm:border-b-0 sm:border-r ${subBorderColor} p-2.5 text-center`}>
              <div className={`font-sans text-[10px] font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Interest Rate
              </div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-bold">{roiPercent.toFixed(2)}% p.a.</div>
            </div>
            <div className="col-span-2 sm:col-span-1 p-2.5 text-center">
              <div className={`font-sans text-[10px] font-bold tracking-wider text-[#8B1E24] uppercase ${staticClass}`}>
                Maturity Date
              </div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-bold">{fmtDate(maturityDate)}</div>
            </div>
          </div>

          {/* Maturity & Nominee Box */}
          <div className={`mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${subBorderColor} bg-[#8B1E24]/[0.03] px-3 py-2.5`}>
            <div>
              <span className={`font-sans text-[11px] font-bold tracking-wider text-[#8B1E24] uppercase mr-2 ${staticClass}`}>
                Maturity Value:
              </span>
              <span className="font-mono text-base font-extrabold text-[#1E1B18]">
                ₹ {fmtInr(maturityAmount)}
              </span>
            </div>
            <div className="font-sans text-xs">
              <span className={`font-bold tracking-wider text-[#8B1E24] uppercase mr-1.5 ${staticClass}`}>
                Nominee:
              </span>
              <span className="font-semibold">
                {nomineeName ? `${nomineeName}${nomineeRelation ? ` (${nomineeRelation})` : ''}` : 'As per Account Record'}
              </span>
            </div>
          </div>

          {/* Signatures Footer */}
          <div className="mt-8 grid grid-cols-2 gap-4 sm:gap-8 pt-2 font-sans text-xs">
            <div className="text-left min-w-0">
              <div className={`h-8 border-b border-dashed ${subBorderColor} w-full max-w-[11rem]`} />
              <div className={`mt-1 font-bold text-[#8B1E24] uppercase tracking-wider ${staticClass}`}>
                Member / Depositor Signature
              </div>
            </div>
            <div className="text-right flex flex-col items-end min-w-0">
              <div className={`h-8 border-b border-dashed ${subBorderColor} w-full max-w-[12rem]`} />
              <div className={`mt-1 font-bold text-[#8B1E24] uppercase tracking-wider ${staticClass}`}>
                Branch Manager / Authorised Signatory
              </div>
            </div>
          </div>

          <p className={`mt-4 text-center font-sans text-[10px] text-[#5C1A1E]/75 ${staticClass}`}>
            Note: This receipt is non-transferable. Subject to rules &amp; regulations of {organizationName || 'GGY FINANCE'}.
          </p>
        </div>
      </div>
    </div>
  );
}
