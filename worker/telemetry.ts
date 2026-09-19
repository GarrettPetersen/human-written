import { sha256 } from "./crypto";
import { HttpError, json, readJson } from "./http";
import type { AppEnv, UserRow } from "./types";

const CATEGORIES = new Set(["render", "runtime", "rejection", "api"] as const);
const VIEWPORTS = new Set(["small", "medium", "large", "unknown"] as const);
const SERVER_REPORTS_PER_HOUR = 10;
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type CrashCategory = "render" | "runtime" | "rejection" | "api";
type Viewport = "small" | "medium" | "large" | "unknown";
type IncomingCrash = {
  category?: unknown;
  errorName?: unknown;
  stack?: unknown;
  route?: unknown;
  viewport?: unknown;
  build?: unknown;
};

export async function updateCrashTelemetryPreference(
  request: Request,
  env: AppEnv,
  user: UserRow,
): Promise<Response> {
  const body = await readJson<{ enabled?: unknown }>(request);
  if (typeof body.enabled !== "boolean") {
    throw new HttpError(400, "Crash telemetry preference must be true or false.");
  }
  await env.DB.prepare(
    "UPDATE users SET crash_telemetry_enabled = ?, updated_at = ? WHERE id = ?",
  ).bind(body.enabled ? 1 : 0, new Date().toISOString(), user.id).run();
  return json({ enabled: body.enabled, decided: true });
}

export async function recordCrashReport(
  request: Request,
  env: AppEnv,
  user: UserRow,
): Promise<Response> {
  if (user.crash_telemetry_enabled !== 1) {
    throw new HttpError(403, "Crash reporting is not enabled for this account.");
  }

  const report = validateCrash(await readJson<IncomingCrash>(request));
  const now = new Date();
  const occurredAt = now.toISOString();
  const fingerprint = await sha256(JSON.stringify([
    report.category,
    report.errorName,
    report.stack,
    report.route,
  ]));
  const rateWindow = `${user.id}:${occurredAt.slice(0, 13)}`;
  const rate = await env.DB.prepare(
    `INSERT INTO crash_report_rate_limits (window_key, user_id, report_count, updated_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(window_key) DO UPDATE SET
       report_count = report_count + 1,
       updated_at = excluded.updated_at
     WHERE report_count < ?
     RETURNING report_count`,
  ).bind(rateWindow, user.id, occurredAt, SERVER_REPORTS_PER_HOUR).first<{ report_count: number }>();
  if (!rate) {
    throw new HttpError(429, "Crash report cooldown is active. Try again later.");
  }

  const dedupeBucket = Math.floor(now.getTime() / DEDUPE_WINDOW_MS);
  const browser = coarseBrowser(request.headers.get("user-agent") ?? "");
  const insertion = await env.DB.prepare(
    `INSERT OR IGNORE INTO crash_reports (
       id, user_id, fingerprint, dedupe_bucket, category, error_name, stack,
       route, viewport, build, browser, occurred_at
     )
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM crash_reports
       WHERE user_id = ? AND fingerprint = ? AND occurred_at >= ?
     )`,
  ).bind(
    crypto.randomUUID(),
    user.id,
    fingerprint,
    dedupeBucket,
    report.category,
    report.errorName,
    report.stack,
    report.route,
    report.viewport,
    report.build,
    browser,
    occurredAt,
    user.id,
    fingerprint,
    new Date(now.getTime() - DEDUPE_WINDOW_MS).toISOString(),
  ).run();

  await env.DB.batch([
    env.DB.prepare("DELETE FROM crash_reports WHERE occurred_at < ?")
      .bind(new Date(now.getTime() - RETENTION_MS).toISOString()),
    env.DB.prepare("DELETE FROM crash_report_rate_limits WHERE updated_at < ?")
      .bind(new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString()),
  ]);

  return json(
    { accepted: insertion.meta.changes === 1, cooldownSeconds: DEDUPE_WINDOW_MS / 1000 },
    { status: insertion.meta.changes === 1 ? 201 : 202 },
  );
}

function validateCrash(body: IncomingCrash): {
  category: CrashCategory;
  errorName: string;
  stack: string;
  route: string;
  viewport: Viewport;
  build: string;
} {
  if (typeof body.category !== "string" || !CATEGORIES.has(body.category as CrashCategory)) {
    throw new HttpError(400, "Crash report category is invalid.");
  }
  if (typeof body.errorName !== "string" || !/^[A-Za-z0-9 ._-]{1,80}$/.test(body.errorName)) {
    throw new HttpError(400, "Crash report error name is invalid.");
  }
  if (typeof body.stack !== "string") {
    throw new HttpError(400, "Crash report stack is invalid.");
  }
  if (typeof body.route !== "string") {
    throw new HttpError(400, "Crash report route is invalid.");
  }
  if (typeof body.viewport !== "string" || !VIEWPORTS.has(body.viewport as Viewport)) {
    throw new HttpError(400, "Crash report viewport is invalid.");
  }
  if (typeof body.build !== "string" || !/^[A-Za-z0-9._/-]{1,100}$/.test(body.build)) {
    throw new HttpError(400, "Crash report build is invalid.");
  }
  return {
    category: body.category as CrashCategory,
    errorName: body.errorName,
    stack: sanitizeTelemetryStack(body.stack),
    route: normalizeTelemetryRoute(body.route),
    viewport: body.viewport as Viewport,
    build: body.build,
  };
}

export function sanitizeTelemetryStack(value: string): string {
  return value
    .split("\n")
    .slice(0, 12)
    .map((line) => {
      const chrome = line.match(/^\s*at\s+([^\s(]+)\s*\(?(?:https?:\/\/[^/)\s]+)?(\/(?:assets|src)\/[A-Za-z0-9_./-]+)(?:\?[^:)\s]*)?:(\d+):(\d+)\)?/);
      if (chrome) return `at ${chrome[1]} (${chrome[2]}:${chrome[3]}:${chrome[4]})`;
      const anonymous = line.match(/^\s*at\s+(?:https?:\/\/[^/)\s]+)?(\/(?:assets|src)\/[A-Za-z0-9_./-]+)(?:\?[^:)\s]*)?:(\d+):(\d+)/);
      if (anonymous) return `at anonymous (${anonymous[1]}:${anonymous[2]}:${anonymous[3]})`;
      const safari = line.match(/^([^@\s]+)@(?:https?:\/\/[^/)\s]+)?(\/(?:assets|src)\/[A-Za-z0-9_./-]+)(?:\?[^:)\s]*)?:(\d+):(\d+)/);
      return safari ? `at ${safari[1]} (${safari[2]}:${safari[3]}:${safari[4]})` : "";
    })
    .filter(Boolean)
    .join("\n")
    .slice(0, 2_000);
}

export function normalizeTelemetryRoute(value: string): string {
  let pathname: string;
  try {
    pathname = new URL(value, "https://humanpenned.invalid").pathname;
  } catch {
    throw new HttpError(400, "Crash report route is invalid.");
  }
  if (/^\/documents\/[^/]+$/.test(pathname)) return "/documents/:document";
  if (/^\/shared\/[^/]+$/.test(pathname)) return "/shared/:document";
  if (pathname === "/" || pathname === "/documents" || pathname === "/dashboard" || pathname === "/verify") {
    return pathname;
  }
  if (/^\/api\/documents\/[^/]+/.test(pathname)) {
    return pathname.replace(/^\/api\/documents\/[^/]+/, "/api/documents/:document").slice(0, 120);
  }
  if (pathname.startsWith("/api/")) return pathname.slice(0, 120);
  return "/other";
}

export function coarseBrowser(userAgent: string): string {
  const browser = /Edg\//.test(userAgent) ? "Edge"
    : /OPR\//.test(userAgent) ? "Opera"
      : /Chrome\//.test(userAgent) ? "Chrome"
        : /Firefox\//.test(userAgent) ? "Firefox"
          : /Safari\//.test(userAgent) ? "Safari"
            : "Other";
  const system = /iPhone|iPad/.test(userAgent) ? "iOS"
    : /Android/.test(userAgent) ? "Android"
      : /Mac OS X/.test(userAgent) ? "macOS"
        : /Windows/.test(userAgent) ? "Windows"
          : /Linux/.test(userAgent) ? "Linux"
            : "Other";
  return `${browser} · ${system}`;
}
