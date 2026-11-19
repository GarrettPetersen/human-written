ALTER TABLE oauth_states ADD COLUMN return_path TEXT;

CREATE TABLE review_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  label TEXT NOT NULL,
  UNIQUE (user_id, client_id)
) STRICT;

CREATE TABLE review_grants (
  connection_id TEXT NOT NULL REFERENCES review_connections(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  reviewed_sequence INTEGER,
  PRIMARY KEY (connection_id, document_id)
) STRICT;

CREATE TABLE review_batches (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES review_connections(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE review_suggestions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('typo', 'grammar', 'clarity', 'structure', 'style', 'fact')),
  quote TEXT NOT NULL,
  occurrence INTEGER NOT NULL DEFAULT 1,
  from_offset INTEGER NOT NULL,
  to_offset INTEGER NOT NULL,
  block_id TEXT,
  context_before TEXT,
  context_after TEXT,
  explanation TEXT NOT NULL,
  replacement TEXT,
  source_url TEXT,
  reviewer TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed')),
  position_x REAL,
  position_y REAL,
  collapsed INTEGER NOT NULL DEFAULT 0 CHECK (collapsed IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX review_suggestions_document_user_idx
  ON review_suggestions(document_id, user_id, created_at);

INSERT INTO review_suggestions (
  id, document_id, user_id, category, quote, occurrence, from_offset, to_offset,
  explanation, replacement, reviewer, status, position_x, position_y, collapsed, created_at, updated_at
)
SELECT id, document_id, user_id, category, quote, occurrence, from_offset, to_offset,
       explanation, replacement, 'Human Penned', status, position_x, position_y, collapsed, created_at, updated_at
FROM ai_suggestions;
