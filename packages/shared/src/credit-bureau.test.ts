import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CreditBureauBorrowerProfile,
  CreditBureauBatchConfig,
  generateCibilTudf,
  generateEquifaxXml,
  calculateRbiSbrProvisioning,
  generateRbiSbrCsv
} from './index.js';

describe('Credit Bureau & RBI SBR Regulatory Engine', () => {
  const sampleProfiles: CreditBureauBorrowerProfile[] = [
    {
      customerId: 'CIF20260010',
      accountNumber: '2020520000000010',
      fullName: 'Anandi Devi Gowda',
      dateOfBirth: '1988-05-12',
      gender: 'FEMALE',
      phone: '9845012345',
      pan: 'ABCDE1234F',
      maskedAadhaar: 'XXXX-XXXX-1234',
      voterIdOrNic: 'KA/04/023/123456',
      addressLine: 'House #42, Main Road',
      villageTaluk: 'Maddur',
      district: 'Mandya',
      stateCode: '29',
      pincode: '571428',
      sanctionDate: '2026-01-15',
      sanctionAmount: 50000,
      currentBalance: 35000,
      overdueAmount: 0,
      daysPastDue: 0,
      emiAmount: 4607,
      repaymentFrequency: 'MONTHLY',
      assetClassification: 'STANDARD',
      lastPaymentDate: '2026-11-10',
      lastPaymentAmount: 4607,
      accountStatus: 'ACTIVE'
    },
    {
      customerId: 'CIF20260011',
      accountNumber: '2020520000000011',
      fullName: 'Parvathamma K.',
      dateOfBirth: '1985-08-22',
      gender: 'FEMALE',
      phone: '9845012346',
      maskedAadhaar: 'XXXX-XXXX-5678',
      addressLine: 'Near Temple, Shivaji Chowk',
      villageTaluk: 'Maddur',
      district: 'Mandya',
      stateCode: '29',
      pincode: '571428',
      sanctionDate: '2026-02-01',
      sanctionAmount: 40000,
      currentBalance: 28000,
      overdueAmount: 4501,
      daysPastDue: 15, // SMA-0
      emiAmount: 4501,
      repaymentFrequency: 'MONTHLY',
      assetClassification: 'SMA_0',
      lastPaymentDate: '2026-10-15',
      lastPaymentAmount: 4501,
      accountStatus: 'ACTIVE'
    },
    {
      customerId: 'CIF20260012',
      accountNumber: '2020520000000012',
      fullName: 'Ramesh Gowda',
      dateOfBirth: '1980-03-10',
      gender: 'MALE',
      phone: '9845098765',
      maskedAadhaar: 'XXXX-XXXX-9999',
      addressLine: 'Crafts Village',
      villageTaluk: 'Channapatna',
      district: 'Ramanagara',
      stateCode: '29',
      pincode: '562160',
      sanctionDate: '2025-11-01',
      sanctionAmount: 60000,
      currentBalance: 42000,
      overdueAmount: 10000,
      daysPastDue: 45, // SMA-1
      emiAmount: 5000,
      repaymentFrequency: 'MONTHLY',
      assetClassification: 'SMA_1',
      lastPaymentDate: '2026-09-15',
      accountStatus: 'ACTIVE'
    }
  ];

  const batchConfig: CreditBureauBatchConfig = {
    memberId: 'NBFC002020',
    memberName: 'GGY FINANCE PVT LTD',
    cycleDate: '2026-11-30'
  };

  it('generates compliant TransUnion CIBIL TUDF v2 format string with correct segments', () => {
    const tudf = generateCibilTudf(sampleProfiles, batchConfig);
    const lines = tudf.split('\n');

    // Header check
    assert.match(lines[0], /^HD\|NBFC002020\|GGY FINANCE PVT LTD\|20261130\|\d{14}\|TUDFv2\.0$/);

    // Personal Identity check (PR)
    const prLines = lines.filter((l) => l.startsWith('PR|'));
    assert.strictEqual(prLines.length, 3);
    assert.ok(prLines[0].includes('ANANDI DEVI GOWDA'));
    assert.ok(prLines[0].includes('XXXX-XXXX-1234'));
    assert.ok(prLines[0].includes('2')); // Female gender code

    // Address check (PA)
    const paLines = lines.filter((l) => l.startsWith('PA|'));
    assert.strictEqual(paLines.length, 3);
    assert.ok(paLines[0].includes('Mandya'));
    assert.ok(paLines[0].includes('29')); // Karnataka state code
    assert.ok(paLines[0].includes('571428'));

    // Account check (AC)
    const acLines = lines.filter((l) => l.startsWith('AC|'));
    assert.strictEqual(acLines.length, 3);
    assert.ok(acLines[0].includes('2020520000000010'));
    assert.ok(acLines[0].includes('|000|')); // Standard DPD 0
    assert.ok(acLines[1].includes('|SMA|')); // SMA-0 DPD 15
    assert.ok(acLines[2].includes('|030|')); // SMA-1 DPD 45

    // Trailer check (TR)
    const trLine = lines[lines.length - 1];
    assert.match(trLine, /^TR\|3\|150000\.00\|105000\.00\|14501\.00\|END_OF_BATCH$/);
  });

  it('generates well-formed Equifax India XML report with summary checksums', () => {
    const xml = generateEquifaxXml(sampleProfiles, batchConfig);

    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes('<EquifaxCreditReportBatch'));
    assert.ok(xml.includes('<MemberID>NBFC002020</MemberID>'));
    assert.ok(xml.includes('<MemberName>GGY FINANCE PVT LTD</MemberName>'));
    assert.ok(xml.includes('<TotalRecords>3</TotalRecords>'));
    assert.ok(xml.includes('<FullName>Anandi Devi Gowda</FullName>'));
    assert.ok(xml.includes('<TotalSanctionedAmount>150000.00</TotalSanctionedAmount>'));
    assert.ok(xml.includes('<TotalOutstandingBalance>105000.00</TotalOutstandingBalance>'));
    assert.ok(xml.includes('</EquifaxCreditReportBatch>'));
  });

  it('calculates RBI Scale Based Regulation (SBR) asset classification and mandatory provisioning accurately', () => {
    const sbr = calculateRbiSbrProvisioning(sampleProfiles, {
      nbfcName: 'GGY FINANCE PRIVATE LIMITED',
      nbfcRegistrationNo: 'N-14.03291'
    });

    assert.strictEqual(sbr.totalBorrowers, 3);
    assert.strictEqual(sbr.totalAum, 105000);
    assert.strictEqual(sbr.standardExposure, 35000);
    assert.strictEqual(sbr.sma0Exposure, 28000);
    assert.strictEqual(sbr.sma1Exposure, 42000);
    assert.strictEqual(sbr.grossNpaExposure, 0);

    // Standard provision: 35000 * 0.0025 = 87.5 => 88
    assert.strictEqual(sbr.standardProvision, 88);
    // SMA-0 provision: 28000 * 0.0025 = 70
    assert.strictEqual(sbr.sma0Provision, 70);
    // SMA-1 provision: 42000 * 0.05 = 2100
    assert.strictEqual(sbr.sma1Provision, 2100);

    assert.strictEqual(sbr.grossNpaPercentage, 0);
    assert.ok(sbr.crarTier1Ratio >= 15.0); // Conforms to RBI Base Layer capital adequacy
  });

  it('generates compliant RBI Form SBR-BL CSV output for regulatory inspections', () => {
    const sbr = calculateRbiSbrProvisioning(sampleProfiles);
    const csv = generateRbiSbrCsv(sbr);

    assert.ok(csv.includes('RESERVE BANK OF INDIA - DEPARTMENT OF SUPERVISION'));
    assert.ok(csv.includes('FORM SBR-BL: RETURN ON ASSET CLASSIFICATION'));
    assert.ok(csv.includes('Standard (Current),0 Days,1,35000,0.25%'));
    assert.ok(csv.includes('SMA-0 (Sub-Stress),1-30 Days,1,28000,0.25%'));
    assert.ok(csv.includes('SMA-1 (Medium Stress),31-60 Days,1,42000,5.00%'));
    assert.ok(csv.includes('Capital Adequacy Ratio (CRAR Tier 1 Minimum: 15.00%): 24.8%'));
  });
});
