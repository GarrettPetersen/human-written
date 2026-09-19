ALTER TABLE users
ADD COLUMN crash_telemetry_enabled INTEGER
CHECK (crash_telemetry_enabled IN (0, 1));

CREATE TABLE crash_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  dedupe_bucket INTEGER NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('render', 'runtime', 'rejection', 'api')),
  error_name TEXT NOT NULL,
  stack TEXT NOT NULL,
  route TEXT NOT NULL,
  viewport TEXT NOT NULL CHECK (viewport IN ('small', 'medium', 'large', 'unknown')),
  build TEXT NOT NULL,
  browser TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  UNIQUE (user_id, fingerprint, dedupe_bucket)
) STRICT;

CREATE INDEX crash_reports_occurred_at_idx
  ON crash_reports(occurred_at DESC);

CREATE INDEX crash_reports_fingerprint_occurred_idx
  ON crash_reports(fingerprint, occurred_at DESC);

CREATE TABLE crash_report_rate_limits (
  window_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_count INTEGER NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX crash_report_rate_limits_updated_at_idx
  ON crash_report_rate_limits(updated_at);
