-- Migration 0014: Full KYC, Nominee, DPDP Consent, TDS u/s 194A/194, and Super Admin Edit Support for Investor Accounts

ALTER TABLE investor_accounts
  ADD COLUMN IF NOT EXISTS dob date,
  ADD COLUMN IF NOT EXISTS address_line text,
  ADD COLUMN IF NOT EXISTS pincode text,
  ADD COLUMN IF NOT EXISTS state text DEFAULT 'Karnataka',
  ADD COLUMN IF NOT EXISTS pan_number text,
  ADD COLUMN IF NOT EXISTS masked_aadhaar text,
  ADD COLUMN IF NOT EXISTS nominee_name text,
  ADD COLUMN IF NOT EXISTS nominee_relation text,
  ADD COLUMN IF NOT EXISTS kyc_doc_type text DEFAULT 'PAN_AADHAAR',
  ADD COLUMN IF NOT EXISTS dpdp_consent_granted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tds_deducted_ytd_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (tds_deducted_ytd_inr >= 0);

ALTER TABLE investor_transactions
  ADD COLUMN IF NOT EXISTS gross_amount_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (gross_amount_inr >= 0),
  ADD COLUMN IF NOT EXISTS tds_deducted_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (tds_deducted_inr >= 0),
  ADD COLUMN IF NOT EXISTS net_payout_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (net_payout_inr >= 0);

INSERT INTO gl_accounts (gl_code, gl_name, gl_category)
VALUES ('2201', 'TDS Payable (Sec 194A Interest / Sec 194 Dividend)', 'LIABILITY')
ON CONFLICT (gl_code) DO NOTHING;
