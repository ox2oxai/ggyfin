import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePennyDropDirectDisbursement,
  buildLoanVirtualAccountNumber,
  allocateRepaymentWaterfall,
  evaluateFieldContactGuardrails,
  buildBilingualPreDebitReminder,
  buildBilingualForm1012CashReceipt
} from './payment-rails.js';

describe('Payment Rails, Waterfall & Field Collection Guardrails', () => {
  it('blocks disbursement if third-party pool channel or penny-drop < 85%', () => {
    const pool = evaluatePennyDropDirectDisbursement({
      disbursementChannel: 'LSP_ESCROW',
      bankAccountNo: '12345678901',
      bankIfsc: 'SBIN0002020',
      pennyDropStatus: 'VERIFIED_ACTIVE',
      pennyDropConfidence: 95
    });
    assert.equal(pool.passed, false);

    const lowConf = evaluatePennyDropDirectDisbursement({
      disbursementChannel: 'DIRECT_COMPANY_BANK',
      bankAccountNo: '12345678901',
      bankIfsc: 'SBIN0002020',
      pennyDropStatus: 'VERIFIED_ACTIVE',
      pennyDropConfidence: 82
    });
    assert.equal(lowConf.passed, false);

    const ok = evaluatePennyDropDirectDisbursement({
      disbursementChannel: 'DIRECT_COMPANY_BANK',
      bankAccountNo: '12345678901',
      bankIfsc: 'SBIN0002020',
      pennyDropStatus: 'VERIFIED_ACTIVE',
      pennyDropConfidence: 92.5
    });
    assert.equal(ok.passed, true);
  });

  it('generates deterministic per-loan Virtual Account and allocates regulatory waterfall', () => {
    const va = buildLoanVirtualAccountNumber('2020', '1084202000010063');
    assert.equal(va, 'GGY20202000010063');

    const wf = allocateRepaymentWaterfall({
      paymentAmountInr: 15000,
      overdueInterestInr: 2000,
      principalDueInr: 8000,
      unbilledPrincipalInr: 4000,
      flatPenalChargesInr: 500
    });
    assert.equal(wf.allocatedOverdueInterestInr, 2000);
    assert.equal(wf.allocatedPrincipalDueInr, 8000);
    assert.equal(wf.allocatedUnbilledPrincipalInr, 4000);
    assert.equal(wf.allocatedFlatPenalInr, 500);
    assert.equal(wf.excessSuspenseInr, 500);
    assert.equal(wf.totalAllocatedInr, 14500);
  });

  it('enforces pre-visit SMS, 8AM-7PM IST, frequency caps, zero-harassment, GPS/OTP & 25k/24h freeze', () => {
    const noSms = evaluateFieldContactGuardrails({
      actionType: 'REVEAL_PHONE',
      preVisitSmsSent: false,
      istHour: 11,
      callsTodayCount: 0,
      visitsThisWeekCount: 0,
      contactTargetType: 'BORROWER'
    });
    assert.equal(noSms.allowed, false);

    const lateNightAndNeighbor = evaluateFieldContactGuardrails({
      actionType: 'CALL',
      preVisitSmsSent: true,
      istHour: 20,
      callsTodayCount: 3,
      visitsThisWeekCount: 0,
      contactTargetType: 'NEIGHBOR'
    });
    assert.equal(lateNightAndNeighbor.allowed, false);
    assert.equal(lateNightAndNeighbor.violations.length, 3);

    const cashFreeze = evaluateFieldContactGuardrails({
      actionType: 'CASH_COLLECTION',
      preVisitSmsSent: true,
      istHour: 14,
      callsTodayCount: 1,
      visitsThisWeekCount: 0,
      contactTargetType: 'BORROWER',
      cashCollectedInr: 6000,
      gpsLat: 16.72,
      gpsLng: 75.06,
      borrowerOtpVerified: true,
      unremittedCashInr: 21000,
      unremittedHours: 10
    });
    assert.equal(cashFreeze.allowed, false);

    const validCash = evaluateFieldContactGuardrails({
      actionType: 'CASH_COLLECTION',
      preVisitSmsSent: true,
      istHour: 14,
      callsTodayCount: 1,
      visitsThisWeekCount: 0,
      contactTargetType: 'BORROWER',
      cashCollectedInr: 4500,
      gpsLat: 16.72,
      gpsLng: 75.06,
      borrowerOtpVerified: true,
      unremittedCashInr: 10000,
      unremittedHours: 5
    });
    assert.equal(validCash.allowed, true);
  });

  it('builds Kannada + English pre-debit and Form 10-12 SMS templates', () => {
    const pre = buildBilingualPreDebitReminder({
      borrowerName: 'Prema B',
      accountNumber: '1084202000010063',
      debitAmountInr: 5250,
      debitDateIso: '2026-12-30',
      umrn: 'UMRN2026202000000001'
    });
    assert.ok(pre.en.includes('5,250.00'));
    assert.ok(pre.kn.includes('UMRN2026202000000001'));

    const rcpt = buildBilingualForm1012CashReceipt({
      receiptNo: 'F10-001',
      borrowerName: 'Prema B',
      accountNumber: '1084202000010063',
      amountInr: 3000,
      agentName: 'Sunil',
      agentEmpNo: '202012'
    });
    assert.ok(rcpt.en.includes('Form 10-12'));
    assert.ok(rcpt.kn.includes('ನಮೂನೆ 10-12'));
  });
});
