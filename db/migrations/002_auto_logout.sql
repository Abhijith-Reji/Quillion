-- =============================================================================
-- Quillion — Configurable Session Auto-Logout Policy
-- Admin can enable/disable auto-logout instance-wide and set the default timeout.
-- Users can override their personal inactivity timeout within [5, 240] minutes.
-- =============================================================================

ALTER TABLE instance_ai_config
  ADD COLUMN IF NOT EXISTS auto_logout_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS default_auto_logout_minutes INTEGER NOT NULL DEFAULT 30
    CHECK (default_auto_logout_minutes BETWEEN 5 AND 240);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS auto_logout_minutes INTEGER NULL
    CHECK (auto_logout_minutes IS NULL OR auto_logout_minutes BETWEEN 5 AND 240);
