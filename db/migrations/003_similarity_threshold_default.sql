-- =============================================================================
-- Quillion — Tune default similarity_threshold for nomic-embed-text (768d)
-- Eval benchmark showed positive matches >= 0.597 while unrelated queries sat
-- at 0.392–0.569; 0.30 passed 100% of unrelated chunks. Raising default to 0.55
-- eliminates false positives and skips slow LLM calls on off-topic prompts.
-- =============================================================================

ALTER TABLE workspace_ai_settings
  ALTER COLUMN similarity_threshold SET DEFAULT 0.55;

UPDATE workspace_ai_settings
  SET similarity_threshold = 0.55,
      updated_at = now()
  WHERE ABS(similarity_threshold - 0.30) < 0.001;
