-- =============================================================================
-- Quillion — Enforce at most one admin account per instance
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_single_admin
  ON users (role)
  WHERE role = 'admin';
