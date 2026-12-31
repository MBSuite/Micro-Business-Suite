-- One-time TOTP guard: record the matched timestep so the same TOTP code
-- cannot be replayed within the accepted validity window.
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS user_totp_used_steps (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  step BIGINT NOT NULL,
  used_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, step)
);

CREATE INDEX IF NOT EXISTS idx_user_totp_used_steps_used_at
  ON user_totp_used_steps (used_at);
