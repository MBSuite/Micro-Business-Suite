-- Values entered for custom field definitions (Custom Forms / Form Builder).
-- Scoped per company + entity (e.g. contact id 12). A definition delete
-- cascades its values.

CREATE TABLE IF NOT EXISTS custom_field_values (
  id          SERIAL PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  field_id    INTEGER NOT NULL REFERENCES custom_field_defs(id) ON DELETE CASCADE,
  entity_type VARCHAR(50) NOT NULL,
  entity_id   VARCHAR(100) NOT NULL,
  value       TEXT,
  created_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT custom_field_values_unique UNIQUE (field_id, entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS custom_field_values_company_entity_idx
  ON custom_field_values (company_id, entity_type, entity_id);
