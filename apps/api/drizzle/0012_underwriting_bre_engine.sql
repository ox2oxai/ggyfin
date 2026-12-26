-- Migration 0012: Underwriting & Credit-Scoring Decision Engine (BRE)
-- Covers:
-- 1. underwriting_applications (Gold, Micro-Business, Personal tracks + 50% FOIR + Shadow Microfinance Tag)
-- 2. cashflow_bank_summaries (AA / PDF Bank Statement / UPI Merchant Summary — blocks mobile scraping)
-- 3. credit_bureau_reports (CIBIL/CRIF score, write-offs, willful default, active unsecured lenders)
-- 4. bre_decision_logs (append-only immutable scorecard & ticket-sizing audit log)
-- 5. compliance_rule_registry entries for BRE_HOUSEHOLD_FOIR_50, RBI_GOLD_250K_INCOME_TRIGGER, RBI_MICROFINANCE_3L_TAG

CREATE TABLE IF NOT EXISTS underwriting_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_ref text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  branch_code text NOT NULL DEFAULT '2020',
  product_track text NOT NULL CHECK (product_track IN ('GOLD_LOAN', 'MICRO_BUSINESS', 'PERSONAL_LOAN')),
  requested_amount_inr numeric(14, 2) NOT NULL CHECK (requested_amount_inr > 0),
  recommended_amount_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (recommended_amount_inr >= 0),
  tenure_months integer NOT NULL CHECK (tenure_months >= 1 AND tenure_months <= 60),
  proposed_roi_percent numeric(6, 2) NOT NULL CHECK (proposed_roi_percent > 0 AND proposed_roi_percent <= 36),
  has_collateral boolean NOT NULL DEFAULT false,
  verified_monthly_household_income_inr numeric(14, 2) NOT NULL CHECK (verified_monthly_household_income_inr >= 0),
  existing_monthly_emi_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (existing_monthly_emi_inr >= 0),
  proposed_emi_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (proposed_emi_inr >= 0),
  foir_percent numeric(6, 2) NOT NULL DEFAULT 0.00 CHECK (foir_percent >= 0),
  qualifying_microfinance_eligible boolean NOT NULL DEFAULT false,
  gold_aggregate_exposure_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (gold_aggregate_exposure_inr >= 0),
  dpdp_consent_logged boolean NOT NULL DEFAULT false,
  bre_score integer NOT NULL DEFAULT 0 CHECK (bre_score BETWEEN 0 AND 100),
  decision text NOT NULL DEFAULT 'PENDING' CHECK (decision IN ('PENDING', 'APPROVE', 'REFER', 'REJECT')),
  reason_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_uw_apps_customer ON underwriting_applications(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_uw_apps_branch_decision ON underwriting_applications(branch_code, decision);

CREATE TABLE IF NOT EXISTS cashflow_bank_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES underwriting_applications(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  source_type text NOT NULL CHECK (source_type IN ('ACCOUNT_AGGREGATOR', 'PDF_BANK_STATEMENT', 'UPI_MERCHANT_SUMMARY')),
  months_analyzed integer NOT NULL DEFAULT 6 CHECK (months_analyzed >= 1 AND months_analyzed <= 24),
  avg_monthly_business_credits_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (avg_monthly_business_credits_inr >= 0),
  avg_monthly_salary_or_remittance_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (avg_monthly_salary_or_remittance_inr >= 0),
  avg_monthly_balance_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (avg_monthly_balance_inr >= 0),
  active_business_days_per_month integer NOT NULL DEFAULT 0 CHECK (active_business_days_per_month BETWEEN 0 AND 31),
  outward_bounces_90d integer NOT NULL DEFAULT 0 CHECK (outward_bounces_90d >= 0),
  self_transfers_excluded_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (self_transfers_excluded_inr >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cashflow_app ON cashflow_bank_summaries(application_id);

CREATE TABLE IF NOT EXISTS credit_bureau_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES underwriting_applications(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  bureau_provider text NOT NULL CHECK (bureau_provider IN ('CIBIL', 'CRIF', 'EXPERIAN', 'EQUIFAX')),
  pull_mode text NOT NULL DEFAULT 'PARTNER_PULL' CHECK (pull_mode IN ('PARTNER_PULL', 'DIRECT_CIC')),
  bureau_score integer NOT NULL CHECK (bureau_score = -1 OR (bureau_score >= 300 AND bureau_score <= 900)),
  active_unsecured_lenders integer NOT NULL DEFAULT 0 CHECK (active_unsecured_lenders >= 0),
  written_off_24m_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (written_off_24m_inr >= 0),
  is_willful_defaulter boolean NOT NULL DEFAULT false,
  report_ref text NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bureau_reports_app ON credit_bureau_reports(application_id);

CREATE TABLE IF NOT EXISTS bre_decision_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES underwriting_applications(id) ON DELETE RESTRICT,
  product_track text NOT NULL,
  bre_score integer NOT NULL CHECK (bre_score BETWEEN 0 AND 100),
  decision text NOT NULL CHECK (decision IN ('APPROVE', 'REFER', 'REJECT')),
  requested_amount_inr numeric(14, 2) NOT NULL,
  max_eligible_amount_inr numeric(14, 2) NOT NULL,
  foir_percent numeric(6, 2) NOT NULL,
  reason_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  rule_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  evaluated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bre_logs_app ON bre_decision_logs(application_id, evaluated_at DESC);

CREATE OR REPLACE FUNCTION prevent_bre_decision_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'bre_decision_logs is append-only and immutable for regulatory audit compliance';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_bre_decision_logs ON bre_decision_logs;
CREATE TRIGGER trg_immutable_bre_decision_logs
  BEFORE UPDATE OR DELETE ON bre_decision_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_bre_decision_log_mutation();

INSERT INTO compliance_rule_registry (rule_code, regime, execution_mode, description, rule_params)
VALUES
  (
    'BRE_HOUSEHOLD_FOIR_50',
    'PHASE_1_KA',
    'ENFORCE',
    'Karnataka 2025 Microloan & Household Debt Guard: 50% max FOIR across existing + proposed monthly debt obligations',
    '{"maxFoirPercent":50}'::jsonb
  ),
  (
    'RBI_GOLD_250K_INCOME_TRIGGER',
    'PHASE_2_RBI',
    'SHADOW',
    'RBI Gold Collateral Directions: route borrowers with > Rs 2.50L aggregate active gold exposure to mandatory income verification',
    '{"exposureThresholdInr":250000}'::jsonb
  ),
  (
    'RBI_MICROFINANCE_3L_TAG',
    'PHASE_2_RBI',
    'SHADOW',
    'RBI Microfinance Directions: tag households with <= Rs 3.00L annual income as QUALIFYING_MICROFINANCE_ELIGIBLE',
    '{"annualIncomeCeilingInr":300000}'::jsonb
  )
ON CONFLICT (rule_code) DO NOTHING;
