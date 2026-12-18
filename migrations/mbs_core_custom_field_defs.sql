-- Custom field definitions for the Custom Forms / Form Builder module.
-- Scope: per company + module (e.g. contact, invoice, expense, journal).
-- Values are intentionally not stored here; entity forms read these
-- definitions and persist values with their own records.

CREATE TABLE IF NOT EXISTS custom_field_defs (
  id          SERIAL PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  module      VARCHAR(50) NOT NULL,
  field_key   VARCHAR(80) NOT NULL,
  label       VARCHAR(200) NOT NULL,
  field_type  VARCHAR(20) NOT NULL DEFAULT 'text',
  options     TEXT,
  required    BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT custom_field_defs_type_check
    CHECK (field_type IN ('text', 'textarea', 'number', 'date', 'select', 'checkbox')),
  CONSTRAINT custom_field_defs_key_unique UNIQUE (company_id, module, field_key)
);

CREATE INDEX IF NOT EXISTS custom_field_defs_company_module_idx
  ON custom_field_defs (company_id, module, sort_order);
