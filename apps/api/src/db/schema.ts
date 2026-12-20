import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  timestamp,
  numeric,
  integer,
  date,
  jsonb,
  bigserial,
  pgEnum,
  index,
  unique,
  type AnyPgColumn
} from 'drizzle-orm/pg-core';

// 1. Staff User Roles
export const userRoleEnum = pgEnum('user_role', [
  'SUPER_ADMIN_IT',
  'SYSTEM_ADMIN',
  'BRANCH_MANAGER',
  'AUTHORIZER',
  'FIELD_OFFICER'
]);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  staffNumber: varchar('staff_number', { length: 30 }).unique(),
  username: varchar('username', { length: 50 }).notNull().unique(),
  fullName: varchar('full_name', { length: 150 }).default('System Administrator').notNull(),
  email: varchar('email', { length: 100 }).notNull().unique(),
  phone: varchar('phone', { length: 15 }).notNull(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  role: userRoleEnum('role').notNull(),
  branchCode: varchar('branch_code', { length: 20 }).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  mustResetPassword: boolean('must_reset_password').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_users_created_at: index('idx_users_created_at').on(table.createdAt)
}));

// 2. Customers Master Profile (CIF Master — 1 Customer : Many Accounts)
export const customers = pgTable('customers', {
  id: uuid('id').defaultRandom().primaryKey(),
  cifNumber: varchar('cif_number', { length: 30 }).notNull().unique(),
  firstName: varchar('first_name', { length: 50 }),
  middleName: varchar('middle_name', { length: 50 }),
  lastName: varchar('last_name', { length: 50 }),
  fullName: varchar('full_name', { length: 150 }).notNull(),
  fatherOrSpouseName: varchar('father_or_spouse_name', { length: 120 }),
  phone: varchar('phone', { length: 15 }).notNull(),
  alternatePhone: varchar('alternate_phone', { length: 15 }),
  email: varchar('email', { length: 254 }),
  dob: date('dob').notNull(),
  gender: varchar('gender', { length: 10 }).notNull(),
  maritalStatus: varchar('marital_status', { length: 20 }),
  occupation: varchar('occupation', { length: 60 }),
  annualHouseholdIncome: numeric('annual_household_income', { precision: 15, scale: 2 }),
  addressLine: text('address_line').notNull(),
  villageTaluk: varchar('village_taluk', { length: 80 }),
  district: varchar('district', { length: 80 }),
  pincode: varchar('pincode', { length: 10 }).notNull(),
  state: varchar('state', { length: 50 }).notNull(),
  panOrForm60: varchar('pan_or_form60', { length: 15 }),
  ckycNumber: varchar('ckyc_number', { length: 20 }),
  pepDeclared: boolean('pep_declared').default(false).notNull(),
  kycCompletionStatus: varchar('kyc_completion_status', { length: 30 }).default('COMPLETE').notNull(),
  consentGranted: boolean('consent_granted').default(true).notNull(),
  consentGrantedAt: timestamp('consent_granted_at', { withTimezone: true }).defaultNow(),
  createdByUserId: uuid('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_customers_phone: index('idx_customers_phone').on(table.phone),
  idx_customers_name: index('idx_customers_name').on(table.lastName, table.firstName),
  idx_customers_geo: index('idx_customers_geo').on(table.villageTaluk, table.district),
  idx_customers_created_at: index('idx_customers_created_at').on(table.createdAt)
}));

// 3. KYC Documents Vault (Encrypted & Masked)
export const kycDocTypeEnum = pgEnum('kyc_doc_type', [
  'AADHAAR',
  'PAN',
  'VOTER_ID',
  'CUSTOMER_PHOTO',
  'SIGNATURE'
]);

export const kycStatusEnum = pgEnum('kyc_status', [
  'PENDING',
  'VERIFIED',
  'REJECTED'
]);

export const kycDocuments = pgTable('kyc_documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  customerId: uuid('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  docType: kycDocTypeEnum('doc_type').notNull(),
  maskedIdentifier: varchar('masked_identifier', { length: 50 }).notNull(),
  storagePath: varchar('storage_path', { length: 255 }).notNull(),
  encryptionAlgorithm: varchar('encryption_algorithm', { length: 30 })
    .default('AES-256-GCM')
    .notNull(),
  status: kycStatusEnum('status').default('PENDING').notNull(),
  verifiedByUserId: uuid('verified_by_user_id').references(() => users.id),
  verificationNotes: text('verification_notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_kyc_documents_customer_created: index('idx_kyc_documents_customer_created').on(table.customerId, table.createdAt)
}));

// 4. Accounts (Double-Entry Core Account Master)
export const accountTypeEnum = pgEnum('account_type', [
  'LOAN',
  'SAVINGS',
  'WALLET',
  'FD',
  'RD',
  'PIGMY',
  'SHG'
]);

export const accountStatusEnum = pgEnum('account_status', [
  'DRAFT',
  'PENDING_APPROVAL',
  'ACTIVE',
  'DORMANT',
  'FROZEN',
  'MATURED_UNCLAIMED',
  'SUSPENDED',
  'CLOSED'
]);

export const modeOfOperationEnum = pgEnum('mode_of_operation', [
  'SELF',
  'JOINT_EITHER',
  'JOINT_ALL',
  'SHG_SIGNATORIES'
]);

export const accounts = pgTable('accounts', {
  id: uuid('id').defaultRandom().primaryKey(),
  accountNumber: varchar('account_number', { length: 30 }).notNull().unique(),
  legacyAccountNumber: varchar('legacy_account_number', { length: 20 }).unique(),
  customerId: uuid('customer_id').references(() => customers.id).notNull(),
  branchCode: varchar('branch_code', { length: 20 }).default('2020').notNull(),
  schemeCode: varchar('scheme_code', { length: 30 }),
  accountType: accountTypeEnum('account_type').default('LOAN').notNull(),
  modeOfOperation: modeOfOperationEnum('mode_of_operation').default('SELF').notNull(),
  openingDate: date('opening_date').defaultNow().notNull(),
  status: accountStatusEnum('status').default('DRAFT').notNull(),
  currentBalance: numeric('current_balance', { precision: 15, scale: 2 })
    .default('0.00')
    .notNull(),
  currency: varchar('currency', { length: 3 }).default('INR').notNull(),
  makerUserId: uuid('maker_user_id').references(() => users.id),
  approvedByUserId: uuid('approved_by_user_id').references(() => users.id),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_accounts_customer_id: index('idx_accounts_customer_id').on(table.customerId),
  idx_accounts_status: index('idx_accounts_status').on(table.status),
  idx_accounts_legacy_no: index('idx_accounts_legacy_no').on(table.legacyAccountNumber),
  idx_accounts_branch_status: index('idx_accounts_branch_status').on(table.branchCode, table.status),
  idx_accounts_type_status: index('idx_accounts_type_status').on(table.accountType, table.status),
  idx_accounts_opening_date: index('idx_accounts_opening_date').on(table.openingDate),
  idx_accounts_status_created: index('idx_accounts_status_created').on(table.status, table.createdAt),
  idx_accounts_created_at: index('idx_accounts_created_at').on(table.createdAt)
}));

// 5. Loan Specific Details
export const loanDetails = pgTable('loan_details', {
  accountId: uuid('account_id')
    .primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  schemeCode: varchar('scheme_code', { length: 30 }),
  loanPurpose: varchar('loan_purpose', { length: 100 }).notNull(),
  principalAmount: numeric('principal_amount', { precision: 15, scale: 2 }).notNull(),
  interestRatePercent: numeric('interest_rate_percent', { precision: 5, scale: 2 }).notNull(),
  interestType: varchar('interest_type', { length: 25 }).default('REDUCING_BALANCE').notNull(),
  tenureMonths: integer('tenure_months').notNull(),
  repaymentFrequency: varchar('repayment_frequency', { length: 20 }).default('MONTHLY').notNull(),
  emiAmount: numeric('emi_amount', { precision: 15, scale: 2 }).notNull(),
  processingFee: numeric('processing_fee', { precision: 15, scale: 2 }).default('0.00').notNull(),
  disbursedAmount: numeric('disbursed_amount', { precision: 15, scale: 2 })
    .default('0.00')
    .notNull(),
  disbursedAt: timestamp('disbursed_at', { withTimezone: true }),
  disbursementMode: varchar('disbursement_mode', { length: 25 }),
  issuedChequeId: uuid('issued_cheque_id').references((): AnyPgColumn => issuedCheques.id),
  firstEmiDate: date('first_emi_date'),
  maturityDate: date('maturity_date'),
  principalOutstanding: numeric('principal_outstanding', { precision: 15, scale: 2 }).default('0.00').notNull(),
  interestOutstanding: numeric('interest_outstanding', { precision: 15, scale: 2 }).default('0.00').notNull(),
  penalInterestOutstanding: numeric('penal_interest_outstanding', { precision: 15, scale: 2 }).default('0.00').notNull(),
  overdueAmount: numeric('overdue_amount', { precision: 15, scale: 2 }).default('0.00').notNull(),
  daysPastDue: integer('days_past_due').default(0).notNull(),
  assetClassification: varchar('asset_classification', { length: 30 }).default('STANDARD').notNull(),
  collateralType: varchar('collateral_type', { length: 30 }).default('UNSECURED').notNull(),
  pledgedFdId: uuid('pledged_fd_id').references((): AnyPgColumn => fixedDeposits.id),
  closedDate: date('closed_date'),
  closureType: varchar('closure_type', { length: 30 }),
  nocNumber: varchar('noc_number', { length: 40 }).unique()
});

// 6. Transactions & Ledger (Strict ACID with row-level locks)
export const transactionTypeEnum = pgEnum('transaction_type', ['CREDIT', 'DEBIT']);
export const paymentModeEnum = pgEnum('payment_mode', ['UPI', 'CASH', 'NEFT_IMPS', 'BANK_TRANSFER']);

export const transactions = pgTable('transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  accountId: uuid('account_id').references(() => accounts.id).notNull(),
  txnRefNumber: varchar('txn_ref_number', { length: 64 }).notNull().unique(),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  txnType: transactionTypeEnum('txn_type').notNull(),
  mode: paymentModeEnum('mode').notNull(),
  balanceAfter: numeric('balance_after', { precision: 15, scale: 2 }).notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_transactions_account_id: index('idx_transactions_account_id').on(table.accountId),
  idx_transactions_created_at: index('idx_transactions_created_at').on(table.createdAt),
  idx_transactions_account_created: index('idx_transactions_account_created').on(table.accountId, table.createdAt)
}));

// 7. Cash Receipts (Dual Maker-Checker for Field Cash Collections)
export const receiptStatusEnum = pgEnum('receipt_status', [
  'COLLECTED_PENDING_APPROVAL',
  'VERIFIED_AND_DEPOSITED',
  'DISCREPANCY'
]);

export const cashReceipts = pgTable('cash_receipts', {
  id: uuid('id').defaultRandom().primaryKey(),
  transactionId: uuid('transaction_id').references(() => transactions.id),
  accountId: uuid('account_id').references(() => accounts.id).notNull(),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  collectedByUserId: uuid('collected_by_user_id').references(() => users.id).notNull(),
  verifiedByUserId: uuid('verified_by_user_id').references(() => users.id),
  status: receiptStatusEnum('status').default('COLLECTED_PENDING_APPROVAL').notNull(),
  receiptNumber: varchar('receipt_number', { length: 30 }).notNull().unique(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_cash_receipts_account_id: index('idx_cash_receipts_account_id').on(table.accountId),
  idx_cash_receipts_status: index('idx_cash_receipts_status').on(table.status),
  idx_cash_receipts_collected_by: index('idx_cash_receipts_collected_by').on(table.collectedByUserId)
}));

// 8. Immutable Audit Trail (Append-Only)
export const auditLogs = pgTable('audit_logs', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: uuid('user_id').references(() => users.id),
  category: varchar('category', { length: 50 }).default('OPERATIONAL_BANKING_EVENT').notNull(),
  action: varchar('action', { length: 100 }).notNull(),
  entityType: varchar('entity_type', { length: 50 }).notNull(),
  entityId: varchar('entity_id', { length: 50 }).notNull(),
  ipAddress: varchar('ip_address', { length: 45 }).notNull(),
  userAgent: text('user_agent'),
  payloadBefore: jsonb('payload_before'),
  payloadAfter: jsonb('payload_after'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_audit_logs_created_at: index('idx_audit_logs_created_at').on(table.createdAt),
  idx_audit_logs_user_id: index('idx_audit_logs_user_id').on(table.userId)
}));

// 9. Mutual Fund Asset Management Companies (AMCs)
export const mutualFundAmcs = pgTable('mutual_fund_amcs', {
  id: uuid('id').defaultRandom().primaryKey(),
  amcCode: varchar('amc_code', { length: 50 }).notNull().unique(),
  amcName: varchar('amc_name', { length: 150 }).notNull(),
  officialWebsiteUrl: text('official_website_url').notNull(),
  supportPhone: varchar('support_phone', { length: 50 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// 10. Mutual Fund Schemes Master
export const mutualFundSchemes = pgTable('mutual_fund_schemes', {
  id: uuid('id').defaultRandom().primaryKey(),
  amfiSchemeCode: varchar('amfi_scheme_code', { length: 30 }).notNull().unique(),
  isinGrowth: varchar('isin_growth', { length: 30 }),
  isinDivPayout: varchar('isin_div_payout', { length: 30 }),
  isinDivReinvestment: varchar('isin_div_reinvestment', { length: 30 }),
  schemeName: varchar('scheme_name', { length: 255 }).notNull(),
  amcId: uuid('amc_id').references(() => mutualFundAmcs.id).notNull(),
  category: varchar('category', { length: 50 }).notNull(),
  subCategory: varchar('sub_category', { length: 80 }).notNull(),
  planType: varchar('plan_type', { length: 20 }).default('Regular').notNull(),
  optionType: varchar('option_type', { length: 20 }).default('Growth').notNull(),
  latestNav: numeric('latest_nav', { precision: 12, scale: 4 }),
  latestNavDate: date('latest_nav_date'),
  benchmarkName: varchar('benchmark_name', { length: 150 }),
  expenseRatio: numeric('expense_ratio', { precision: 5, scale: 2 }),
  riskometer: varchar('riskometer', { length: 30 }).default('Moderate'),
  inceptionDate: date('inception_date'),
  status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
  source: varchar('source', { length: 50 }).default('AMFI_INDIA').notNull(),
  lastUpdatedAt: timestamp('last_updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_mf_schemes_amfi: index('idx_mf_schemes_amfi').on(table.amfiSchemeCode),
  idx_mf_schemes_category: index('idx_mf_schemes_category').on(table.category),
  idx_mf_schemes_amc: index('idx_mf_schemes_amc').on(table.amcId)
}));

// 11. Historical Net Asset Value (NAV) Series
export const mutualFundNavHistory = pgTable('mutual_fund_nav_history', {
  id: uuid('id').defaultRandom().primaryKey(),
  schemeId: uuid('scheme_id').references(() => mutualFundSchemes.id, { onDelete: 'cascade' }).notNull(),
  nav: numeric('nav', { precision: 12, scale: 4 }).notNull(),
  navDate: date('nav_date').notNull(),
  source: varchar('source', { length: 50 }).default('AMFI_INDIA').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_mf_nav_scheme_date: index('idx_mf_nav_scheme_date').on(table.schemeId, table.navDate)
}));

// 12. Mutual Fund Ingestion & Synchronization Audit Log
export const mutualFundSyncLogs = pgTable('mutual_fund_sync_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  source: varchar('source', { length: 50 }).default('AMFI_INDIA').notNull(),
  syncStartedAt: timestamp('sync_started_at', { withTimezone: true }).defaultNow().notNull(),
  syncCompletedAt: timestamp('sync_completed_at', { withTimezone: true }),
  recordsProcessed: integer('records_processed').default(0).notNull(),
  recordsInserted: integer('records_inserted').default(0).notNull(),
  recordsUpdated: integer('records_updated').default(0).notNull(),
  recordsRejected: integer('records_rejected').default(0).notNull(),
  status: varchar('status', { length: 20 }).default('SUCCESS').notNull(),
  errorDetails: text('error_details')
});

// 13. Institutional Platform & Merchant Configuration
export const institutionConfig = pgTable('institution_config', {
  id: varchar('id', { length: 50 }).primaryKey().default('PRIMARY_CONFIG'),
  organizationName: varchar('organization_name', { length: 150 }).notNull(),
  platformTagline: text('platform_tagline'),
  registrationNumber: varchar('registration_number', { length: 50 }),
  supportEmail: varchar('support_email', { length: 100 }),
  supportPhone: varchar('support_phone', { length: 20 }),
  nodalOfficerName: varchar('nodal_officer_name', { length: 100 }),
  nodalOfficerContact: varchar('nodal_officer_contact', { length: 150 }),
  headOfficeAddress: text('head_office_address'),
  logoUrl: text('logo_url'),
  upiVpa: varchar('upi_vpa', { length: 100 }),
  upiPayeeName: varchar('upi_payee_name', { length: 150 }),
  upiMerchantCode: varchar('upi_merchant_code', { length: 20 }),
  upiAccountNumber: varchar('upi_account_number', { length: 50 }),
  qrImageUrl: text('qr_image_url'),
  enablePublicQr: boolean('enable_public_qr').default(true).notNull(),
  collectionInstructions: text('collection_instructions'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// 14. Physical Branch Network & Service Outlets (SOL)
export const branches = pgTable('branches', {
  id: uuid('id').defaultRandom().primaryKey(),
  solId: varchar('sol_id', { length: 20 }).notNull().unique(),
  name: varchar('name', { length: 150 }).notNull(),
  type: varchar('type', { length: 50 }).notNull(),
  address: text('address').notNull(),
  manager: varchar('manager', { length: 100 }).notNull(),
  phone: varchar('phone', { length: 20 }).notNull(),
  email: varchar('email', { length: 100 }).notNull(),
  operatingHours: varchar('operating_hours', { length: 100 }).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// 15. Micro-Lending Credit Schemes
export const creditSchemes = pgTable('credit_schemes', {
  id: uuid('id').defaultRandom().primaryKey(),
  schemeCode: varchar('scheme_code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 150 }).notNull(),
  minAmount: numeric('min_amount', { precision: 12, scale: 2 }).notNull(),
  maxAmount: numeric('max_amount', { precision: 12, scale: 2 }).notNull(),
  interestRate: numeric('interest_rate', { precision: 5, scale: 2 }).notNull(),
  defaultTenureMonths: integer('default_tenure_months').notNull(),
  minTenureMonths: integer('min_tenure_months').notNull(),
  maxTenureMonths: integer('max_tenure_months').notNull(),
  frequency: varchar('frequency', { length: 50 }).notNull(),
  purpose: text('purpose').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// 16. Mandatory Account Nominees (RBI Banking & NBFC Norms)
export const accountNominees = pgTable('account_nominees', {
  id: uuid('id').defaultRandom().primaryKey(),
  accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }).notNull().unique(),
  nomineeOptOut: boolean('nominee_opt_out').default(false).notNull(),
  nomineeName: varchar('nominee_name', { length: 120 }),
  relationship: varchar('relationship', { length: 40 }),
  nomineeDob: date('nominee_dob'),
  guardianName: varchar('guardian_name', { length: 120 }),
  guardianRelationship: varchar('guardian_relationship', { length: 40 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_nominees_account_id: index('idx_nominees_account_id').on(table.accountId)
}));

// 17. Cheque Books & Issued Cheques Register
export const chequeBookStatusEnum = pgEnum('cheque_book_status', [
  'ACTIVE',
  'EXHAUSTED',
  'CANCELLED'
]);

export const chequeBooks = pgTable('cheque_books', {
  id: uuid('id').defaultRandom().primaryKey(),
  bankName: varchar('bank_name', { length: 100 }).notNull(),
  bankAccountNumber: varchar('bank_account_number', { length: 40 }).notNull(),
  ifscCode: varchar('ifsc_code', { length: 15 }).notNull(),
  branchCode: varchar('branch_code', { length: 20 }).default('2020').notNull(),
  startLeafNo: varchar('start_leaf_no', { length: 10 }).notNull(),
  endLeafNo: varchar('end_leaf_no', { length: 10 }).notNull(),
  status: chequeBookStatusEnum('status').default('ACTIVE').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const chequePurposeEnum = pgEnum('cheque_purpose', [
  'LOAN_DISBURSEMENT',
  'PIGMY_CLOSING',
  'FD_MATURITY',
  'RD_MATURITY',
  'REFUND',
  'VENDOR_EXPENSE',
  'OTHER'
]);

export const chequeStatusEnum = pgEnum('cheque_status', [
  'ISSUED',
  'PRESENTED',
  'CLEARED',
  'BOUNCED',
  'STOP_PAYMENT',
  'CANCELLED',
  'STALE'
]);

export const issuedCheques = pgTable('issued_cheques', {
  id: uuid('id').defaultRandom().primaryKey(),
  chequeBookId: uuid('cheque_book_id').references(() => chequeBooks.id),
  chequeNumber: varchar('cheque_number', { length: 10 }).notNull(),
  customerId: uuid('customer_id').references(() => customers.id),
  accountId: uuid('account_id').references(() => accounts.id),
  payeeName: varchar('payee_name', { length: 150 }).notNull(),
  issuedDate: date('issued_date').notNull(),
  expiryDate: date('expiry_date').notNull(),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  purpose: chequePurposeEnum('purpose').notNull(),
  chequeType: varchar('cheque_type', { length: 25 }).default('ACCOUNT_PAYEE').notNull(),
  status: chequeStatusEnum('status').default('ISSUED').notNull(),
  clearedDate: date('cleared_date'),
  bankClearingRef: varchar('bank_clearing_ref', { length: 64 }),
  transactionId: uuid('transaction_id').references(() => transactions.id),
  makerUserId: uuid('maker_user_id').references(() => users.id).notNull(),
  authorizedByUserId: uuid('authorized_by_user_id').references(() => users.id),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_issued_cheques_number: index('idx_issued_cheques_number').on(table.chequeNumber),
  idx_issued_cheques_status: index('idx_issued_cheques_status').on(table.status)
}));

// 18. Fixed Deposits (FD)
export const fixedDeposits = pgTable('fixed_deposits', {
  id: uuid('id').defaultRandom().primaryKey(),
  accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }).notNull().unique(),
  fdReceiptNumber: varchar('fd_receipt_number', { length: 30 }).notNull().unique(),
  principalAmount: numeric('principal_amount', { precision: 15, scale: 2 }).notNull(),
  depositDate: date('deposit_date').notNull(),
  tenureMonths: integer('tenure_months').notNull(),
  maturityDate: date('maturity_date').notNull(),
  closedDate: date('closed_date'),
  roiPercent: numeric('roi_percent', { precision: 5, scale: 2 }).notNull(),
  isSeniorCitizen: boolean('is_senior_citizen').default(false).notNull(),
  compoundingFrequency: varchar('compounding_frequency', { length: 20 }).default('QUARTERLY').notNull(),
  payoutMode: varchar('payout_mode', { length: 25 }).default('CUMULATIVE').notNull(),
  expectedInterest: numeric('expected_interest', { precision: 15, scale: 2 }).notNull(),
  totalPayable: numeric('total_payable', { precision: 15, scale: 2 }).notNull(),
  amountPaid: numeric('amount_paid', { precision: 15, scale: 2 }).default('0.00').notNull(),
  balancePayable: numeric('balance_payable', { precision: 15, scale: 2 }).notNull(),
  isPrematureClosure: boolean('is_premature_closure').default(false).notNull(),
  penaltyRoiPercent: numeric('penalty_roi_percent', { precision: 4, scale: 2 }).default('0.00').notNull(),
  maturityInstruction: varchar('maturity_instruction', { length: 30 }).default('PAYOUT').notNull(),
  form15g15hSubmitted: boolean('form_15g_15h_submitted').default(false).notNull(),
  tdsDeducted: numeric('tds_deducted', { precision: 15, scale: 2 }).default('0.00').notNull(),
  isLienMarked: boolean('is_lien_marked').default(false).notNull(),
  lienLoanAccountId: uuid('lien_loan_account_id').references(() => accounts.id),
  settlementChequeId: uuid('settlement_cheque_id').references(() => issuedCheques.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_fd_account_id: index('idx_fd_account_id').on(table.accountId),
  idx_fd_maturity_date: index('idx_fd_maturity_date').on(table.maturityDate),
  idx_fd_open_maturity: index('idx_fd_open_maturity').on(table.closedDate, table.maturityDate)
}));

// 19. Recurring Deposits (RD)
export const recurringDeposits = pgTable('recurring_deposits', {
  id: uuid('id').defaultRandom().primaryKey(),
  accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }).notNull().unique(),
  rdCertificateNumber: varchar('rd_certificate_number', { length: 30 }).notNull().unique(),
  monthlyInstallment: numeric('monthly_installment', { precision: 15, scale: 2 }).notNull(),
  tenureMonths: integer('tenure_months').notNull(),
  roiPercent: numeric('roi_percent', { precision: 5, scale: 2 }).notNull(),
  compoundingFrequency: varchar('compounding_frequency', { length: 20 }).default('QUARTERLY').notNull(),
  openingDate: date('opening_date').notNull(),
  maturityDate: date('maturity_date').notNull(),
  dueDayOfMonth: integer('due_day_of_month').default(10).notNull(),
  graceDays: integer('grace_days').default(5).notNull(),
  lateFeePerMonth: numeric('late_fee_per_month', { precision: 10, scale: 2 }).default('0.00').notNull(),
  installmentsPaid: integer('installments_paid').default(0).notNull(),
  totalPrincipalDeposited: numeric('total_principal_deposited', { precision: 15, scale: 2 }).default('0.00').notNull(),
  interestAccrued: numeric('interest_accrued', { precision: 15, scale: 2 }).default('0.00').notNull(),
  maturityValue: numeric('maturity_value', { precision: 15, scale: 2 }).notNull(),
  closedDate: date('closed_date'),
  settlementChequeId: uuid('settlement_cheque_id').references(() => issuedCheques.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_rd_account_id: index('idx_rd_account_id').on(table.accountId)
}));

export const rdInstallments = pgTable('rd_installments', {
  id: uuid('id').defaultRandom().primaryKey(),
  rdId: uuid('rd_id').references(() => recurringDeposits.id, { onDelete: 'cascade' }).notNull(),
  installmentNumber: integer('installment_number').notNull(),
  dueDate: date('due_date').notNull(),
  amountDue: numeric('amount_due', { precision: 15, scale: 2 }).notNull(),
  amountPaid: numeric('amount_paid', { precision: 15, scale: 2 }).default('0.00').notNull(),
  lateFee: numeric('late_fee', { precision: 10, scale: 2 }).default('0.00').notNull(),
  paidDate: date('paid_date'),
  status: varchar('status', { length: 20 }).default('PENDING').notNull(),
  transactionId: uuid('transaction_id').references(() => transactions.id)
}, (table) => ({
  idx_rd_inst_rd_id: index('idx_rd_inst_rd_id').on(table.rdId),
  uq_rd_inst_number: unique('uq_rd_inst_number').on(table.rdId, table.installmentNumber)
}));

// 20. Loan Guarantors & Repayment Schedule
export const loanGuarantors = pgTable('loan_guarantors', {
  id: uuid('id').defaultRandom().primaryKey(),
  loanAccountId: uuid('loan_account_id').references(() => accounts.id, { onDelete: 'cascade' }).notNull(),
  guarantorCustomerId: uuid('guarantor_customer_id').references(() => customers.id),
  fullName: varchar('full_name', { length: 150 }).notNull(),
  mobileNumber: varchar('mobile_number', { length: 15 }).notNull(),
  relationship: varchar('relationship', { length: 50 }),
  addressLine: text('address_line'),
  maskedAadhaar: varchar('masked_aadhaar', { length: 20 }),
  panNumber: varchar('pan_number', { length: 15 }),
  dpdpConsent: boolean('dpdp_consent').default(true).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_loan_guarantors_loan_id: index('idx_loan_guarantors_loan_id').on(table.loanAccountId),
  idx_loan_guarantors_mobile: index('idx_loan_guarantors_mobile').on(table.mobileNumber)
}));

export const loanRepaymentSchedule = pgTable('loan_repayment_schedule', {
  id: uuid('id').defaultRandom().primaryKey(),
  loanAccountId: uuid('loan_account_id').references(() => accounts.id, { onDelete: 'cascade' }).notNull(),
  installmentNumber: integer('installment_number').notNull(),
  dueDate: date('due_date').notNull(),
  openingPrincipal: numeric('opening_principal', { precision: 15, scale: 2 }).notNull(),
  emiAmount: numeric('emi_amount', { precision: 15, scale: 2 }).notNull(),
  principalComponent: numeric('principal_component', { precision: 15, scale: 2 }).notNull(),
  interestComponent: numeric('interest_component', { precision: 15, scale: 2 }).notNull(),
  closingPrincipal: numeric('closing_principal', { precision: 15, scale: 2 }).notNull(),
  amountPaid: numeric('amount_paid', { precision: 15, scale: 2 }).default('0.00').notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  status: varchar('status', { length: 20 }).default('PENDING').notNull()
}, (table) => ({
  idx_loan_sched_account_id: index('idx_loan_sched_account_id').on(table.loanAccountId),
  idx_loan_sched_due_date: index('idx_loan_sched_due_date').on(table.dueDate),
  idx_loan_sched_status_due: index('idx_loan_sched_status_due').on(table.status, table.dueDate),
  uq_loan_sched_installment: unique('uq_loan_sched_installment').on(table.loanAccountId, table.installmentNumber)
}));

// 21. Pigmy / Daily Deposit Accounts & Collections
export const pigmyAccounts = pgTable('pigmy_accounts', {
  id: uuid('id').defaultRandom().primaryKey(),
  accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }).notNull().unique(),
  assignedAgentUserId: uuid('assigned_agent_user_id').references(() => users.id),
  expectedDailyAmount: numeric('expected_daily_amount', { precision: 15, scale: 2 }).notNull(),
  tenureMonths: integer('tenure_months').default(12).notNull(),
  roiPercent: numeric('roi_percent', { precision: 5, scale: 2 }).default('4.00').notNull(),
  prematureCommissionPercent: numeric('premature_commission_percent', { precision: 5, scale: 2 }).default('3.00').notNull(),
  openingDate: date('opening_date').notNull(),
  maturityDate: date('maturity_date').notNull(),
  totalDeposited: numeric('total_deposited', { precision: 15, scale: 2 }).default('0.00').notNull(),
  interestAccrued: numeric('interest_accrued', { precision: 15, scale: 2 }).default('0.00').notNull(),
  closedDate: date('closed_date'),
  issuedChequeId: uuid('issued_cheque_id').references(() => issuedCheques.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_pigmy_account_id: index('idx_pigmy_account_id').on(table.accountId),
  idx_pigmy_agent_id: index('idx_pigmy_agent_id').on(table.assignedAgentUserId)
}));

export const pigmyCollections = pgTable('pigmy_collections', {
  id: uuid('id').defaultRandom().primaryKey(),
  pigmyAccountId: uuid('pigmy_account_id').references(() => pigmyAccounts.id, { onDelete: 'cascade' }).notNull(),
  collectionDate: date('collection_date').notNull(),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  paymentMode: paymentModeEnum('payment_mode').default('CASH').notNull(),
  receiptNumber: varchar('receipt_number', { length: 40 }).notNull().unique(),
  collectedByAgentId: uuid('collected_by_agent_id').references(() => users.id).notNull(),
  verifiedByManagerId: uuid('verified_by_manager_id').references(() => users.id),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  transactionId: uuid('transaction_id').references(() => transactions.id),
  offlineClientId: varchar('offline_client_id', { length: 64 }).unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_pigmy_col_date: index('idx_pigmy_col_date').on(table.collectionDate),
  idx_pigmy_col_account: index('idx_pigmy_col_account').on(table.pigmyAccountId),
  idx_pigmy_col_account_date: index('idx_pigmy_col_account_date').on(table.pigmyAccountId, table.collectionDate),
  idx_pigmy_col_agent_date: index('idx_pigmy_col_agent_date').on(table.collectedByAgentId, table.collectionDate)
}));

// 22. Double-Entry General Ledger (Chart of Accounts & Journal Entries)
export const glAccounts = pgTable('gl_accounts', {
  id: uuid('id').defaultRandom().primaryKey(),
  glCode: varchar('gl_code', { length: 20 }).notNull().unique(),
  glName: varchar('gl_name', { length: 120 }).notNull(),
  glCategory: varchar('gl_category', { length: 30 }).notNull(),
  currentBalance: numeric('current_balance', { precision: 18, scale: 2 }).default('0.00').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const glJournalEntries = pgTable('gl_journal_entries', {
  id: uuid('id').defaultRandom().primaryKey(),
  transactionId: uuid('transaction_id').references(() => transactions.id),
  glAccountId: uuid('gl_account_id').references(() => glAccounts.id).notNull(),
  entryType: transactionTypeEnum('entry_type').notNull(),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  narration: text('narration').notNull(),
  postedByUserId: uuid('posted_by_user_id').references(() => users.id),
  postedAt: timestamp('posted_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_gl_journal_txn: index('idx_gl_journal_txn').on(table.transactionId),
  idx_gl_journal_gl: index('idx_gl_journal_gl').on(table.glAccountId)
}));

// 23. Hash-Chained Database-Level Audit Events (Zero-Bypass Security Log)
export const dbAuditEvents = pgTable('db_audit_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  tableName: varchar('table_name', { length: 64 }).notNull(),
  operation: varchar('operation', { length: 10 }).notNull(),
  recordId: varchar('record_id', { length: 64 }).notNull(),
  oldRow: jsonb('old_row'),
  newRow: jsonb('new_row'),
  appUserId: varchar('app_user_id', { length: 64 }),
  dbRole: varchar('db_role', { length: 64 }).notNull(),
  clientIp: varchar('client_ip', { length: 64 }),
  isBypassSuspected: boolean('is_bypass_suspected').default(false).notNull(),
  prevHash: varchar('prev_hash', { length: 64 }).notNull(),
  rowHash: varchar('row_hash', { length: 64 }).notNull(),
  executedAt: timestamp('executed_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  idx_db_audit_table: index('idx_db_audit_table').on(table.tableName, table.executedAt),
  idx_db_audit_bypass: index('idx_db_audit_bypass').on(table.isBypassSuspected)
}));
