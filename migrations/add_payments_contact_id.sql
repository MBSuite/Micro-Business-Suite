-- Missing payments column used by lib/bridge-apply.ts (order.paid / rent.receipt).
-- Found 2026-12-19: Bridge apply failed with
--   column "contact_id" of relation "payments" does not exist
-- The integration test schema already declares it.

ALTER TABLE payments ADD COLUMN IF NOT EXISTS contact_id INTEGER;
