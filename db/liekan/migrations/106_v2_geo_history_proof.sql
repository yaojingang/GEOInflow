-- Bound to the immutable historical parts and the exact content digest used for this score.
ALTER TABLE liekan_v2_geo_score_cache ADD COLUMN history_proof jsonb;
