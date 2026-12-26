import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStatutoryRedemptionDueDate,
  calculatePawnSurplus,
  validatePawnAuctionEligibility,
  renderFormFPawnTicketHtml,
  renderKarnatakaKfsHtml,
  buildKaMlForm6And7Csv
} from './karnataka-registers.js';

test('Karnataka Day-1 Statutory Registers: Pawn Guard, Surplus & Bilingual Docs', () => {
  const due = computeStatutoryRedemptionDueDate('2026-01-01');
  assert.equal(due, '2027-01-16');

  assert.equal(
    validatePawnAuctionEligibility({
      statutoryRedemptionDueDate: '2027-01-16',
      auctionDate: '2027-01-10',
      noticeSentDate: '2026-12-20',
      status: 'PLEDGED'
    }).allowed,
    false
  );
  assert.equal(
    validatePawnAuctionEligibility({
      statutoryRedemptionDueDate: '2027-01-16',
      auctionDate: '2027-01-20',
      noticeSentDate: null,
      status: 'PLEDGED'
    }).allowed,
    false
  );
  assert.equal(
    validatePawnAuctionEligibility({
      statutoryRedemptionDueDate: '2027-01-16',
      auctionDate: '2027-01-20',
      noticeSentDate: '2027-01-17',
      status: 'PLEDGED'
    }).allowed,
    true
  );

  const surplus = calculatePawnSurplus({
    grossSaleProceedsInr: 120000,
    principalPlusInterestDueInr: 95000,
    auctionExpensesInr: 2500
  });
  assert.equal(surplus.surplusPayableToPawnerInr, 22500);

  const branch = {
    branchCode: '2020',
    branchName: 'Dhavaleshwar',
    district: 'Bagalkote',
    taluk: 'Rabakavi-Banahatti',
    mlLicenseNo: 'KA-ML-BGK-001',
    pbLicenseNo: 'KA-PB-BGK-001',
    ka2025DcRegNo: 'DC-BGK-001',
    grievanceOfficerName: 'Sunil',
    grievanceOfficerPhone: '+919611513245',
    grievanceOfficerEmail: 'grievance@ggyfinance.in'
  };

  const formF = renderFormFPawnTicketHtml({
    organizationName: 'GGY Finance Ltd',
    branch,
    pawnTicketNo: 'FORMF-2020-0001',
    pledgeSerialNo: 1,
    dateOfPawn: '2026-01-01',
    redemptionDueDate: due,
    pawnerName: 'Lakshmi Bai',
    pawnerGuardianName: 'Ramesh',
    pawnerAddress: 'Dhavaleshwar',
    articleDescEn: 'Gold Mangalsutra',
    articleDescKn: 'ಚಿನ್ನದ ಮಾಂಗಲ್ಯ ಸರ',
    caratage: 22,
    grossWeightGrams: 20,
    stoneWeightGrams: 1,
    netWeightGrams: 19,
    appraisedValueInr: 120000,
    principalAdvancedInr: 90000,
    agreedRoiPercent: 14
  });
  assert.ok(formF.includes('ಗಿರವಿ ಚೀಟಿ'));
  assert.ok(formF.includes('FORMF-2020-0001'));

  const kfs = renderKarnatakaKfsHtml({
    organizationName: 'GGY Finance Ltd',
    branch,
    accountNumber: '1084202070110034',
    borrowerName: 'Lakshmi Bai',
    purpose: 'Micro-Business',
    principalInr: 50000,
    roiPercent: 16,
    aprPercent: 18.2,
    tenureMonths: 12,
    emiAmountInr: 4537,
    processingChargeInr: 500,
    insurancePremiumInr: 250,
    coolingOffEndsAtIso: '2026-12-28T12:00:00Z'
  });
  assert.ok(kfs.includes('ಬಡ್ಡಿ (Interest)'));
  assert.ok(kfs.includes('ಸಂಸ್ಕರಣಾ ಶುಲ್ಕ (Processing Charge)'));
  assert.ok(kfs.includes('ವಿಮಾ ಕಂತು (Insurance Premium)'));
  assert.ok(kfs.includes('ವಿಳಂಬ ದಂಡ (Delayed Penal Charge)'));

  const csv = buildKaMlForm6And7Csv([{ branch_code: '2020', account_number: '1084202070110034', cif_number: '1084100001', borrower_name: 'Lakshmi', opening_date: '2026-01-01', principal_amount: 50000, roi_percent: 16 }]);
  assert.ok(csv.includes('FORM_6_7_ANNUAL'));
});
