CREATE TABLE evidence_attestations (
  id TEXT PRIMARY KEY,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  document_title TEXT NOT NULL,
  document_kind TEXT NOT NULL CHECK (document_kind IN ('document', 'thread')),
  document_revision INTEGER NOT NULL,
  document_updated_at TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  final_event_hash TEXT NOT NULL,
  event_count INTEGER NOT NULL
) STRICT;

CREATE INDEX evidence_attestations_document_generated_idx
  ON evidence_attestations(document_id, generated_at DESC);
