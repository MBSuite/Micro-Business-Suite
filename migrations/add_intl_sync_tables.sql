-- INTL sync intake/projection tables (moved from runtime DDL in app/api/intl-sync/push/route.ts)
-- Draft/PoC tables for cross-branch sync intake. Idempotent; safe to re-run.
-- Runtime must not create/alter schema.

CREATE TABLE IF NOT EXISTS intl_sync_inbox (
  id bigserial PRIMARY KEY,
  company_id text NOT NULL,
  branch_id text NOT NULL,
  seq bigint NOT NULL,
  event_type text NOT NULL,
  entity_id text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  event_data jsonb NOT NULL,
  source_created_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS intl_sync_applied (
  id bigserial PRIMARY KEY,
  idempotency_key text NOT NULL UNIQUE,
  company_id text NOT NULL,
  branch_id text NOT NULL,
  event_type text NOT NULL,
  entity_id text NOT NULL,
  apply_status text NOT NULL DEFAULT 'recorded',
  apply_note text,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- Latest-state projection (staging only — NOT Core accounting/business tables).
-- One row per (company, branch, entity kind, entity).
CREATE TABLE IF NOT EXISTS intl_sync_projection (
  id bigserial PRIMARY KEY,
  company_id text NOT NULL,
  branch_id text NOT NULL,
  entity_kind text NOT NULL,
  entity_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  source_seq bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, branch_id, entity_kind, entity_id)
);
