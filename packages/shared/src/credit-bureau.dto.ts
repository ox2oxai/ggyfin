export interface CreditBureauBorrowerProfile {
  customerId: string;
  accountNumber: string;
  fullName: string;
  dateOfBirth?: string; // YYYY-MM-DD
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  phone: string; // 10 digits
  pan?: string;
  maskedAadhaar?: string; // XXXX-XXXX-1234
  voterIdOrNic?: string;
  addressLine: string;
  villageTaluk: string;
  district: string;
  stateCode: string; // default "29" (Karnataka)
  pincode: string;
  sanctionDate: string; // YYYY-MM-DD
  sanctionAmount: number;
  currentBalance: number;
  overdueAmount: number;
  daysPastDue: number;
  emiAmount: number;
  repaymentFrequency: 'MONTHLY' | 'WEEKLY';
  assetClassification: 'STANDARD' | 'SMA_0' | 'SMA_1' | 'SMA_2' | 'SUB_STANDARD' | 'DOUBTFUL' | 'LOSS';
  lastPaymentDate?: string; // YYYY-MM-DD
  lastPaymentAmount?: number;
  accountStatus: 'ACTIVE' | 'CLOSED' | 'SUSPENDED';
}

export interface CreditBureauBatchConfig {
  memberId: string; // e.g. "NBFC002020"
  memberName: string; // e.g. "GGY FINANCE PVT LTD"
  cycleDate: string; // YYYY-MM-DD
}

export interface RbiSbrProvisioningReturn {
  reportingDate: string;
  nbfcName: string;
  nbfcRegistrationNo: string;
  standardExposure: number;
  standardCount: number;
  standardProvision: number; // 0.25%
  sma0Exposure: number;
  sma0Count: number;
  sma0Provision: number; // 0.25%
  sma1Exposure: number;
  sma1Count: number;
  sma1Provision: number; // 5.0%
  sma2Exposure: number;
  sma2Count: number;
  sma2Provision: number; // 10.0%
  grossNpaExposure: number;
  grossNpaCount: number;
  grossNpaProvision: number; // 15.0%
  totalAum: number;
  totalBorrowers: number;
  totalStatutoryProvision: number;
  grossNpaPercentage: number;
  netNpaPercentage: number;
  crarTier1Ratio: number;
}
