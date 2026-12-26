-- Migration 0009: Karnataka Day-1 Statutory Registers, Views, Auction Guard & Multi-Branch Licensing
-- Derived directly from accounts, loan_details, gl_journal_batches & gl_journal_lines (Zero Drift).

-- 1. Branch Licenses & District Authority Metadata (Multi-Branch Karnataka Support)
CREATE TABLE IF NOT EXISTS branch_licenses (
  branch_code varchar(16) PRIMARY KEY,
  branch_name varchar(120) NOT NULL,
  district varchar(80) NOT NULL,
  taluk varchar(80) NOT NULL,
  ml_license_no varchar(80),
  pb_license_no varchar(80),
  ka_2025_dc_reg_no varchar(80),
  ka_2025_dc_valid_till date,
  grievance_officer_name varchar(120) NOT NULL,
  grievance_officer_phone varchar(24) NOT NULL,
  grievance_officer_email varchar(120) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO branch_licenses (
  branch_code, branch_name, district, taluk,
  ml_license_no, pb_license_no, ka_2025_dc_reg_no, ka_2025_dc_valid_till,
  grievance_officer_name, grievance_officer_phone, grievance_officer_email
) VALUES (
  '2020', 'Headquarters & Primary Branch', 'Bagalkote', 'Rabakavi-Banahatti',
  'KA-ML-BGK-2026-001', 'KA-PB-BGK-2026-001', 'DC-BGK-2025-ML-001', CURRENT_DATE + INTERVAL '300 days',
  'Sunil (Nodal Grievance Officer)', '+919611513245', 'grievance@ggyfinance.in'
) ON CONFLICT (branch_code) DO NOTHING;

-- 2. Immutable Document Hashes on loan_details
ALTER TABLE loan_details ADD COLUMN IF NOT EXISTS kfs_doc_sha256 varchar(64);
ALTER TABLE loan_details ADD COLUMN IF NOT EXISTS pawn_ticket_sha256 varchar(64);

-- 3. Karnataka Pawnbrokers Rules 1966: Form-E Pledge Book
CREATE TABLE IF NOT EXISTS ka_pawn_form_e_register (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_code varchar(16) NOT NULL REFERENCES branch_licenses(branch_code),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  pledge_serial_no integer NOT NULL,
  pawn_ticket_form_f_no varchar(40) NOT NULL UNIQUE,
  date_of_pawn date NOT NULL DEFAULT CURRENT_DATE,
  pawner_full_name varchar(120) NOT NULL,
  pawner_guardian_name varchar(120) NOT NULL,
  pawner_address text NOT NULL,
  article_desc_en text NOT NULL,
  article_desc_kn text NOT NULL,
  gross_weight_grams numeric(10, 3) NOT NULL CHECK (gross_weight_grams > 0),
  net_weight_grams numeric(10, 3) NOT NULL CHECK (net_weight_grams > 0),
  appraised_value_inr numeric(15, 2) NOT NULL CHECK (appraised_value_inr > 0),
  principal_advanced_inr numeric(15, 2) NOT NULL CHECK (principal_advanced_inr > 0),
  agreed_roi_percent numeric(5, 2) NOT NULL CHECK (agreed_roi_percent > 0),
  statutory_redemption_due_date date NOT NULL,
  notice_sent_date date,
  notice_reg_post_no varchar(60),
  redemption_date date,
  form_h_receipt_no varchar(40) UNIQUE,
  interest_collected_inr numeric(15, 2) NOT NULL DEFAULT 0.00,
  status varchar(24) NOT NULL DEFAULT 'PLEDGED' CHECK (status IN ('PLEDGED', 'NOTICE_SENT', 'REDEEMED', 'AUCTIONED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (branch_code, pledge_serial_no)
);
CREATE INDEX IF NOT EXISTS idx_form_e_branch_due ON ka_pawn_form_e_register(branch_code, statutory_redemption_due_date);

-- Auto-compute statutory_redemption_due_date = date_of_pawn + 1 year + 15 days grace
CREATE OR REPLACE FUNCTION set_form_e_statutory_due_date()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.statutory_redemption_due_date IS NULL THEN
    NEW.statutory_redemption_due_date := (NEW.date_of_pawn + INTERVAL '1 year' + INTERVAL '15 days')::date;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_form_e_due_date ON ka_pawn_form_e_register;
CREATE TRIGGER trg_form_e_due_date
  BEFORE INSERT ON ka_pawn_form_e_register
  FOR EACH ROW
  EXECUTE FUNCTION set_form_e_statutory_due_date();

-- 4. Karnataka Pawnbrokers Rules 1966: Form-G Sale Book of Pledges + Auction Guard
CREATE TABLE IF NOT EXISTS ka_pawn_form_g_sale_book (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_code varchar(16) NOT NULL REFERENCES branch_licenses(branch_code),
  form_e_id uuid NOT NULL UNIQUE REFERENCES ka_pawn_form_e_register(id) ON DELETE RESTRICT,
  auction_date date NOT NULL,
  buyer_name varchar(120) NOT NULL,
  buyer_address text NOT NULL,
  gross_sale_proceeds_inr numeric(15, 2) NOT NULL CHECK (gross_sale_proceeds_inr > 0),
  principal_plus_interest_due_inr numeric(15, 2) NOT NULL CHECK (principal_plus_interest_due_inr >= 0),
  auction_expenses_inr numeric(15, 2) NOT NULL DEFAULT 0.00 CHECK (auction_expenses_inr >= 0),
  surplus_payable_to_pawner_inr numeric(15, 2) GENERATED ALWAYS AS (
    GREATEST(0::numeric, gross_sale_proceeds_inr - (principal_plus_interest_due_inr + auction_expenses_inr))
  ) STORED,
  surplus_claim_deadline date NOT NULL,
  surplus_utr_ref varchar(40),
  surplus_paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION enforce_pawn_auction_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_due date;
  v_notice date;
  v_status varchar(24);
BEGIN
  SELECT statutory_redemption_due_date, notice_sent_date, status
    INTO v_due, v_notice, v_status
    FROM ka_pawn_form_e_register
   WHERE id = NEW.form_e_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auction Guard Violation: Form-E pledge record % not found', NEW.form_e_id;
  END IF;
  IF v_status = 'REDEEMED' THEN
    RAISE EXCEPTION 'Auction Guard Violation: Pledge % is already redeemed', NEW.form_e_id;
  END IF;
  IF NEW.auction_date <= v_due THEN
    RAISE EXCEPTION 'Auction Guard Violation (KA Pawnbrokers Rules 1966): Cannot auction before statutory 1-year + 15-day redemption due date (%)', v_due;
  END IF;
  IF v_notice IS NULL THEN
    RAISE EXCEPTION 'Auction Guard Violation: Registered post notice_sent_date must be logged before auctioning pledge %', NEW.form_e_id;
  END IF;
  IF NEW.surplus_claim_deadline IS NULL THEN
    NEW.surplus_claim_deadline := (NEW.auction_date + INTERVAL '3 years')::date;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_pawn_auction_guard ON ka_pawn_form_g_sale_book;
CREATE TRIGGER trg_enforce_pawn_auction_guard
  BEFORE INSERT ON ka_pawn_form_g_sale_book
  FOR EACH ROW
  EXECUTE FUNCTION enforce_pawn_auction_guard();

-- 5. Karnataka Money-Lenders Rules 1965: Forms 4 & 5 Debtor Ledger View (Derived from GL)
CREATE OR REPLACE VIEW vw_ka_ml_form5_debtor_ledger AS
SELECT
  a.branch_code,
  a.id AS account_id,
  a.account_number,
  c.cif_number,
  c.full_name AS borrower_name,
  b.batch_ref,
  b.posted_at,
  l.gl_code,
  l.entry_type,
  l.amount,
  l.fee_component,
  l.narration,
  SUM(
    CASE
      WHEN l.gl_code IN ('1100_LOAN_PRINCIPAL', '1101') AND l.entry_type = 'DEBIT' THEN l.amount
      WHEN l.gl_code IN ('1100_LOAN_PRINCIPAL', '1101') AND l.entry_type = 'CREDIT' THEN -l.amount
      ELSE 0
    END
  ) OVER (PARTITION BY a.id ORDER BY b.posted_at ASC, l.created_at ASC, l.id ASC) AS running_principal_balance,
  SUM(
    CASE
      WHEN l.gl_code IN ('1102_INTEREST_RECEIVABLE', '1102') AND l.entry_type = 'DEBIT' THEN l.amount
      WHEN l.gl_code IN ('1102_INTEREST_RECEIVABLE', '1102') AND l.entry_type = 'CREDIT' THEN -l.amount
      ELSE 0
    END
  ) OVER (PARTITION BY a.id ORDER BY b.posted_at ASC, l.created_at ASC, l.id ASC) AS running_interest_balance
FROM gl_journal_lines l
JOIN gl_journal_batches b ON b.id = l.batch_id
JOIN accounts a ON a.account_number = b.source_entity_id OR a.id::text = b.source_entity_id
JOIN customers c ON c.id = a.customer_id
WHERE a.account_type = 'LOAN';

-- 6. Karnataka 2025 Quarterly & Annual District Authority Filing Snapshots
CREATE TABLE IF NOT EXISTS ka_statutory_filing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_code varchar(16) NOT NULL REFERENCES branch_licenses(branch_code),
  period_type varchar(16) NOT NULL CHECK (period_type IN ('QUARTERLY', 'ANNUAL')),
  period_label varchar(24) NOT NULL,
  due_date date NOT NULL,
  total_active_loans integer NOT NULL DEFAULT 0,
  total_principal_disbursed_inr numeric(15, 2) NOT NULL DEFAULT 0.00,
  max_roi_charged_percent numeric(5, 2) NOT NULL DEFAULT 0.00,
  export_csv_hash varchar(64) NOT NULL,
  dc_acknowledgment_no varchar(80),
  submitted_at timestamptz,
  status varchar(24) NOT NULL DEFAULT 'PENDING_FILING' CHECK (status IN ('PENDING_FILING', 'SUBMITTED', 'OVERDUE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (branch_code, period_type, period_label)
);

-- 7. Enable RLS on new statutory tables
DO $$
DECLARE
  t text;
  stat_tables text[] := ARRAY[
    'branch_licenses', 'ka_pawn_form_e_register', 'ka_pawn_form_g_sale_book', 'ka_statutory_filing_snapshots'
  ];
BEGIN
  FOREACH t IN ARRAY stat_tables LOOP
    EXECUTE format('ALTER TABLE IF EXISTS %I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    END IF;
  END LOOP;
END $$;
