import { json } from "./http";
import type { AppEnv, UserRow } from "./types";

type OverviewRow = {
  users: number;
  documents: number;
  open_documents: number;
  threads: number;
  shared_documents: number;
  collaborators: number;
  active_writers_30d: number;
  total_edits: number;
  edits_today: number;
  current_characters: number;
  typed_characters: number;
  pasted_characters: number;
  ai_characters: number;
  spellchecked_characters: number;
  cut_characters: number;
  external_reviews: number;
  accepted_suggestions: number;
};

type ActivityRow = { day: string; edits: number; writers: number };
type FinanceRow = {
  active_pro: number;
  trialing: number;
  payment_attention: number;
  active_sessions: number;
  open_invitations: number;
  ai_requests: number;
  web_requests: number;
  input_tokens: number;
  output_tokens: number;
  used_units: number;
  open_suggestions: number;
  accepted_suggestions: number;
  dismissed_suggestions: number;
};
type ModelUsageRow = { model: string | null; input_tokens: number; output_tokens: number };
type RecentUserRow = {
  id: string;
  name: string;
  email: string;
  is_admin: number;
  stripe_subscription_status: string | null;
  created_at: string;
  updated_at: string;
  documents: number;
  ai_units: number;
};
type MonthlyUsageRow = {
  month: string;
  requests: number;
  web_requests: number;
  input_tokens: number;
  output_tokens: number;
  used_units: number;
};
type ResearchUsageRow = {
  provider: "wikipedia" | "brave" | "openai";
  calls: number;
  successes: number;
  failures: number;
  total_latency_ms: number;
  last_success_at: string | null;
  last_failure_at: string | null;
};
type TelemetryOverviewRow = {
  reports_24h: number;
  reports_7d: number;
  affected_writers_7d: number;
  latest_report_at: string | null;
  enabled_writers: number;
  decided_writers: number;
  total_writers: number;
};
type TelemetryActivityRow = { day: string; reports: number; writers: number };
type TelemetryIssueRow = {
  fingerprint: string;
  category: "render" | "runtime" | "rejection" | "api";
  error_name: string;
  route: string;
  browser: string;
  build: string;
  reports: number;
  writers: number;
  last_seen_at: string;
};

const MODEL_RATES_USD_PER_MILLION = {
  "gpt-5.6-luna": { input: 0.2, output: 1.2 },
  "gpt-5.6-terra": { input: 2, output: 12 },
  "gpt-5.6-sol": { input: 5, output: 30 },
} as const;

export async function dashboard(env: AppEnv, user: UserRow): Promise<Response> {
  const activityStart = startOfUtcDay(new Date(Date.now() - 13 * 24 * 60 * 60 * 1000));
  const [overview, activity] = await Promise.all([
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM users) AS users,
         (SELECT COUNT(*) FROM documents) AS documents,
         (SELECT COUNT(*) FROM documents WHERE archived_at IS NULL) AS open_documents,
         (SELECT COUNT(*) FROM documents WHERE kind = 'thread') AS threads,
         (SELECT COUNT(*) FROM documents WHERE link_sharing_enabled = 1) AS shared_documents,
         (SELECT COUNT(*) FROM document_members) AS collaborators,
         (SELECT COUNT(DISTINCT author_user_id) FROM document_events
            WHERE author_user_id IS NOT NULL
              AND occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')) AS active_writers_30d,
         (SELECT COUNT(*) FROM document_events WHERE kind <> 'create') AS total_edits,
         (SELECT COUNT(*) FROM document_events
            WHERE kind <> 'create' AND occurred_at >= strftime('%Y-%m-%dT00:00:00.000Z', 'now')) AS edits_today,
         COALESCE((SELECT SUM(LENGTH(content)) FROM documents), 0) AS current_characters,
         COALESCE((SELECT SUM(typed_characters) FROM documents), 0) AS typed_characters,
         COALESCE((SELECT SUM(pasted_characters) FROM documents), 0) AS pasted_characters,
         COALESCE((SELECT SUM(ai_characters) FROM documents), 0) AS ai_characters,
         COALESCE((SELECT SUM(spellchecked_characters) FROM documents), 0) AS spellchecked_characters,
         COALESCE((SELECT SUM(cut_characters) FROM documents), 0) AS cut_characters,
         (SELECT COUNT(*) FROM review_batches) AS external_reviews,
         (SELECT COUNT(*) FROM review_suggestions WHERE status = 'accepted') AS accepted_suggestions`,
    ).first<OverviewRow>(),
    env.DB.prepare(
      `SELECT substr(occurred_at, 1, 10) AS day,
              COUNT(*) AS edits,
              COUNT(DISTINCT author_user_id) AS writers
       FROM document_events
       WHERE kind <> 'create' AND occurred_at >= ?
       GROUP BY substr(occurred_at, 1, 10)
       ORDER BY day ASC`,
    ).bind(activityStart.toISOString()).all<ActivityRow>(),
  ]);
  if (!overview) throw new Error("The dashboard overview query returned no row.");

  return json({
    generatedAt: new Date().toISOString(),
    overview: publicOverview(overview),
    activity: fillDailySeries(activityStart, activity.results, { edits: 0, writers: 0 }),
    admin: user.is_admin === 1 ? await adminDashboard(env) : null,
  });
}

async function adminDashboard(env: AppEnv) {
  const month = new Date().toISOString().slice(0, 7);
  const telemetryStart = startOfUtcDay(new Date(Date.now() - 13 * 24 * 60 * 60 * 1000));
  const [finance, modelUsage, recentUsers, monthlyUsage, researchUsage, telemetryOverview, telemetryActivity, telemetryIssues] = await Promise.all([
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE stripe_subscription_status = 'active') AS active_pro,
         (SELECT COUNT(*) FROM users WHERE stripe_subscription_status = 'trialing') AS trialing,
         (SELECT COUNT(*) FROM users WHERE stripe_subscription_status IN ('past_due', 'unpaid', 'incomplete')) AS payment_attention,
         (SELECT COUNT(*) FROM sessions WHERE expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS active_sessions,
         (SELECT COUNT(*) FROM document_invitations) AS open_invitations,
         COALESCE((SELECT SUM(requests) FROM ai_usage_monthly WHERE month = ?), 0) AS ai_requests,
         COALESCE((SELECT SUM(web_requests) FROM ai_usage_monthly WHERE month = ?), 0) AS web_requests,
         COALESCE((SELECT SUM(input_tokens) FROM ai_usage_monthly WHERE month = ?), 0) AS input_tokens,
         COALESCE((SELECT SUM(output_tokens) FROM ai_usage_monthly WHERE month = ?), 0) AS output_tokens,
         COALESCE((SELECT SUM(used_units) FROM ai_usage_monthly WHERE month = ?), 0) AS used_units,
         (SELECT COUNT(*) FROM review_suggestions WHERE status = 'open') AS open_suggestions,
         (SELECT COUNT(*) FROM review_suggestions WHERE status = 'accepted') AS accepted_suggestions,
         (SELECT COUNT(*) FROM review_suggestions WHERE status = 'dismissed') AS dismissed_suggestions`,
    ).bind(month, month, month, month, month).first<FinanceRow>(),
    env.DB.prepare(
      `SELECT model, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens
       FROM ai_messages
       WHERE role = 'assistant' AND substr(created_at, 1, 7) = ?
       GROUP BY model`,
    ).bind(month).all<ModelUsageRow>(),
    env.DB.prepare(
      `SELECT
         users.id, users.name, users.email, users.is_admin,
         users.stripe_subscription_status, users.created_at, users.updated_at,
         (SELECT COUNT(*) FROM documents WHERE documents.user_id = users.id) AS documents,
         COALESCE((SELECT used_units FROM ai_usage_monthly
                   WHERE ai_usage_monthly.user_id = users.id AND month = ?), 0) AS ai_units
       FROM users
       ORDER BY users.created_at DESC
       LIMIT 20`,
    ).bind(month).all<RecentUserRow>(),
    env.DB.prepare(
      `SELECT month,
              SUM(requests) AS requests,
              SUM(web_requests) AS web_requests,
              SUM(input_tokens) AS input_tokens,
              SUM(output_tokens) AS output_tokens,
              SUM(used_units) AS used_units
       FROM ai_usage_monthly
       GROUP BY month
       ORDER BY month DESC
       LIMIT 6`,
    ).all<MonthlyUsageRow>(),
    env.DB.prepare(
      `SELECT provider,
              SUM(calls) AS calls,
              SUM(successes) AS successes,
              SUM(failures) AS failures,
              SUM(total_latency_ms) AS total_latency_ms,
              MAX(last_success_at) AS last_success_at,
              MAX(last_failure_at) AS last_failure_at
       FROM ai_research_usage_monthly
       WHERE month = ?
       GROUP BY provider`,
    ).bind(month).all<ResearchUsageRow>(),
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM crash_reports
            WHERE occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-24 hours')) AS reports_24h,
         (SELECT COUNT(*) FROM crash_reports
            WHERE occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')) AS reports_7d,
         (SELECT COUNT(DISTINCT user_id) FROM crash_reports
            WHERE occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')) AS affected_writers_7d,
         (SELECT MAX(occurred_at) FROM crash_reports) AS latest_report_at,
         (SELECT COUNT(*) FROM users WHERE crash_telemetry_enabled = 1) AS enabled_writers,
         (SELECT COUNT(*) FROM users WHERE crash_telemetry_enabled IS NOT NULL) AS decided_writers,
         (SELECT COUNT(*) FROM users) AS total_writers`,
    ).first<TelemetryOverviewRow>(),
    env.DB.prepare(
      `SELECT substr(occurred_at, 1, 10) AS day,
              COUNT(*) AS reports,
              COUNT(DISTINCT user_id) AS writers
       FROM crash_reports
       WHERE occurred_at >= ?
       GROUP BY substr(occurred_at, 1, 10)
       ORDER BY day ASC`,
    ).bind(telemetryStart.toISOString()).all<TelemetryActivityRow>(),
    env.DB.prepare(
      `WITH grouped AS (
         SELECT fingerprint,
                COUNT(*) AS reports,
                COUNT(DISTINCT user_id) AS writers,
                MAX(occurred_at) AS last_seen_at
         FROM crash_reports
         WHERE occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')
         GROUP BY fingerprint
         ORDER BY reports DESC, last_seen_at DESC
         LIMIT 10
       )
       SELECT grouped.fingerprint, grouped.reports, grouped.writers, grouped.last_seen_at,
              latest.category, latest.error_name, latest.route, latest.browser, latest.build
       FROM grouped
       JOIN crash_reports AS latest ON latest.id = (
         SELECT id FROM crash_reports
         WHERE fingerprint = grouped.fingerprint
         ORDER BY occurred_at DESC
         LIMIT 1
       )
       ORDER BY grouped.reports DESC, grouped.last_seen_at DESC`,
    ).all<TelemetryIssueRow>(),
  ]);
  if (!finance) throw new Error("The admin dashboard query returned no finance row.");
  if (!telemetryOverview) throw new Error("The admin dashboard query returned no telemetry row.");

  const cost = tokenCostEstimate(finance, modelUsage.results);
  const monthlyRecurringRevenueUsd = finance.active_pro * 10; // Historical built-in assistant price.
  return {
    month,
    finance: {
      monthlyRecurringRevenueUsd,
      activePro: finance.active_pro,
      trialing: finance.trialing,
      paymentAttention: finance.payment_attention,
      estimatedTokenCostUsd: cost.usd,
      tokenCostComplete: cost.unpricedModels.length === 0,
      unpricedModels: cost.unpricedModels,
      grossAfterTokenCostUsd: monthlyRecurringRevenueUsd - cost.usd,
      webRequests: finance.web_requests,
      costNote: "Token estimate uses current uncached list prices. Search providers, Cloudflare, Stripe fees, and other infrastructure are excluded.",
    },
    ai: {
      requests: finance.ai_requests,
      inputTokens: finance.input_tokens,
      outputTokens: finance.output_tokens,
      usedUnits: finance.used_units,
      openSuggestions: finance.open_suggestions,
      acceptedSuggestions: finance.accepted_suggestions,
      dismissedSuggestions: finance.dismissed_suggestions,
    },
    operations: {
      activeSessions: finance.active_sessions,
      openInvitations: finance.open_invitations,
    },
    research: researchProviderSummary(researchUsage.results),
    telemetry: {
      reports24h: telemetryOverview.reports_24h,
      reports7d: telemetryOverview.reports_7d,
      affectedWriters7d: telemetryOverview.affected_writers_7d,
      latestReportAt: telemetryOverview.latest_report_at,
      enabledWriters: telemetryOverview.enabled_writers,
      decidedWriters: telemetryOverview.decided_writers,
      totalWriters: telemetryOverview.total_writers,
      activity: fillDailySeries(telemetryStart, telemetryActivity.results, { reports: 0, writers: 0 }),
      topIssues: telemetryIssues.results.map((row) => ({
        fingerprint: row.fingerprint,
        category: row.category,
        errorName: row.error_name,
        route: row.route,
        browser: row.browser,
        build: row.build,
        reports: row.reports,
        writers: row.writers,
        lastSeenAt: row.last_seen_at,
      })),
    },
    recentUsers: recentUsers.results.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      isAdmin: row.is_admin === 1,
      plan: row.stripe_subscription_status === "active" || row.stripe_subscription_status === "trialing" ? "Pro" : "Free",
      subscriptionStatus: row.stripe_subscription_status,
      documents: row.documents,
      aiUnits: row.ai_units,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    monthlyUsage: monthlyUsage.results.map((row) => ({
      month: row.month,
      requests: row.requests,
      webRequests: row.web_requests,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      usedUnits: row.used_units,
    })),
  };
}

function researchProviderSummary(rows: ResearchUsageRow[]) {
  const byProvider = new Map(rows.map((row) => [row.provider, row]));
  const metric = (provider: ResearchUsageRow["provider"]) => {
    const row = byProvider.get(provider);
    const calls = row?.calls ?? 0;
    return {
      calls,
      successes: row?.successes ?? 0,
      failures: row?.failures ?? 0,
      averageLatencyMs: calls === 0 ? null : Math.round((row?.total_latency_ms ?? 0) / calls),
      lastSuccessAt: row?.last_success_at ?? null,
      lastFailureAt: row?.last_failure_at ?? null,
    };
  };
  return {
    wikipedia: metric("wikipedia"),
    brave: metric("brave"),
    openai: metric("openai"),
  };
}

function publicOverview(row: OverviewRow) {
  return {
    users: row.users,
    documents: row.documents,
    openDocuments: row.open_documents,
    threads: row.threads,
    sharedDocuments: row.shared_documents,
    collaborators: row.collaborators,
    activeWriters30d: row.active_writers_30d,
    totalEdits: row.total_edits,
    editsToday: row.edits_today,
    currentCharacters: row.current_characters,
    typedCharacters: row.typed_characters,
    pastedCharacters: row.pasted_characters,
    aiCharacters: row.ai_characters,
    spellcheckedCharacters: row.spellchecked_characters,
    cutCharacters: row.cut_characters,
    externalReviews: row.external_reviews,
    acceptedSuggestions: row.accepted_suggestions,
  };
}

function tokenCostEstimate(finance: FinanceRow, rows: ModelUsageRow[]) {
  let usd = 0;
  let attributedInput = 0;
  let attributedOutput = 0;
  const unpricedModels: string[] = [];
  for (const row of rows) {
    attributedInput += row.input_tokens;
    attributedOutput += row.output_tokens;
    const model = row.model ?? "unknown";
    const rate = MODEL_RATES_USD_PER_MILLION[model as keyof typeof MODEL_RATES_USD_PER_MILLION];
    if (!rate) {
      unpricedModels.push(model);
      continue;
    }
    usd += row.input_tokens * rate.input / 1_000_000;
    usd += row.output_tokens * rate.output / 1_000_000;
  }
  const residualInput = Math.max(0, finance.input_tokens - attributedInput);
  const residualOutput = Math.max(0, finance.output_tokens - attributedOutput);
  const researchRate = MODEL_RATES_USD_PER_MILLION["gpt-5.6-luna"];
  usd += residualInput * researchRate.input / 1_000_000;
  usd += residualOutput * researchRate.output / 1_000_000;
  return { usd: Math.round(usd * 1_000_000) / 1_000_000, unpricedModels };
}

function fillDailySeries<T extends { day: string }>(
  start: Date,
  rows: T[],
  empty: Omit<T, "day">,
): T[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return Array.from({ length: 14 }, (_, index) => {
    const date = new Date(start.getTime() + index * 24 * 60 * 60 * 1000);
    const day = date.toISOString().slice(0, 10);
    const row = byDay.get(day);
    return row ?? { day, ...empty } as T;
  });
}

function startOfUtcDay(date: Date): Date {
  date.setUTCHours(0, 0, 0, 0);
  return date;
}
