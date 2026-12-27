ALTER TABLE review_connections ADD COLUMN library_grant_id TEXT;

-- Progress never confers access. A library review must not create a draft grant.
CREATE TABLE review_activity (
  connection_id TEXT NOT NULL REFERENCES review_connections(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  reviewed_sequence INTEGER,
  revision INTEGER,
  updated_at TEXT,
  posted INTEGER,
  PRIMARY KEY (connection_id, document_id)
) STRICT;
INSERT INTO review_activity (connection_id, document_id, reviewed_sequence)
  SELECT connection_id, document_id, reviewed_sequence FROM review_grants
  WHERE reviewed_sequence IS NOT NULL;
CREATE INDEX review_activity_latest ON review_activity (document_id, updated_at DESC);
