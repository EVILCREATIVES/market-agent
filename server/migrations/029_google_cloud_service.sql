-- A Gemini connection can run on Google Cloud (Agent Platform) and bill the project's Cloud Billing
-- account, in place of the prepaid Gemini Developer API. Empty service means the Gemini Developer API.
ALTER TABLE market_agent_user_api_credentials
  ADD COLUMN IF NOT EXISTS service TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS project_id TEXT NOT NULL DEFAULT '';
