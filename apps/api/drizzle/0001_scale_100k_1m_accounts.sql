-- Scale migration for 100k - 1M+ accounts in Supabase / PostgreSQL
-- Safe to run idempotently via Supabase SQL Editor or psql

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Dedicated sort & composite indexes for /api/accounts
CREATE INDEX IF NOT EXISTS idx_accounts_created_at
  ON accounts (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_accounts_status_created_at
  ON accounts (status, created_at DESC);

-- 2. Trigram GIN indexes for fast ILIKE '%term%' search at 100k-1M+ scale
CREATE INDEX IF NOT EXISTS idx_accounts_account_number_trgm
  ON accounts USING gin (account_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_customers_full_name_trgm
  ON customers USING gin (full_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_customers_cif_number_trgm
  ON customers USING gin (cif_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_customers_village_taluk_trgm
  ON customers USING gin (village_taluk gin_trgm_ops);

-- 3. Lock-free monotonic sequences for O(1) CIF & CBS Account Number generation
CREATE SEQUENCE IF NOT EXISTS cbs_cif_seq START WITH 1011 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS cbs_account_seq START WITH 1011 INCREMENT BY 1;

CREATE OR REPLACE FUNCTION next_cbs_cif_serial()
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT nextval('cbs_cif_seq');
$$;

CREATE OR REPLACE FUNCTION next_cbs_account_serial()
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT nextval('cbs_account_seq');
$$;
