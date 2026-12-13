-- Migration 0005: Enable Supabase Row-Level Security (RLS) across all new Core Banking & Audit tables
-- Blocks direct PostgREST / anon-key client access while service_role server APIs operate cleanly.

DO $$
DECLARE
  t text;
  rls_tables text[] := ARRAY[
    'account_nominees',
    'cheque_books',
    'issued_cheques',
    'fixed_deposits',
    'recurring_deposits',
    'rd_installments',
    'loan_guarantors',
    'loan_repayment_schedule',
    'pigmy_accounts',
    'pigmy_collections',
    'gl_accounts',
    'gl_journal_entries',
    'db_audit_events'
  ];
BEGIN
  FOREACH t IN ARRAY rls_tables LOOP
    EXECUTE format('ALTER TABLE IF EXISTS %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
  END LOOP;
END $$;
