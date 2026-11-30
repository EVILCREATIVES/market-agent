CREATE TABLE IF NOT EXISTS market_agent_ai_config_versions (
  revision INTEGER PRIMARY KEY,
  settings JSONB NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS market_agent_admin_attempts (
  user_id TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
