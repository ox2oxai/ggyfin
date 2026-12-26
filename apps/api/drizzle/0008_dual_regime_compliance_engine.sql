-- Migration 0008: Dual-Regime Compliance Engine (Phase 1 Karnataka Money Lender/Pawnbroker + Phase 2 RBI NBFC-ICC)
-- Idempotent PostgreSQL / Supabase migration.

-- 1. Database-Driven Rule Registry (ENFORCE | SHADOW | DISABLED)
CREATE TABLE IF NOT EXISTS compliance_rule_registry (
  rule_code varchar(64) PRIMARY KEY,
  regime varchar(24) NOT NULL CHECK (regime IN ('PHASE_1_KA', 'COMMON', 'PHASE_2_RBI')),
  execution_mode varchar(16) NOT NULL CHECK (execution_mode IN ('ENFORCE', 'SHADOW', 'DISABLED')),
  rule_params jsonb NOT NULL DEFAULT '{}'::jsonb,
  description text NOT NULL,
  effective_from date NOT NULL DEFAULT CURRENT_DATE,
  updated_by varchar(64),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Shadow Compliance Diagnostics (Year-3 NBFC-ICC Readiness Tracking)
CREATE TABLE IF NOT EXISTS shadow_compliance_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code varchar(64) NOT NULL REFERENCES compliance_rule_registry(rule_code),
  entity_type varchar(40) NOT NULL,
  entity_id varchar(80) NOT NULL,
  passed boolean NOT NULL,
  variance_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  evaluated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_shadow_logs_rule_eval ON shadow_compliance_logs(rule_code, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_shadow_logs_passed ON shadow_compliance_logs(passed, evaluated_at DESC);

-- 3. Dynamic State / District Regulatory Rate Caps (Replaces hardcoded SQL CHECK rate locks)
CREATE TABLE IF NOT EXISTS regulatory_rate_caps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  regime varchar(24) NOT NULL DEFAULT 'PHASE_1_KA',
  district varchar(80) NOT NULL DEFAULT 'ALL_KARNATAKA',
  license_type varchar(32) NOT NULL CHECK (license_type IN ('MONEY_LENDER', 'PAWNBROKER', 'NBFC_ICC')),
  license_number varchar(80),
  product_category varchar(40) NOT NULL,
  is_secured boolean NOT NULL,
  max_roi_percent numeric(5, 2) NOT NULL CHECK (max_roi_percent > 0 AND max_roi_percent <= 36),
  min_principal numeric(15, 2) NOT NULL DEFAULT 500.00,
  max_principal numeric(15, 2) NOT NULL DEFAULT 500000.00,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (regime, district, license_type, product_category, is_secured)
);

-- 4. Immutable Double-Entry GL Sub-Ledger (Batches + Lines with Deferred Balance Trigger)
CREATE TABLE IF NOT EXISTS gl_journal_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_ref varchar(40) NOT NULL UNIQUE,
  source_module varchar(40) NOT NULL,
  source_entity_id varchar(80),
  narration text NOT NULL,
  is_opex_software boolean NOT NULL DEFAULT false,
  posted_by_user_id uuid REFERENCES users(id),
  posted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gl_journal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES gl_journal_batches(id) ON DELETE RESTRICT,
  gl_account_id uuid NOT NULL REFERENCES gl_accounts(id),
  gl_code varchar(20) NOT NULL,
  entry_type transaction_type NOT NULL,
  amount numeric(15, 2) NOT NULL CHECK (amount > 0),
  fee_component varchar(40),
  narration text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gl_lines_batch ON gl_journal_lines(batch_id);
CREATE INDEX IF NOT EXISTS idx_gl_lines_code ON gl_journal_lines(gl_code);

CREATE OR REPLACE FUNCTION enforce_gl_batch_balanced()
RETURNS TRIGGER AS $$
DECLARE
  v_batch_id uuid;
  v_debits numeric(15, 2);
  v_credits numeric(15, 2);
  v_count integer;
BEGIN
  v_batch_id := COALESCE(NEW.batch_id, OLD.batch_id);
  SELECT
    COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0),
    COUNT(*)
  INTO v_debits, v_credits, v_count
  FROM gl_journal_lines
  WHERE batch_id = v_batch_id;

  IF v_count < 2 OR v_debits <> v_credits THEN
    RAISE EXCEPTION 'Double-Entry GL Violation: Batch % is unbalanced (Debits %, Credits %, Lines %)',
      v_batch_id, v_debits, v_credits, v_count;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_gl_batch_balanced ON gl_journal_lines;
CREATE CONSTRAINT TRIGGER trg_gl_batch_balanced
  AFTER INSERT OR UPDATE OR DELETE ON gl_journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION enforce_gl_batch_balanced();

-- Hard-block delayed penal charges from ever capitalizing into Loan Portfolio Principal (GL 1101)
CREATE OR REPLACE FUNCTION prevent_penal_capitalization()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.gl_code = '1101' AND NEW.entry_type = 'DEBIT' AND UPPER(COALESCE(NEW.fee_component, '')) = 'DELAYED_PENAL_PAYMENT' THEN
    RAISE EXCEPTION 'Accounting Guard Violation: Delayed penal charges cannot be capitalized into loan principal (GL 1101)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_penal_capitalization ON gl_journal_lines;
CREATE TRIGGER trg_prevent_penal_capitalization
  BEFORE INSERT OR UPDATE ON gl_journal_lines
  FOR EACH ROW
  EXECUTE FUNCTION prevent_penal_capitalization();

-- 5. Income Tax Act Sec 269SS / 269T DB-Level Guard (>= ₹20,000 Cash Blocked)
CREATE OR REPLACE FUNCTION enforce_sec269_cash_limit()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.mode = 'CASH' AND NEW.amount >= 20000.00 THEN
    RAISE EXCEPTION 'Income Tax Sec 269SS/269T Violation: Cash loan disbursement or repayment >= Rs 20,000 (%) is strictly prohibited', NEW.amount;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sec269_cash_limit ON transactions;
CREATE TRIGGER trg_sec269_cash_limit
  BEFORE INSERT ON transactions
  FOR EACH ROW
  EXECUTE FUNCTION enforce_sec269_cash_limit();

-- 6. Karnataka Pawnbroker & Gold/Silver Collateral Tables (Phase 1 Form-E/F/G/H + Phase 2 RBI LTV & 7-Day SLA)
CREATE TABLE IF NOT EXISTS gold_rate_feed (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_date date NOT NULL,
  caratage integer NOT NULL CHECK (caratage IN (18, 20, 22, 24)),
  source varchar(32) NOT NULL DEFAULT 'IBJA',
  price_per_gram numeric(12, 2) NOT NULL CHECK (price_per_gram > 0),
  trailing_30d_avg numeric(12, 2) NOT NULL CHECK (trailing_30d_avg > 0),
  ingested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rate_date, caratage, source)
);

CREATE TABLE IF NOT EXISTS ka_pawn_pledges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  pawn_ticket_no varchar(40) NOT NULL UNIQUE,
  item_description text NOT NULL,
  item_category varchar(24) NOT NULL DEFAULT 'ORNAMENT' CHECK (item_category IN ('ORNAMENT', 'BANK_COIN', 'BULLION')),
  caratage integer NOT NULL CHECK (caratage IN (18, 20, 22, 24)),
  gross_weight_grams numeric(10, 3) NOT NULL CHECK (gross_weight_grams > 0),
  stone_weight_grams numeric(10, 3) NOT NULL DEFAULT 0.000,
  net_weight_grams numeric(10, 3) NOT NULL CHECK (net_weight_grams > 0),
  pledge_date date NOT NULL DEFAULT CURRENT_DATE,
  redemption_due_date date NOT NULL,
  grace_days integer NOT NULL DEFAULT 15 CHECK (grace_days BETWEEN 7 AND 15),
  status varchar(24) NOT NULL DEFAULT 'PLEDGED' CHECK (status IN ('PLEDGED', 'REDEEMED', 'AUCTION_NOTICE', 'AUCTIONED')),
  closed_at timestamptz,
  released_at timestamptz,
  release_sla_due_at timestamptz,
  auction_reserve_price numeric(15, 2),
  auction_sale_price numeric(15, 2),
  failed_auction_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pawn_pledges_acc ON ka_pawn_pledges(account_id);
CREATE INDEX IF NOT EXISTS idx_pawn_pledges_cust ON ka_pawn_pledges(customer_id);

-- 7. Karnataka 2025 Microloan Household Income & Debt Affidavit
CREATE TABLE IF NOT EXISTS ka_borrower_affidavits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  monthly_household_income numeric(15, 2) NOT NULL CHECK (monthly_household_income >= 0),
  existing_monthly_debt_emi numeric(15, 2) NOT NULL DEFAULT 0.00,
  existing_total_debt numeric(15, 2) NOT NULL DEFAULT 0.00,
  loan_purpose text NOT NULL,
  affidavit_signed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Digital Lending Consent Revocation, 30-Day Grievance SLA & Staging Outbox
CREATE TABLE IF NOT EXISTS consent_revocation_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  consent_scope varchar(64) NOT NULL,
  status varchar(16) NOT NULL CHECK (status IN ('GRANTED', 'REVOKED')),
  reason text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS grievance_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number varchar(32) NOT NULL UNIQUE,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  subject varchar(200) NOT NULL,
  description text NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'ESCALATED', 'RESOLVED')),
  sla_due_at timestamptz NOT NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS regulatory_staging_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code varchar(64) NOT NULL,
  adapter_name varchar(40) NOT NULL,
  file_name varchar(120) NOT NULL,
  format varchar(24) NOT NULL,
  record_count integer NOT NULL DEFAULT 0,
  payload_preview text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Seed Default Rule Registry (Phase 1 ENFORCE, Common ENFORCE, Phase 2 SHADOW/DISABLED)
INSERT INTO compliance_rule_registry (rule_code, regime, execution_mode, rule_params, description) VALUES
  ('KA_INTEREST_CAP', 'PHASE_1_KA', 'ENFORCE', '{"securedMaxRoi": 14.0, "unsecuredMaxRoi": 16.0, "district": "ALL_KARNATAKA"}'::jsonb, 'Karnataka Money Lenders / Pawnbrokers dynamic interest rate ceiling'),
  ('KA_2025_MICROLOAN_GUARD', 'PHASE_1_KA', 'ENFORCE', '{"requireZeroCollateralOnUnsecured": true, "allowedFees": ["INTEREST", "PROCESSING_CHARGE", "INSURANCE_PREMIUM", "DELAYED_PENAL_PAYMENT"], "requireBilingualKfs": true}'::jsonb, 'Karnataka 2025 Microloan Act zero-collateral, 4-fee lock & EN/KN KFS guard'),
  ('KA_STATUTORY_REGISTERS', 'PHASE_1_KA', 'ENFORCE', '{"pawnRedemptionMonths": 12, "pawnGraceDaysMin": 7, "pawnGraceDaysMax": 15, "quarterlyDueDay": 10}'::jsonb, 'Karnataka ML Rules 1965 Forms 4-12 & Pawnbroker Rules 1966 Forms E-H'),
  ('SEC_269SS_269T_CASH_LIMIT', 'COMMON', 'ENFORCE', '{"maxCashDisbursement": 19999.99, "maxCashRepayment": 19999.99}'::jsonb, 'Income Tax Sec 269SS/269T strict < Rs 20,000 cash limit'),
  ('GL_NOF_OPEX_GUARD', 'COMMON', 'ENFORCE', '{"blockPenalCapitalization": true, "softwareCostTreatment": "OPEX_PNL"}'::jsonb, 'Immutable balanced GL batches, no penal capitalization, OPEX software for NOF protection'),
  ('RBI_GOLD_TIERED_LTV', 'PHASE_2_RBI', 'SHADOW', '{"maxBulletMonths": 12, "tier1Limit": 250000, "tier1Ltv": 85, "tier2Limit": 500000, "tier2Ltv": 80, "tier3Ltv": 75, "maxOrnamentGrams": 1000, "maxBankCoinGrams": 50}'::jsonb, 'RBI Gold & Silver Collateral Directions 2025/2026 tiered LTV & weight caps'),
  ('RBI_GOLD_7DAY_RELEASE_SLA', 'PHASE_2_RBI', 'SHADOW', '{"releaseWorkingDays": 7, "dailyCompensationInr": 5000, "auctionFloorPct": 90, "auctionRetryFloorPct": 85}'::jsonb, 'RBI 7-working-day gold release SLA and 90%/85% auction floor'),
  ('RBI_90DPD_NPA_CLASSIFIER', 'PHASE_2_RBI', 'SHADOW', '{"sma0Days": [1, 30], "sma1Days": [31, 60], "sma2Days": [61, 90], "npaDays": 91}'::jsonb, 'Nightly RBI 90-DPD SMA/NPA classification & Ind-AS shadow provisioning'),
  ('RBI_DIGITAL_LENDING_2025', 'PHASE_2_RBI', 'SHADOW', '{"minCoolingOffDays": 1, "recoveryStartHour": 8, "recoveryEndHour": 19, "grievanceSlaDays": 30}'::jsonb, 'RBI Digital Lending APR IRR, cooling-off, recovery hours & 30-day grievance SLA'),
  ('RBI_4CIC_FORTNIGHTLY_PUSH', 'PHASE_2_RBI', 'DISABLED', '{"bureaus": ["CIBIL", "EXPERIAN", "EQUIFAX", "CRIF"], "cadenceDays": 15}'::jsonb, '4-CIC fortnightly bureau upload routed to MockRegulatoryAdapter until CoR'),
  ('RBI_CKYC_SYNC', 'PHASE_2_RBI', 'DISABLED', '{"registry": "CERSAI_CKYC"}'::jsonb, 'CKYC registry push routed to MockRegulatoryAdapter until CoR'),
  ('RBI_CIMS_REPORTING', 'PHASE_2_RBI', 'DISABLED', '{"portal": "RBI_CIMS"}'::jsonb, 'RBI CIMS regulatory return exporter routed to MockRegulatoryAdapter until CoR')
ON CONFLICT (rule_code) DO NOTHING;

INSERT INTO regulatory_rate_caps (regime, district, license_type, product_category, is_secured, max_roi_percent, min_principal, max_principal) VALUES
  ('PHASE_1_KA', 'ALL_KARNATAKA', 'MONEY_LENDER', 'STANDARD', true, 14.00, 500.00, 1000000.00),
  ('PHASE_1_KA', 'ALL_KARNATAKA', 'MONEY_LENDER', 'STANDARD', false, 16.00, 500.00, 500000.00),
  ('PHASE_1_KA', 'ALL_KARNATAKA', 'PAWNBROKER', 'GOLD_PLEDGE', true, 14.00, 500.00, 1000000.00),
  ('PHASE_2_RBI', 'ALL_KARNATAKA', 'NBFC_ICC', 'STANDARD', true, 24.00, 1000.00, 2500000.00),
  ('PHASE_2_RBI', 'ALL_KARNATAKA', 'NBFC_ICC', 'STANDARD', false, 26.00, 1000.00, 500000.00)
ON CONFLICT (regime, district, license_type, product_category, is_secured) DO NOTHING;

-- 10. Enable RLS on all new tables
DO $$
DECLARE
  t text;
  new_tables text[] := ARRAY[
    'compliance_rule_registry', 'shadow_compliance_logs', 'regulatory_rate_caps',
    'gl_journal_batches', 'gl_journal_lines', 'gold_rate_feed', 'ka_pawn_pledges',
    'ka_borrower_affidavits', 'consent_revocation_logs', 'grievance_tickets',
    'regulatory_staging_outbox'
  ];
BEGIN
  FOREACH t IN ARRAY new_tables LOOP
    EXECUTE format('ALTER TABLE IF EXISTS %I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    END IF;
  END LOOP;
END $$;
