ALTER TABLE documents
ADD COLUMN link_sharing_enabled INTEGER NOT NULL DEFAULT 0 CHECK (link_sharing_enabled IN (0, 1));

ALTER TABLE documents
ADD COLUMN public_token TEXT;

CREATE UNIQUE INDEX documents_public_token_idx
  ON documents(public_token)
  WHERE public_token IS NOT NULL;

CREATE TABLE document_members (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  invited_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (document_id, user_id)
) STRICT;

CREATE INDEX document_members_user_idx
  ON document_members(user_id, updated_at DESC);

CREATE TABLE document_invitations (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  invited_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (document_id, email)
) STRICT;

CREATE INDEX document_invitations_email_idx
  ON document_invitations(email COLLATE NOCASE);

ALTER TABLE document_events
ADD COLUMN author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE document_events
ADD COLUMN author_name TEXT;

ALTER TABLE document_events
ADD COLUMN author_email TEXT;

UPDATE document_events
SET
  author_user_id = (SELECT documents.user_id FROM documents WHERE documents.id = document_events.document_id),
  author_name = (
    SELECT users.name
    FROM documents
    JOIN users ON users.id = documents.user_id
    WHERE documents.id = document_events.document_id
  ),
  author_email = (
    SELECT users.email
    FROM documents
    JOIN users ON users.id = documents.user_id
    WHERE documents.id = document_events.document_id
  );
