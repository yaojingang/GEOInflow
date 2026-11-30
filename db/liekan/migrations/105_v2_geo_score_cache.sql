-- One current score per site, timezone and representation. Its input digest includes
-- verified ClickHouse history and the PostgreSQL authority and control boundary.
CREATE TABLE liekan_v2_geo_score_cache (
  website_id uuid NOT NULL REFERENCES website(website_id) ON DELETE CASCADE,
  timezone text NOT NULL,
  view text NOT NULL CHECK (view IN ('summary', 'detail')),
  as_of date NOT NULL,
  input_digest text NOT NULL,
  calculated_at timestamptz NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (website_id, timezone, view)
);

CREATE FUNCTION liekan_v2_forget_geo_scores() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM liekan_v2_geo_score_cache WHERE website_id = NEW.website_id;
  RETURN NEW;
END
$$;
CREATE TRIGGER liekan_v2_forget_geo_on_deletion
AFTER INSERT OR UPDATE OF revision, pending_kind ON liekan_v2_evidence_deletion
FOR EACH ROW EXECUTE FUNCTION liekan_v2_forget_geo_scores();
