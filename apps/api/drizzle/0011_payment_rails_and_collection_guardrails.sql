-- Migration 0011: Direct-Flow Payment Rails, Virtual Account Auto-Reconciliation & Collection Guardrails
-- Covers:
-- 1. Penny-drop verified borrower bank accounts (RBI Digital Lending 2025 Direct Bank-to-Bank Mandate)
-- 2. loan_virtual_accounts (per-loan deterministic VA + UPI Intent)
-- 3. payment_mandates (e-NACH & UPI AutoPay with T-3 pre-debit reminder tracking)
-- 4. inbound_bank_webhooks (idempotent UTR reconciliation, waterfall breakdown, 24h suspense SLA)
-- 5. collection_assignments & field_visit_audit_logs (KA 2025 Act + RBI Conduct guardrails)
-- 6. GL COA seeding (1090_UNRECONCILED_SUSPENSE, 4002_PENAL_CHARGE_INCOME) & compliance_rule_registry

-- 1. Borrower Bank Account & Penny-Drop Verification Columns
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS bank_account_no text,
  ADD COLUMN IF NOT EXISTS bank_ifsc text,
  ADD COLUMN IF NOT EXISTS penny_drop_confidence numeric(5, 2) NOT NULL DEFAULT 0.00 CHECK (penny_drop_confidence BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS penny_drop_status text NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (penny_drop_status IN ('UNVERIFIED', 'VERIFIED_ACTIVE', 'NAME_MISMATCH', 'INACTIVE_ACCOUNT', 'FAILED')),
  ADD COLUMN IF NOT EXISTS penny_drop_verified_at timestamptz;

-- 2. Per-Loan Dedicated Virtual Accounts (VA)
CREATE TABLE IF NOT EXISTS loan_virtual_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
  branch_code text NOT NULL,
  virtual_account_no text NOT NULL UNIQUE,
  ifsc_code text NOT NULL,
  upi_vpa text NOT NULL,
  upi_intent_uri text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_loan_va_no ON loan_virtual_accounts(virtual_account_no);

-- 3. Payment Mandates (e-NACH & UPI AutoPay)
CREATE TABLE IF NOT EXISTS payment_mandates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  mandate_type text NOT NULL DEFAULT 'E_NACH' CHECK (mandate_type IN ('E_NACH', 'UPI_AUTOPAY')),
  umrn text NOT NULL UNIQUE,
  bank_name text NOT NULL,
  ifsc_code text NOT NULL,
  masked_account_no text NOT NULL,
  max_ceiling_inr numeric(14, 2) NOT NULL CHECK (max_ceiling_inr > 0),
  frequency text NOT NULL DEFAULT 'MONTHLY' CHECK (frequency IN ('WEEKLY', 'FORTNIGHTLY', 'MONTHLY')),
  status text NOT NULL DEFAULT 'INITIATED' CHECK (status IN ('INITIATED', 'ACTIVE', 'PAUSED', 'REVOKED', 'EXPIRED')),
  next_debit_date date,
  last_pre_debit_notified_at timestamptz,
  last_debited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_mandates_account ON payment_mandates(account_id, status);

-- 4. Inbound Bank Webhooks & Idempotent Reconciliation Ledger
CREATE TABLE IF NOT EXISTS inbound_bank_webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  utr_number text NOT NULL UNIQUE,
  virtual_account_no text,
  account_id uuid REFERENCES accounts(id) ON DELETE RESTRICT,
  remitter_account_no text,
  remitter_ifsc text,
  remitter_name text,
  payment_rail text NOT NULL CHECK (payment_rail IN ('IMPS', 'NEFT', 'UPI', 'E_NACH', 'UPI_AUTOPAY')),
  amount_inr numeric(14, 2) NOT NULL CHECK (amount_inr > 0),
  reconciliation_status text NOT NULL DEFAULT 'RECEIVED'
    CHECK (reconciliation_status IN ('RECEIVED', 'AUTO_MATCHED', 'SUSPENSE_24H_SLA', 'MANUALLY_MATCHED', 'REFUNDED')),
  waterfall_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  gl_batch_id uuid,
  sla_due_at timestamptz NOT NULL DEFAULT (now() + INTERVAL '24 hours'),
  resolved_at timestamptz,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inbound_webhooks_status_sla ON inbound_bank_webhooks(reconciliation_status, sla_due_at);

-- 5. Collection Assignments (Pre-Visit Disclosure, Frequency & Cash Freeze Tracking)
CREATE TABLE IF NOT EXISTS collection_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  assigned_agent_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  assigned_agent_name text NOT NULL,
  assigned_agent_emp_no text NOT NULL,
  pre_visit_sms_sent boolean NOT NULL DEFAULT false,
  pre_visit_sms_sent_at timestamptz,
  pre_visit_sms_ref text,
  calls_today_count integer NOT NULL DEFAULT 0 CHECK (calls_today_count >= 0 AND calls_today_count <= 3),
  calls_count_date date NOT NULL DEFAULT CURRENT_DATE,
  visits_this_week_count integer NOT NULL DEFAULT 0 CHECK (visits_this_week_count >= 0 AND visits_this_week_count <= 1),
  week_start_date date NOT NULL DEFAULT date_trunc('week', CURRENT_DATE)::date,
  unremitted_cash_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (unremitted_cash_inr >= 0),
  oldest_unremitted_at timestamptz,
  agent_collection_frozen boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'ESCALATED', 'CLOSED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, assigned_agent_emp_no)
);

-- 6. Immutable Field Visit & Collection Audit Logs (Zero-Harassment + 8 AM-7 PM IST + <₹20k Cash Cap)
CREATE TABLE IF NOT EXISTS field_visit_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES collection_assignments(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  agent_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  agent_emp_no text NOT NULL,
  interaction_type text NOT NULL CHECK (interaction_type IN ('CALL', 'WHATSAPP', 'SMS', 'PHYSICAL_VISIT', 'CASH_COLLECTION')),
  contact_target_type text NOT NULL DEFAULT 'BORROWER' CHECK (contact_target_type IN ('BORROWER', 'CO_BORROWER', 'GUARANTOR')),
  ist_hour integer NOT NULL CHECK (ist_hour >= 8 AND ist_hour < 19),
  gps_lat numeric(10, 7),
  gps_lng numeric(10, 7),
  borrower_otp_verified boolean NOT NULL DEFAULT false,
  cash_collected_inr numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (cash_collected_inr >= 0 AND cash_collected_inr < 20000),
  form_10_12_receipt_no text,
  sms_receipt_sent boolean NOT NULL DEFAULT false,
  disposition text NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_field_visit_logs_account ON field_visit_audit_logs(account_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_field_visit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'field_visit_audit_logs is append-only and immutable under Karnataka 2025 & RBI Conduct rules';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_field_visit_logs ON field_visit_audit_logs;
CREATE TRIGGER trg_immutable_field_visit_logs
  BEFORE UPDATE OR DELETE ON field_visit_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_field_visit_log_mutation();

-- 7. Seed GL Accounts & Compliance Registry Rules
INSERT INTO gl_accounts (gl_code, gl_name, gl_category)
VALUES
  ('1090', 'Unreconciled Bank Suspense (24h SLA)', 'LIABILITY'),
  ('4002', 'Flat Delayed Penal Charge Income (Non-Compounding)', 'INCOME')
ON CONFLICT (gl_code) DO NOTHING;

INSERT INTO compliance_rule_registry (rule_code, regime, execution_mode, description, rule_params)
VALUES (
  'KA_2025_COLLECTIONS_GUARD',
  'PHASE_1_KA',
  'ENFORCE',
  'Karnataka 2025 Microloan Act & Fair Practices Collection Guardrails (8 AM-7 PM IST, pre-visit SMS, 3 calls/day, 1 visit/week, <20k cash, 25k/24h freeze)',
  '{"startHourIst":8,"endHourIst":19,"maxCallsPerDay":3,"maxVisitsPerWeek":1,"maxCashPerTxnInr":19999.99,"maxUnremittedCashInr":25000,"maxUnremittedHours":24}'::jsonb
)
ON CONFLICT (rule_code) DO NOTHING;
