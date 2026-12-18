-- Missing products columns used by app/actions/products.ts (createProduct).
-- Found 2026-12-18: deployed create-product failed with
--   column "supplier_cost" of relation "products" does not exist
-- The integration test schema already declares both columns.

ALTER TABLE products ADD COLUMN IF NOT EXISTS supplier_cost NUMERIC DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS markup_rate NUMERIC DEFAULT 0;
