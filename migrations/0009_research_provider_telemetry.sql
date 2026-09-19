CREATE TABLE ai_research_usage_monthly (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('wikipedia', 'brave', 'openai')),
  calls INTEGER NOT NULL DEFAULT 0,
  successes INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  total_latency_ms INTEGER NOT NULL DEFAULT 0,
  last_success_at TEXT,
  last_failure_at TEXT,
  PRIMARY KEY (user_id, month, provider)
) STRICT;

CREATE INDEX ai_research_usage_monthly_month_provider_idx
  ON ai_research_usage_monthly(month, provider);
