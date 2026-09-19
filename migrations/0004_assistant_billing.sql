ALTER TABLE users
ADD COLUMN stripe_customer_id TEXT;

ALTER TABLE users
ADD COLUMN stripe_subscription_id TEXT;

ALTER TABLE users
ADD COLUMN stripe_subscription_status TEXT;

ALTER TABLE users
ADD COLUMN stripe_current_period_end TEXT;

CREATE UNIQUE INDEX users_stripe_customer_id_idx
  ON users(stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE UNIQUE INDEX users_stripe_subscription_id_idx
  ON users(stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

ALTER TABLE documents
ADD COLUMN ai_characters INTEGER NOT NULL DEFAULT 0;

CREATE TABLE ai_usage_monthly (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  web_requests INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  used_units INTEGER NOT NULL DEFAULT 0,
  reserved_units INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, month)
) STRICT;

CREATE TABLE ai_messages (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  prompt_kind TEXT CHECK (prompt_kind IN ('prompt', 'editing_pass')),
  web_requested INTEGER NOT NULL DEFAULT 0 CHECK (web_requested IN (0, 1)),
  web_used INTEGER NOT NULL DEFAULT 0 CHECK (web_used IN (0, 1)),
  sources TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  response_id TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX ai_messages_document_user_created_idx
  ON ai_messages(document_id, user_id, created_at ASC);

CREATE TABLE ai_suggestions (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES ai_messages(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('typo', 'grammar', 'clarity', 'structure', 'style', 'fact')),
  quote TEXT NOT NULL,
  occurrence INTEGER NOT NULL DEFAULT 1,
  from_offset INTEGER NOT NULL,
  to_offset INTEGER NOT NULL,
  explanation TEXT NOT NULL,
  replacement TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed')),
  position_x REAL,
  position_y REAL,
  collapsed INTEGER NOT NULL DEFAULT 0 CHECK (collapsed IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX ai_suggestions_document_user_status_idx
  ON ai_suggestions(document_id, user_id, status, created_at ASC);

CREATE TABLE document_ai_state (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_reviewed_sequence INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (document_id, user_id)
) STRICT;

CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing', 'processed')),
  created_at TEXT NOT NULL,
  processed_at TEXT
) STRICT;
