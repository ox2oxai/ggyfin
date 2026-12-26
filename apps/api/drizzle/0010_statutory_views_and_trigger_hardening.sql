-- Migration 0010: Statutory Views, Trigger Hardening & Schema Alignment
-- Fixes:
-- 1. Index gl_journal_batches(source_entity_id) and eliminate unindexed OR join
-- 2. Enrich vw_ka_ml_form5_debtor_ledger with loan_details (opening_date, principal_amount, roi_percent, current_balance)
-- 3. Add vw_ka_ml_form6_7_annual_summary (1 row per loan account for Forms 6 & 7)
-- 4. Add caratage, stone_weight_grams, grace_days to ka_pawn_form_e_register
-- 5. Upgrade BEFORE INSERT triggers to BEFORE INSERT OR UPDATE
-- 6. Align prevent_penal_capitalization() across GL 1100_LOAN_PRINCIPAL and 1101

-- 1. Index for GL batch -> account lookup
CREATE INDEX IF NOT EXISTS idx_gl_batches_source_entity_id ON gl_journal_batches(source_entity_id);

-- 2. Align ka_pawn_form_e_register with ka_pawn_pledges fields
ALTER TABLE ka_pawn_form_e_register
  ADD COLUMN IF NOT EXISTS caratage integer NOT NULL DEFAULT 22 CHECK (caratage IN (18, 20, 22, 24)),
  ADD COLUMN IF NOT EXISTS stone_weight_grams numeric(10, 3) NOT NULL DEFAULT 0.000 CHECK (stone_weight_grams >= 0),
  ADD COLUMN IF NOT EXISTS grace_days integer NOT NULL DEFAULT 15 CHECK (grace_days BETWEEN 7 AND 15);

-- 3. Upgrade BEFORE INSERT triggers to BEFORE INSERT OR UPDATE
DROP TRIGGER IF EXISTS trg_sec269_cash_limit ON transactions;
CREATE TRIGGER trg_sec269_cash_limit
  BEFORE INSERT OR UPDATE ON transactions
  FOR EACH ROW
  EXECUTE FUNCTION enforce_sec269_cash_limit();

CREATE OR REPLACE FUNCTION set_form_e_statutory_due_date()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.statutory_redemption_due_date IS NULL OR (TG_OP = 'UPDATE' AND NEW.date_of_pawn IS DISTINCT FROM OLD.date_of_pawn) THEN
    NEW.statutory_redemption_due_date := (NEW.date_of_pawn + INTERVAL '1 year' + (COALESCE(NEW.grace_days, 15) || ' days')::interval)::date;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_form_e_due_date ON ka_pawn_form_e_register;
CREATE TRIGGER trg_form_e_due_date
  BEFORE INSERT OR UPDATE ON ka_pawn_form_e_register
  FOR EACH ROW
  EXECUTE FUNCTION set_form_e_statutory_due_date();

DROP TRIGGER IF EXISTS trg_enforce_pawn_auction_guard ON ka_pawn_form_g_sale_book;
CREATE TRIGGER trg_enforce_pawn_auction_guard
  BEFORE INSERT OR UPDATE ON ka_pawn_form_g_sale_book
  FOR EACH ROW
  EXECUTE FUNCTION enforce_pawn_auction_guard();

-- 4. Align prevent_penal_capitalization() across both GL code conventions
CREATE OR REPLACE FUNCTION prevent_penal_capitalization()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.gl_code IN ('1100_LOAN_PRINCIPAL', '1101')
     AND NEW.entry_type = 'DEBIT'
     AND UPPER(COALESCE(NEW.fee_component, '')) = 'DELAYED_PENAL_PAYMENT' THEN
    RAISE EXCEPTION 'Accounting Guard Violation: Delayed penal charges cannot be capitalized into loan principal (GL %)', NEW.gl_code;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 5. Recreate vw_ka_ml_form5_debtor_ledger with loan_details + opening_date + indexed joins
DROP VIEW IF EXISTS vw_ka_ml_form5_debtor_ledger CASCADE;
CREATE VIEW vw_ka_ml_form5_debtor_ledger AS
WITH resolved_batches AS (
  SELECT b.id AS batch_id, b.batch_ref, b.posted_at, a_num.id AS account_id
  FROM gl_journal_batches b
  JOIN accounts a_num ON a_num.account_number = b.source_entity_id
  WHERE a_num.account_type = 'LOAN'
  UNION ALL
  SELECT b.id AS batch_id, b.batch_ref, b.posted_at, a_id.id AS account_id
  FROM gl_journal_batches b
  JOIN accounts a_id ON a_id.id::text = b.source_entity_id
  WHERE a_id.account_type = 'LOAN'
    AND NOT EXISTS (SELECT 1 FROM accounts a_chk WHERE a_chk.account_number = b.source_entity_id)
)
SELECT
  a.branch_code,
  a.id AS account_id,
  a.account_number,
  c.cif_number,
  c.full_name AS borrower_name,
  a.opening_date,
  COALESCE(ld.principal_amount, 0.00) AS principal_amount,
  COALESCE(ld.interest_rate_percent, 0.00) AS roi_percent,
  a.current_balance,
  rb.batch_ref,
  rb.posted_at,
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
  ) OVER (PARTITION BY a.id ORDER BY rb.posted_at ASC, l.created_at ASC, l.id ASC) AS running_principal_balance,
  SUM(
    CASE
      WHEN l.gl_code IN ('1102_INTEREST_RECEIVABLE', '1102') AND l.entry_type = 'DEBIT' THEN l.amount
      WHEN l.gl_code IN ('1102_INTEREST_RECEIVABLE', '1102') AND l.entry_type = 'CREDIT' THEN -l.amount
      ELSE 0
    END
  ) OVER (PARTITION BY a.id ORDER BY rb.posted_at ASC, l.created_at ASC, l.id ASC) AS running_interest_balance
FROM gl_journal_lines l
JOIN resolved_batches rb ON rb.batch_id = l.batch_id
JOIN accounts a ON a.id = rb.account_id
JOIN customers c ON c.id = a.customer_id
LEFT JOIN loan_details ld ON ld.account_id = a.id;

-- 6. Dedicated 1-row-per-account summary view for Karnataka ML Rules Forms 6 & 7 Annual Debtor Statement
CREATE OR REPLACE VIEW vw_ka_ml_form6_7_annual_summary AS
SELECT
  a.branch_code,
  a.id AS account_id,
  a.account_number,
  c.cif_number,
  c.full_name AS borrower_name,
  a.opening_date,
  COALESCE(ld.principal_amount, 0.00) AS principal_amount,
  COALESCE(ld.interest_rate_percent, 0.00) AS roi_percent,
  a.current_balance,
  COALESCE(gl_agg.running_principal_balance, a.current_balance) AS running_principal_balance,
  COALESCE(gl_agg.running_interest_balance, 0.00) AS running_interest_balance
FROM accounts a
JOIN customers c ON c.id = a.customer_id
LEFT JOIN loan_details ld ON ld.account_id = a.id
LEFT JOIN LATERAL (
  SELECT
    SUM(
      CASE
        WHEN l.gl_code IN ('1100_LOAN_PRINCIPAL', '1101') AND l.entry_type = 'DEBIT' THEN l.amount
        WHEN l.gl_code IN ('1100_LOAN_PRINCIPAL', '1101') AND l.entry_type = 'CREDIT' THEN -l.amount
        ELSE 0
      END
    ) AS running_principal_balance,
    SUM(
      CASE
        WHEN l.gl_code IN ('1102_INTEREST_RECEIVABLE', '1102') AND l.entry_type = 'DEBIT' THEN l.amount
        WHEN l.gl_code IN ('1102_INTEREST_RECEIVABLE', '1102') AND l.entry_type = 'CREDIT' THEN -l.amount
        ELSE 0
      END
    ) AS running_interest_balance
  FROM gl_journal_batches b
  JOIN gl_journal_lines l ON l.batch_id = b.id
  WHERE b.source_entity_id = a.account_number OR b.source_entity_id = a.id::text
) gl_agg ON true
WHERE a.account_type = 'LOAN'
  AND a.account_number NOT LIKE 'TEST\_%' ESCAPE '\';
