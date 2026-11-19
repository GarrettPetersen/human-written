CREATE TABLE review_handoffs (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  connection_id TEXT UNIQUE REFERENCES review_connections(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE,
  CHECK ((connection_id IS NULL) = (token_hash IS NULL))
) STRICT;

CREATE INDEX review_handoffs_pending_expiry ON review_handoffs(expires_at) WHERE connection_id IS NULL;
