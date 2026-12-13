-- Add must_reset_password flag to users for forced first-login password rotation
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_reset_password" boolean DEFAULT false NOT NULL;
