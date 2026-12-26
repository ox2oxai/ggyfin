export interface BranchLicenseInfo {
  branchCode: string;
  branchName: string;
  district: string;
  taluk: string;
  mlLicenseNo: string;
  pbLicenseNo: string;
  ka2025DcRegNo: string;
  grievanceOfficerName: string;
  grievanceOfficerPhone: string;
  grievanceOfficerEmail: string;
}

export interface FormFPawnTicketInput {
  organizationName: string;
  branch: BranchLicenseInfo;
  pawnTicketNo: string;
  pledgeSerialNo: number;
  dateOfPawn: string;
  redemptionDueDate: string;
  pawnerName: string;
  pawnerGuardianName: string;
  pawnerAddress: string;
  articleDescEn: string;
  articleDescKn: string;
  caratage: number;
  grossWeightGrams: number;
  stoneWeightGrams: number;
  netWeightGrams: number;
  appraisedValueInr: number;
  principalAdvancedInr: number;
  agreedRoiPercent: number;
}

export interface KaKfsDocumentInput {
  organizationName: string;
  branch: BranchLicenseInfo;
  accountNumber: string;
  borrowerName: string;
  purpose: string;
  principalInr: number;
  roiPercent: number;
  aprPercent: number;
  tenureMonths: number;
  emiAmountInr: number;
  processingChargeInr: number;
  insurancePremiumInr: number;
  delayedPenalRuleText?: string;
  coolingOffEndsAtIso: string;
}

export function computeStatutoryRedemptionDueDate(dateOfPawnIso: string): string {
  const dt = new Date(`${String(dateOfPawnIso || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) {
    throw new Error(`Invalid dateOfPawnIso: "${dateOfPawnIso}"`);
  }
  dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  dt.setUTCDate(dt.getUTCDate() + 15);
  return dt.toISOString().slice(0, 10);
}

export function calculatePawnSurplus(input: {
  grossSaleProceedsInr: number;
  principalPlusInterestDueInr: number;
  auctionExpensesInr: number;
}): { surplusPayableToPawnerInr: number } {
  const raw = input.grossSaleProceedsInr - (input.principalPlusInterestDueInr + input.auctionExpensesInr);
  return { surplusPayableToPawnerInr: Math.max(0, Math.round(raw * 100) / 100) };
}

export function validatePawnAuctionEligibility(input: {
  statutoryRedemptionDueDate: string;
  auctionDate: string;
  noticeSentDate?: string | null;
  status: string;
}): { allowed: boolean; reason?: string } {
  if (input.status === 'REDEEMED') {
    return { allowed: false, reason: 'Pledge is already redeemed; auction prohibited.' };
  }
  if (input.auctionDate <= input.statutoryRedemptionDueDate) {
    return {
      allowed: false,
      reason: `Auction blocked: Statutory 1-year + 15-day redemption window expires on ${input.statutoryRedemptionDueDate}.`
    };
  }
  if (!input.noticeSentDate) {
    return {
      allowed: false,
      reason: 'Auction blocked: Registered post auction notice (notice_sent_date) must be logged first.'
    };
  }
  return { allowed: true };
}

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Deterministic Bilingual Form-F Pawn Ticket HTML (Karnataka Pawnbrokers Rules, 1966) */
export function renderFormFPawnTicketHtml(d: FormFPawnTicketInput): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Form-F Pawn Ticket ${escHtml(d.pawnTicketNo)}</title>
<style>
  body { font-family: 'Noto Sans Kannada', 'Segoe UI', Arial, sans-serif; color: #1e293b; margin: 24px; font-size: 12px; }
  .box { border: 2px solid #7f1d1d; padding: 16px; max-width: 780px; margin: 0 auto; }
  .hdr { border-bottom: 2px solid #7f1d1d; padding-bottom: 10px; display: flex; justify-content: space-between; }
  h1 { margin: 0; font-size: 16px; color: #7f1d1d; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #fef2f2; font-size: 11px; }
  .notice { margin-top: 12px; padding: 10px; background: #fffbeb; border: 1px solid #f59e0b; font-size: 11px; }
</style>
</head>
<body>
<div class="box">
  <div class="hdr">
    <div>
      <h1>${escHtml(d.organizationName)} — FORM-F PAWN TICKET / ಗಿರವಿ ಚೀಟಿ (ನಮೂನೆ-ಎಫ್)</h1>
      <div>Branch: ${escHtml(d.branch.branchName)} (${escHtml(d.branch.taluk)}, ${escHtml(d.branch.district)})</div>
      <div>PB License: <strong>${escHtml(d.branch.pbLicenseNo)}</strong> | ML License: <strong>${escHtml(d.branch.mlLicenseNo)}</strong></div>
    </div>
    <div style="text-align:right">
      <div>Ticket No: <strong>${escHtml(d.pawnTicketNo)}</strong></div>
      <div>Form-E Serial: <strong>#${d.pledgeSerialNo}</strong></div>
      <div>Date of Pawn: <strong>${escHtml(d.dateOfPawn)}</strong></div>
    </div>
  </div>
  <table>
    <tr><th>Pawner / ಗಿರವಿದಾರರು</th><td>${escHtml(d.pawnerName)} (S/o or W/o ${escHtml(d.pawnerGuardianName)})<br/>${escHtml(d.pawnerAddress)}</td></tr>
    <tr><th>Pledged Article (EN / KN)</th><td>${escHtml(d.articleDescEn)}<br/>${escHtml(d.articleDescKn)}</td></tr>
    <tr><th>Weight &amp; Purity / ತೂಕ</th><td>${d.caratage}K | Gross: ${d.grossWeightGrams}g | Stone: ${d.stoneWeightGrams}g | <strong>Net: ${d.netWeightGrams}g</strong></td></tr>
    <tr><th>Appraised Value / ಮೌಲ್ಯ</th><td>₹ ${d.appraisedValueInr.toLocaleString('en-IN')}</td></tr>
    <tr><th>Principal Advanced / ಅಸಲು</th><td><strong>₹ ${d.principalAdvancedInr.toLocaleString('en-IN')}</strong> @ <strong>${d.agreedRoiPercent}% p.a.</strong></td></tr>
    <tr><th>Redemption Due Date / ಬಿಡಿಸಿಕೊಳ್ಳುವ ಕೊನೆಯ ದಿನಾಂಕ</th><td><strong>${escHtml(d.redemptionDueDate)}</strong> (1 Year + 15 Days Statutory Grace)</td></tr>
  </table>
  <div class="notice">
    <strong>Statutory Notice (Karnataka Pawnbrokers Rules, 1966):</strong> Every pledge is redeemable within 1 year plus 15 days grace from the date of pawn. No auction may occur without prior registered post notice.<br/>
    <strong>ಶಾಸನಬದ್ಧ ಸೂಚನೆ:</strong> ಗಿರವಿ ಇಟ್ಟ ದಿನಾಂಕದಿಂದ 1 ವರ್ಷ ಮತ್ತು 15 ದಿನಗಳ ಒಳಗಾಗಿ ಒಡವೆಯನ್ನು ಬಿಡಿಸಿಕೊಳ್ಳಬಹುದು. ನೋಂದಾಯಿತ ಅಂಚೆ ನೋಟಿಸ್ ಇಲ್ಲದೆ ಹರಾಜು ಮಾಡಲಾಗುವುದಿಲ್ಲ.
  </div>
</div>
</body>
</html>`;
}

/** Deterministic Bilingual Karnataka 2025 KFS & Loan Card HTML (Strict 4-Component Fee Table) */
export function renderKarnatakaKfsHtml(d: KaKfsDocumentInput): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>KFS & Loan Card ${escHtml(d.accountNumber)}</title>
<style>
  body { font-family: 'Noto Sans Kannada', 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 24px; font-size: 12px; }
  .card { border: 2px solid #14532d; padding: 16px; max-width: 780px; margin: 0 auto; }
  h1 { margin: 0 0 6px; font-size: 16px; color: #14532d; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #f0fdf4; font-size: 11px; }
</style>
</head>
<body>
<div class="card">
  <h1>KEY FACTS STATEMENT (KFS) &amp; LOAN CARD / ಪ್ರಮುಖ ಸಂಗತಿಗಳ ವಿವರಣೆ</h1>
  <div>${escHtml(d.organizationName)} | Branch: ${escHtml(d.branch.branchName)} (${escHtml(d.branch.district)})</div>
  <div>ML License: <strong>${escHtml(d.branch.mlLicenseNo)}</strong> | DC Reg (KA 2025): <strong>${escHtml(d.branch.ka2025DcRegNo)}</strong></div>
  <div>Grievance Officer: ${escHtml(d.branch.grievanceOfficerName)} (${escHtml(d.branch.grievanceOfficerPhone)} / ${escHtml(d.branch.grievanceOfficerEmail)})</div>
  <table>
    <tr><th>Loan A/C &amp; Borrower</th><td><strong>${escHtml(d.accountNumber)}</strong> — ${escHtml(d.borrowerName)}</td></tr>
    <tr><th>Purpose &amp; Cooling-Off</th><td>${escHtml(d.purpose)} | Cooling-Off Ends: ${escHtml(d.coolingOffEndsAtIso)}</td></tr>
    <tr><th>Principal &amp; Tenure</th><td><strong>₹ ${d.principalInr.toLocaleString('en-IN')}</strong> | ${d.tenureMonths} Months | Monthly EMI: <strong>₹ ${d.emiAmountInr.toLocaleString('en-IN')}</strong></td></tr>
    <tr><th>Effective APR (%)</th><td><strong>${d.aprPercent}% p.a.</strong> (Base ROI: ${d.roiPercent}% p.a.)</td></tr>
  </table>
  <h3 style="margin:14px 0 4px;font-size:13px;">Statutory 4-Component Pricing Table / ಶಾಸನಬದ್ಧ 4-ಭಾಗಗಳ ಶುಲ್ಕ ವಿವರ</h3>
  <table>
    <thead><tr><th>Component (Kannada / English)</th><th>Amount / Rule</th></tr></thead>
    <tbody>
      <tr><td>1. ಬಡ್ಡಿ (Interest)</td><td>${d.roiPercent}% p.a. (Reducing Balance)</td></tr>
      <tr><td>2. ಸಂಸ್ಕರಣಾ ಶುಲ್ಕ (Processing Charge)</td><td>₹ ${d.processingChargeInr.toLocaleString('en-IN')}</td></tr>
      <tr><td>3. ವಿಮಾ ಕಂತು (Insurance Premium)</td><td>₹ ${d.insurancePremiumInr.toLocaleString('en-IN')}</td></tr>
      <tr><td>4. ವಿಳಂಬ ದಂಡ (Delayed Penal Charge)</td><td>${escHtml(d.delayedPenalRuleText || 'Non-compounding; never capitalizes into principal')}</td></tr>
    </tbody>
  </table>
</div>
</body>
</html>`;
}

/** Export Generators for Karnataka ML Rules 1965 Forms 6-7 & Forms 10-12 */
export function buildKaMlForm6And7Csv(rows: Array<Record<string, unknown>>): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['Form_6_7_Annual_Statement', 'Branch_Code', 'Account_No', 'CIF', 'Borrower_Name', 'Opening_Date', 'Principal_Disbursed', 'ROI_Pct', 'Closing_Principal_Balance', 'Closing_Interest_Balance'];
  const lines = rows.map((r) => [
    'FORM_6_7_ANNUAL', r.branch_code, r.account_number, r.cif_number, r.borrower_name,
    r.opening_date, r.principal_amount, r.roi_percent, r.running_principal_balance ?? r.current_balance, r.running_interest_balance ?? 0
  ].map(esc).join(','));
  return [headers.join(','), ...lines].join('\n');
}

export function buildKaMlForm10To12Csv(rows: Array<Record<string, unknown>>): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['Form_10_12_Passbook_Receipt', 'Account_No', 'Batch_Ref', 'Posted_At', 'GL_Code', 'Entry_Type', 'Amount_Inr', 'Running_Principal', 'Running_Interest', 'Narration'];
  const lines = rows.map((r) => [
    'FORM_10_12_RECEIPT', r.account_number, r.batch_ref, r.posted_at, r.gl_code,
    r.entry_type, r.amount, r.running_principal_balance ?? 0, r.running_interest_balance ?? 0, r.narration
  ].map(esc).join(','));
  return [headers.join(','), ...lines].join('\n');
}
