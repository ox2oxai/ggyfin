-- Migration 0004: Unified Banking Schema, Deposits, Cheques, Guarantors, GL & Tamper-Evident Audit Triggers
-- Non-destructive, idempotent PostgreSQL / Supabase migration.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Safely expand enums
DO $$ BEGIN
  ALTER TYPE account_type ADD VALUE IF NOT EXISTS 'FD';
  ALTER TYPE account_type ADD VALUE IF NOT EXISTS 'RD';
  ALTER TYPE account_type ADD VALUE IF NOT EXISTS 'PIGMY';
  ALTER TYPE account_type ADD VALUE IF NOT EXISTS 'SHG';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TYPE account_status ADD VALUE IF NOT EXISTS 'DORMANT';
  ALTER TYPE account_status ADD VALUE IF NOT EXISTS 'FROZEN';
  ALTER TYPE account_status ADD VALUE IF NOT EXISTS 'MATURED_UNCLAIMED';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE mode_of_operation AS ENUM ('SELF', 'JOINT_EITHER', 'JOINT_ALL', 'SHG_SIGNATORIES');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cheque_book_status AS ENUM ('ACTIVE', 'EXHAUSTED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cheque_purpose AS ENUM ('LOAN_DISBURSEMENT', 'PIGMY_CLOSING', 'FD_MATURITY', 'RD_MATURITY', 'REFUND', 'VENDOR_EXPENSE', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cheque_status AS ENUM ('ISSUED', 'PRESENTED', 'CLEARED', 'BOUNCED', 'STOP_PAYMENT', 'CANCELLED', 'STALE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Extend customers
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS first_name varchar(50),
  ADD COLUMN IF NOT EXISTS middle_name varchar(50),
  ADD COLUMN IF NOT EXISTS last_name varchar(50),
  ADD COLUMN IF NOT EXISTS father_or_spouse_name varchar(120),
  ADD COLUMN IF NOT EXISTS alternate_phone varchar(15),
  ADD COLUMN IF NOT EXISTS marital_status varchar(20),
  ADD COLUMN IF NOT EXISTS occupation varchar(60),
  ADD COLUMN IF NOT EXISTS annual_household_income numeric(15, 2),
  ADD COLUMN IF NOT EXISTS village_taluk varchar(80),
  ADD COLUMN IF NOT EXISTS district varchar(80),
  ADD COLUMN IF NOT EXISTS pan_or_form60 varchar(15),
  ADD COLUMN IF NOT EXISTS ckyc_number varchar(20),
  ADD COLUMN IF NOT EXISTS pep_declared boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kyc_completion_status varchar(30) NOT NULL DEFAULT 'COMPLETE',
  ADD COLUMN IF NOT EXISTS consent_granted_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE customers ALTER COLUMN email TYPE varchar(254);

-- 3. Extend accounts
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS legacy_account_number varchar(20),
  ADD COLUMN IF NOT EXISTS branch_code varchar(20) NOT NULL DEFAULT '2020',
  ADD COLUMN IF NOT EXISTS scheme_code varchar(30),
  ADD COLUMN IF NOT EXISTS mode_of_operation mode_of_operation NOT NULL DEFAULT 'SELF',
  ADD COLUMN IF NOT EXISTS opening_date date NOT NULL DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS maker_user_id uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$ BEGIN
  ALTER TABLE accounts ADD CONSTRAINT accounts_legacy_account_number_unique UNIQUE (legacy_account_number);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE accounts ADD CONSTRAINT chk_accounts_four_eyes CHECK (maker_user_id IS NULL OR approved_by_user_id IS NULL OR maker_user_id IS DISTINCT FROM approved_by_user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_accounts_legacy_no ON accounts(legacy_account_number);
CREATE INDEX IF NOT EXISTS idx_accounts_branch_status ON accounts(branch_code, status);
CREATE INDEX IF NOT EXISTS idx_accounts_type_status ON accounts(account_type, status);
CREATE INDEX IF NOT EXISTS idx_accounts_opening_date ON accounts(opening_date);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(last_name, first_name);
CREATE INDEX IF NOT EXISTS idx_customers_geo ON customers(village_taluk, district);
CREATE INDEX IF NOT EXISTS idx_customers_full_name_trgm ON customers USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_transactions_account_created ON transactions(account_id, created_at DESC);

-- 4. Extend loan_details
ALTER TABLE loan_details
  ADD COLUMN IF NOT EXISTS scheme_code varchar(30),
  ADD COLUMN IF NOT EXISTS interest_type varchar(25) NOT NULL DEFAULT 'REDUCING_BALANCE',
  ADD COLUMN IF NOT EXISTS repayment_frequency varchar(20) NOT NULL DEFAULT 'MONTHLY',
  ADD COLUMN IF NOT EXISTS processing_fee numeric(15, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS disbursement_mode varchar(25),
  ADD COLUMN IF NOT EXISTS issued_cheque_id uuid,
  ADD COLUMN IF NOT EXISTS first_emi_date date,
  ADD COLUMN IF NOT EXISTS maturity_date date,
  ADD COLUMN IF NOT EXISTS principal_outstanding numeric(15, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS interest_outstanding numeric(15, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS penal_interest_outstanding numeric(15, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS overdue_amount numeric(15, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS days_past_due integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS asset_classification varchar(30) NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN IF NOT EXISTS collateral_type varchar(30) NOT NULL DEFAULT 'UNSECURED',
  ADD COLUMN IF NOT EXISTS pledged_fd_id uuid,
  ADD COLUMN IF NOT EXISTS closed_date date,
  ADD COLUMN IF NOT EXISTS closure_type varchar(30),
  ADD COLUMN IF NOT EXISTS noc_number varchar(40);

DO $$ BEGIN
  ALTER TABLE loan_details ADD CONSTRAINT loan_details_noc_number_unique UNIQUE (noc_number);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 5. New Tables
CREATE TABLE IF NOT EXISTS account_nominees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  nominee_opt_out boolean NOT NULL DEFAULT false,
  nominee_name varchar(120),
  relationship varchar(40),
  nominee_dob date,
  guardian_name varchar(120),
  guardian_relationship varchar(40),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_nominees_account_id ON account_nominees(account_id);

CREATE TABLE IF NOT EXISTS cheque_books (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_name varchar(100) NOT NULL,
  bank_account_number varchar(40) NOT NULL,
  ifsc_code varchar(15) NOT NULL,
  branch_code varchar(20) NOT NULL DEFAULT '2020',
  start_leaf_no varchar(10) NOT NULL,
  end_leaf_no varchar(10) NOT NULL,
  status cheque_book_status NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS issued_cheques (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cheque_book_id uuid REFERENCES cheque_books(id),
  cheque_number varchar(10) NOT NULL,
  customer_id uuid REFERENCES customers(id),
  account_id uuid REFERENCES accounts(id),
  payee_name varchar(150) NOT NULL,
  issued_date date NOT NULL,
  expiry_date date NOT NULL,
  amount numeric(15, 2) NOT NULL CHECK (amount > 0),
  purpose cheque_purpose NOT NULL,
  cheque_type varchar(25) NOT NULL DEFAULT 'ACCOUNT_PAYEE',
  status cheque_status NOT NULL DEFAULT 'ISSUED',
  cleared_date date,
  bank_clearing_ref varchar(64),
  transaction_id uuid REFERENCES transactions(id),
  maker_user_id uuid NOT NULL REFERENCES users(id),
  authorized_by_user_id uuid REFERENCES users(id),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_cheque_book_leaf UNIQUE (cheque_book_id, cheque_number),
  CONSTRAINT chk_cheque_four_eyes CHECK (authorized_by_user_id IS NULL OR maker_user_id IS DISTINCT FROM authorized_by_user_id)
);
CREATE INDEX IF NOT EXISTS idx_issued_cheques_number ON issued_cheques(cheque_number);
CREATE INDEX IF NOT EXISTS idx_issued_cheques_status ON issued_cheques(status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_issued_cheque_no_book ON issued_cheques(cheque_number) WHERE cheque_book_id IS NULL;

CREATE TABLE IF NOT EXISTS fixed_deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  fd_receipt_number varchar(30) NOT NULL UNIQUE,
  principal_amount numeric(15, 2) NOT NULL CHECK (principal_amount > 0),
  deposit_date date NOT NULL,
  tenure_months integer NOT NULL CHECK (tenure_months > 0),
  maturity_date date NOT NULL,
  closed_date date,
  roi_percent numeric(5, 2) NOT NULL CHECK (roi_percent >= 0),
  is_senior_citizen boolean NOT NULL DEFAULT false,
  compounding_frequency varchar(20) NOT NULL DEFAULT 'QUARTERLY',
  payout_mode varchar(25) NOT NULL DEFAULT 'CUMULATIVE',
  expected_interest numeric(15, 2) NOT NULL,
  total_payable numeric(15, 2) NOT NULL,
  amount_paid numeric(15, 2) NOT NULL DEFAULT 0.00,
  balance_payable numeric(15, 2) NOT NULL,
  is_premature_closure boolean NOT NULL DEFAULT false,
  penalty_roi_percent numeric(4, 2) NOT NULL DEFAULT 0.00,
  maturity_instruction varchar(30) NOT NULL DEFAULT 'PAYOUT',
  form_15g_15h_submitted boolean NOT NULL DEFAULT false,
  tds_deducted numeric(15, 2) NOT NULL DEFAULT 0.00,
  is_lien_marked boolean NOT NULL DEFAULT false,
  lien_loan_account_id uuid REFERENCES accounts(id),
  settlement_cheque_id uuid REFERENCES issued_cheques(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fd_account_id ON fixed_deposits(account_id);
CREATE INDEX IF NOT EXISTS idx_fd_maturity_date ON fixed_deposits(maturity_date);
CREATE INDEX IF NOT EXISTS idx_fd_open_maturity ON fixed_deposits(closed_date, maturity_date);

CREATE TABLE IF NOT EXISTS recurring_deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  rd_certificate_number varchar(30) NOT NULL UNIQUE,
  monthly_installment numeric(15, 2) NOT NULL CHECK (monthly_installment > 0),
  tenure_months integer NOT NULL CHECK (tenure_months > 0),
  roi_percent numeric(5, 2) NOT NULL CHECK (roi_percent >= 0),
  compounding_frequency varchar(20) NOT NULL DEFAULT 'QUARTERLY',
  opening_date date NOT NULL,
  maturity_date date NOT NULL,
  due_day_of_month integer NOT NULL DEFAULT 10,
  grace_days integer NOT NULL DEFAULT 5,
  late_fee_per_month numeric(10, 2) NOT NULL DEFAULT 0.00,
  installments_paid integer NOT NULL DEFAULT 0,
  total_principal_deposited numeric(15, 2) NOT NULL DEFAULT 0.00,
  interest_accrued numeric(15, 2) NOT NULL DEFAULT 0.00,
  maturity_value numeric(15, 2) NOT NULL,
  closed_date date,
  settlement_cheque_id uuid REFERENCES issued_cheques(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rd_account_id ON recurring_deposits(account_id);

CREATE TABLE IF NOT EXISTS rd_installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rd_id uuid NOT NULL REFERENCES recurring_deposits(id) ON DELETE CASCADE,
  installment_number integer NOT NULL,
  due_date date NOT NULL,
  amount_due numeric(15, 2) NOT NULL,
  amount_paid numeric(15, 2) NOT NULL DEFAULT 0.00,
  late_fee numeric(10, 2) NOT NULL DEFAULT 0.00,
  paid_date date,
  status varchar(20) NOT NULL DEFAULT 'PENDING',
  transaction_id uuid REFERENCES transactions(id),
  CONSTRAINT uq_rd_inst_number UNIQUE (rd_id, installment_number)
);
CREATE INDEX IF NOT EXISTS idx_rd_inst_rd_id ON rd_installments(rd_id);

CREATE TABLE IF NOT EXISTS loan_guarantors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  guarantor_customer_id uuid REFERENCES customers(id),
  full_name varchar(150) NOT NULL,
  mobile_number varchar(15) NOT NULL,
  relationship varchar(50),
  address_line text,
  masked_aadhaar varchar(20),
  pan_number varchar(15),
  dpdp_consent boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_loan_guarantors_loan_id ON loan_guarantors(loan_account_id);
CREATE INDEX IF NOT EXISTS idx_loan_guarantors_mobile ON loan_guarantors(mobile_number);

CREATE TABLE IF NOT EXISTS loan_repayment_schedule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  installment_number integer NOT NULL,
  due_date date NOT NULL,
  opening_principal numeric(15, 2) NOT NULL,
  emi_amount numeric(15, 2) NOT NULL,
  principal_component numeric(15, 2) NOT NULL,
  interest_component numeric(15, 2) NOT NULL,
  closing_principal numeric(15, 2) NOT NULL,
  amount_paid numeric(15, 2) NOT NULL DEFAULT 0.00,
  paid_at timestamptz,
  status varchar(20) NOT NULL DEFAULT 'PENDING',
  CONSTRAINT uq_loan_sched_installment UNIQUE (loan_account_id, installment_number)
);
CREATE INDEX IF NOT EXISTS idx_loan_sched_account_id ON loan_repayment_schedule(loan_account_id);
CREATE INDEX IF NOT EXISTS idx_loan_sched_due_date ON loan_repayment_schedule(due_date);
CREATE INDEX IF NOT EXISTS idx_loan_sched_status_due ON loan_repayment_schedule(status, due_date);

CREATE TABLE IF NOT EXISTS pigmy_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  assigned_agent_user_id uuid REFERENCES users(id),
  expected_daily_amount numeric(15, 2) NOT NULL CHECK (expected_daily_amount > 0),
  tenure_months integer NOT NULL DEFAULT 12,
  roi_percent numeric(5, 2) NOT NULL DEFAULT 4.00,
  premature_commission_percent numeric(5, 2) NOT NULL DEFAULT 3.00,
  opening_date date NOT NULL,
  maturity_date date NOT NULL,
  total_deposited numeric(15, 2) NOT NULL DEFAULT 0.00,
  interest_accrued numeric(15, 2) NOT NULL DEFAULT 0.00,
  closed_date date,
  issued_cheque_id uuid REFERENCES issued_cheques(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pigmy_account_id ON pigmy_accounts(account_id);
CREATE INDEX IF NOT EXISTS idx_pigmy_agent_id ON pigmy_accounts(assigned_agent_user_id);

CREATE TABLE IF NOT EXISTS pigmy_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pigmy_account_id uuid NOT NULL REFERENCES pigmy_accounts(id) ON DELETE CASCADE,
  collection_date date NOT NULL,
  amount numeric(15, 2) NOT NULL CHECK (amount >= 0),
  payment_mode payment_mode NOT NULL DEFAULT 'CASH',
  receipt_number varchar(40) NOT NULL UNIQUE,
  collected_by_agent_id uuid NOT NULL REFERENCES users(id),
  verified_by_manager_id uuid REFERENCES users(id),
  verified_at timestamptz,
  transaction_id uuid REFERENCES transactions(id),
  offline_client_id varchar(64) UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_pigmy_cash_four_eyes CHECK (verified_by_manager_id IS NULL OR collected_by_agent_id IS DISTINCT FROM verified_by_manager_id)
);
CREATE INDEX IF NOT EXISTS idx_pigmy_col_date ON pigmy_collections(collection_date);
CREATE INDEX IF NOT EXISTS idx_pigmy_col_account ON pigmy_collections(pigmy_account_id);
CREATE INDEX IF NOT EXISTS idx_pigmy_col_account_date ON pigmy_collections(pigmy_account_id, collection_date);
CREATE INDEX IF NOT EXISTS idx_pigmy_col_agent_date ON pigmy_collections(collected_by_agent_id, collection_date);

-- Post-creation Foreign Keys for loan_details -> issued_cheques / fixed_deposits
DO $$ BEGIN
  ALTER TABLE loan_details ADD CONSTRAINT fk_loan_issued_cheque FOREIGN KEY (issued_cheque_id) REFERENCES issued_cheques(id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE loan_details ADD CONSTRAINT fk_loan_pledged_fd FOREIGN KEY (pledged_fd_id) REFERENCES fixed_deposits(id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS gl_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gl_code varchar(20) NOT NULL UNIQUE,
  gl_name varchar(120) NOT NULL,
  gl_category varchar(30) NOT NULL,
  current_balance numeric(18, 2) NOT NULL DEFAULT 0.00,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gl_journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid REFERENCES transactions(id),
  gl_account_id uuid NOT NULL REFERENCES gl_accounts(id),
  entry_type transaction_type NOT NULL,
  amount numeric(15, 2) NOT NULL CHECK (amount > 0),
  narration text NOT NULL,
  posted_by_user_id uuid REFERENCES users(id),
  posted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gl_journal_txn ON gl_journal_entries(transaction_id);
CREATE INDEX IF NOT EXISTS idx_gl_journal_gl ON gl_journal_entries(gl_account_id);

-- 6. Tamper-Evident Hash-Chained DB Audit Log
CREATE TABLE IF NOT EXISTS db_audit_events (
  id bigserial PRIMARY KEY,
  table_name varchar(64) NOT NULL,
  operation varchar(10) NOT NULL,
  record_id varchar(64) NOT NULL,
  old_row jsonb,
  new_row jsonb,
  app_user_id varchar(64),
  db_role varchar(64) NOT NULL,
  client_ip varchar(64),
  is_bypass_suspected boolean NOT NULL DEFAULT false,
  prev_hash varchar(64) NOT NULL,
  row_hash varchar(64) NOT NULL,
  executed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_db_audit_table ON db_audit_events(table_name, executed_at);
CREATE INDEX IF NOT EXISTS idx_db_audit_bypass ON db_audit_events(is_bypass_suspected);

-- Enforce append-only immutability on audit tables (even against privileged roles)
REVOKE UPDATE, DELETE ON audit_logs, db_audit_events FROM PUBLIC;

CREATE OR REPLACE FUNCTION prevent_audit_tampering()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit Tampering Violation: % is strictly forbidden on immutable audit table %', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_tampering();

DROP TRIGGER IF EXISTS trg_db_audit_events_immutable ON db_audit_events;
CREATE TRIGGER trg_db_audit_events_immutable
  BEFORE UPDATE OR DELETE ON db_audit_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_tampering();

-- 7. DB-Level Financial Safety Triggers
CREATE OR REPLACE FUNCTION prevent_nonzero_loan_closure()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'CLOSED' AND NEW.account_type = 'LOAN' AND NEW.current_balance <> 0.00 THEN
    RAISE EXCEPTION 'Zero-Balance Rule Violation: Cannot close LOAN account % with non-zero balance (%)', NEW.account_number, NEW.current_balance;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_accounts_zero_balance_close ON accounts;
CREATE TRIGGER trg_accounts_zero_balance_close
  BEFORE UPDATE ON accounts
  FOR EACH ROW
  EXECUTE FUNCTION prevent_nonzero_loan_closure();

CREATE OR REPLACE FUNCTION prevent_lien_fd_closure()
RETURNS TRIGGER AS $$
DECLARE
  v_loan_status text;
BEGIN
  IF NEW.closed_date IS NOT NULL AND (OLD.is_lien_marked = true OR NEW.is_lien_marked = true) THEN
    RAISE EXCEPTION 'Lien Lock Violation: Cannot close Fixed Deposit % while lien-marked against loan %', NEW.fd_receipt_number, NEW.lien_loan_account_id;
  END IF;
  IF OLD.is_lien_marked = true AND NEW.is_lien_marked = false AND OLD.lien_loan_account_id IS NOT NULL THEN
    SELECT status::text INTO v_loan_status FROM accounts WHERE id = OLD.lien_loan_account_id;
    IF v_loan_status IS DISTINCT FROM 'CLOSED' THEN
      RAISE EXCEPTION 'Lien Lock Violation: Cannot release FD lien while linked loan % is still %', OLD.lien_loan_account_id, COALESCE(v_loan_status, 'ACTIVE');
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fd_lien_lock ON fixed_deposits;
CREATE TRIGGER trg_fd_lien_lock
  BEFORE UPDATE ON fixed_deposits
  FOR EACH ROW
  EXECUTE FUNCTION prevent_lien_fd_closure();

-- 8. Zero-Bypass Hash-Chained Audit Trigger Function (Concurrency-Safe)
CREATE OR REPLACE FUNCTION audit_trigger_fn()
RETURNS TRIGGER AS $$
DECLARE
  v_old jsonb := NULL;
  v_new jsonb := NULL;
  v_record_id text := '';
  v_app_user text;
  v_is_bypass boolean := false;
  v_prev_hash text := 'GENESIS_GGY_AUDIT_CHAIN';
  v_row_hash text;
  v_now timestamptz := now();
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_new := to_jsonb(NEW) - 'password_hash';
    v_record_id := COALESCE(v_new->>'id', v_new->>'account_id', 'UNKNOWN');
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD) - 'password_hash';
    v_new := to_jsonb(NEW) - 'password_hash';
    IF v_old = v_new THEN
      RETURN NEW;
    END IF;
    v_record_id := COALESCE(v_new->>'id', v_new->>'account_id', 'UNKNOWN');
  ELSIF TG_OP = 'DELETE' THEN
    v_old := to_jsonb(OLD) - 'password_hash';
    v_record_id := COALESCE(v_old->>'id', v_old->>'account_id', 'UNKNOWN');
  END IF;

  v_app_user := NULLIF(current_setting('app.current_user_id', true), '');
  IF v_app_user IS NULL THEN
    v_is_bypass := true;
  END IF;

  -- Serialize hash-chain head read+write across concurrent transactions
  PERFORM pg_advisory_xact_lock(hashtext('ggy_db_audit_events_chain'));

  SELECT COALESCE(row_hash, 'GENESIS_GGY_AUDIT_CHAIN')
    INTO v_prev_hash
    FROM db_audit_events
   ORDER BY id DESC
   LIMIT 1;

  IF v_prev_hash IS NULL THEN
    v_prev_hash := 'GENESIS_GGY_AUDIT_CHAIN';
  END IF;

  v_row_hash := encode(
    digest(
      v_prev_hash || '|' || TG_TABLE_NAME || '|' || TG_OP || '|' || v_record_id || '|' ||
      COALESCE(v_old::text, '') || '|' || COALESCE(v_new::text, '') || '|' || v_now::text,
      'sha256'
    ),
    'hex'
  );

  INSERT INTO db_audit_events (
    table_name, operation, record_id, old_row, new_row,
    app_user_id, db_role, client_ip, is_bypass_suspected,
    prev_hash, row_hash, executed_at
  ) VALUES (
    TG_TABLE_NAME, TG_OP, v_record_id, v_old, v_new,
    v_app_user, current_user, COALESCE(inet_client_addr()::text, 'local'), v_is_bypass,
    v_prev_hash, v_row_hash, v_now
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Attach zero-bypass audit triggers to all sensitive banking tables
-- Master & contract tables audit INSERT/UPDATE/DELETE; high-volume append-only ledgers audit UPDATE/DELETE tampering
DO $$
DECLARE
  t text;
  full_audited_tables text[] := ARRAY[
    'users', 'customers', 'kyc_documents', 'accounts', 'account_nominees',
    'loan_details', 'loan_guarantors', 'fixed_deposits', 'recurring_deposits',
    'pigmy_accounts', 'issued_cheques', 'cash_receipts'
  ];
  append_only_ledgers text[] := ARRAY[
    'transactions', 'pigmy_collections', 'gl_journal_entries'
  ];
BEGIN
  FOREACH t IN ARRAY full_audited_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON %I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_trigger_fn()',
      t, t
    );
  END LOOP;

  FOREACH t IN ARRAY append_only_ledgers LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON %I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_trigger_fn()',
      t, t
    );
  END LOOP;
END $$;

-- Seed default Head Office Branch SOL 2020 if absent
INSERT INTO branches (sol_id, name, type, address, manager, phone, email, operating_hours, is_active)
VALUES ('2020', 'GGY Head Office Branch', 'HEAD_OFFICE', 'Maddur Main Road, Mandya, Karnataka', 'Branch Manager', '9845012345', 'branch2020@ggyfinance.in', '09:30 AM - 05:30 PM', true)
ON CONFLICT (sol_id) DO NOTHING;
