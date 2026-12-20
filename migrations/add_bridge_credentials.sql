-- add_bridge_credentials.sql
-- Per-company Bridge keys. A Core admin issues a key for one company; the
-- merchant pastes it into their module UI. Keys are stored hashed (sha256) and
-- can be revoked per company without touching any other tenant.
CREATE TABLE IF NOT EXISTS bridge_credentials (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    key_hash TEXT NOT NULL UNIQUE,
    label VARCHAR(100),
    created_by INTEGER,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_bridge_credentials_company ON bridge_credentials(company_id);
CREATE INDEX IF NOT EXISTS idx_bridge_credentials_active ON bridge_credentials(key_hash) WHERE revoked_at IS NULL;
