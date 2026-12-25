-- Migration 0006: Allow multiple Fixed Deposits (FD) and Recurring Deposits (RD) per member account
-- Each FD / RD is uniquely identified by fd_receipt_number / rd_certificate_number.

ALTER TABLE fixed_deposits DROP CONSTRAINT IF EXISTS fixed_deposits_account_id_key;
ALTER TABLE recurring_deposits DROP CONSTRAINT IF EXISTS recurring_deposits_account_id_key;
