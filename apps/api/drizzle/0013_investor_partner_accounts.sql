-- Migration 0013: Passive Partner / Investor Capital Accounts
-- Supports FIXED_INTEREST, PROFIT_SHARE_DIVIDEND, and EQUITY_NOF options
-- Strictly gated to BRANCH_MANAGER and SYSTEM_ADMIN in API & UI

CREATE TABLE IF NOT EXISTS investor_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investor_code text NOT NULL UNIQUE,
  branch_code text NOT NULL DEFAULT '2020',
  partner_name text NOT NULL,
  phone text NOT NULL,
  email text,
  pan_masked text,
  bank_account_no text NOT NULL,
  bank_ifsc text NOT NULL,
  return_option text NOT NULL CHECK (return_option IN ('FIXED_INTEREST', 'PROFIT_SHARE_DIVIDEND', 'EQUITY_NOF')),
  payout_frequency text NOT NULL DEFAULT 'QUARTERLY' CHECK (payout_frequency IN ('MONTHLY', 'QUARTERLY', 'ANNUAL', 'REINVEST')),
  annual_rate_percent numeric(6, 2) NOT NULL DEFAULT 0.00 CHECK (annual_rate_percent >= 0 AND annual_rate_percent <= 36),
  profit_share_percent numeric(6, 2) NOT NULL DEFAULT 0.00 CHECK (profit_share_percent >= 0 AND profit_share_percent <= 100),
  invested_capital_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (invested_capital_inr >= 0),
  total_returns_paid_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (total_returns_paid_inr >= 0),
  total_reinvested_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (total_reinvested_inr >= 0),
  certificate_hash text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'REDEEMED')),
  onboarded_at timestamptz NOT NULL DEFAULT now(),
  last_payout_at timestamptz,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_investor_accounts_branch_status ON investor_accounts(branch_code, status);

CREATE TABLE IF NOT EXISTS investor_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investor_account_id uuid NOT NULL REFERENCES investor_accounts(id) ON DELETE RESTRICT,
  txn_ref text NOT NULL UNIQUE,
  txn_type text NOT NULL CHECK (txn_type IN ('CONTRIBUTION', 'TOP_UP', 'INTEREST_PAYOUT', 'DIVIDEND_PAYOUT', 'REINVESTMENT', 'REDEMPTION')),
  payment_mode text NOT NULL DEFAULT 'NEFT_IMPS' CHECK (payment_mode IN ('NEFT_IMPS', 'UPI', 'CHEQUE', 'INTERNAL_REINVEST')),
  utr_number text,
  amount_inr numeric(15, 2) NOT NULL CHECK (amount_inr > 0),
  capital_balance_after_inr numeric(15, 2) NOT NULL CHECK (capital_balance_after_inr >= 0),
  period_label text,
  notes text,
  recorded_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_investor_txns_account ON investor_transactions(investor_account_id, created_at DESC);

INSERT INTO gl_accounts (gl_code, gl_name, gl_category)
VALUES
  ('2101', 'Passive Partner Capital & Unsecured Loan Liability', 'LIABILITY'),
  ('3001', 'Partner Equity Capital (NOF Eligible)', 'EQUITY'),
  ('5002', 'Partner Interest & Dividend Distribution Expense', 'EXPENSE')
ON CONFLICT (gl_code) DO NOTHING;
