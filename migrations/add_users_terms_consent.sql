-- Record evidence of the terms/privacy consent given at registration.
-- Additive and idempotent: safe to run on existing databases.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version TEXT;
