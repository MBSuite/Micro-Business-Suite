-- fix_invoices_number_tenant_unique.sql
-- Invoice numbers are generated per company (INV001, INV002, ...), but the
-- original schema had a GLOBAL unique constraint on invoice_number. The second
-- company therefore collided with the first company's numbers and could not
-- create any invoice (found 2026-12-20 via the deployed Bridge E2E).
-- Owner decision: keep per-company numbering; uniqueness must be per company.
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_company_invoice_number
    ON invoices (company_id, invoice_number);
