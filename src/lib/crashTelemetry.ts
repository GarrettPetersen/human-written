export type CrashCategory = "render" | "runtime" | "rejection" | "api";

const CONSENT_KEY = "humanpenned-crash-telemetry-v1";
const RATE_KEY = "humanpenned-crash-rate-v1";
const GLOBAL_COOLDOWN_MS = 60 * 1000;
const FINGERPRINT_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_REPORTS_PER_HOUR = 5;

type RateState = {
  sentAt: number[];
  fingerprints: Record<string, number>;
};

let enabled = readConsent();
let installed = false;
let memoryRateState: RateState = { sentAt: [], fingerprints: {} };

export function setCrashTelemetryConsent(next: boolean): void {
  enabled = next;
  writeStorage(CONSENT_KEY, next ? "enabled" : "disabled");
}

export function installGlobalCrashTelemetry(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    if (!event.error) return;
    reportCrash("runtime", event.error);
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportCrash("rejection", event.reason);
  });
}

export function reportRenderCrash(error: Error): void {
  reportCrash("render", error);
}

export function reportApiFailure(path: string, status: number): void {
  if (!enabled) return;
  queueReport({
    category: "api",
    errorName: `API ${status}`,
    stack: "",
    route: normalizeClientRoute(path),
  });
}

function reportCrash(category: Exclude<CrashCategory, "api">, value: unknown): void {
  if (!enabled) return;
  const error = errorIdentity(value);
  queueReport({
    category,
    errorName: error.name,
    stack: sanitizeClientStack(error.stack),
    route: normalizeClientRoute(typeof window === "undefined" ? "/other" : window.location.pathname),
  });
}

function queueReport(report: {
  category: CrashCategory;
  errorName: string;
  stack: string;
  route: string;
}): void {
  if (typeof window === "undefined") return;
  const now = Date.now();
  const fingerprint = stableFingerprint(`${report.category}|${report.errorName}|${report.stack}|${report.route}`);
  if (!claimLocalRateSlot(fingerprint, now)) return;

  const payload = JSON.stringify({
    ...report,
    viewport: viewportBucket(window.innerWidth),
    build: currentBuild(),
  });
  void fetch("/api/telemetry/crashes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
    credentials: "same-origin",
    keepalive: true,
  }).then((response) => {
    if (!response.ok && response.status !== 401 && response.status !== 403 && response.status !== 429) {
      console.warn("Crash telemetry was rejected", response.status);
    }
  }).catch((error: unknown) => {
    console.warn("Crash telemetry could not be sent", error);
  });
}

export function sanitizeClientStack(value: string): string {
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

export function normalizeClientRoute(value: string): string {
  let pathname: string;
  try {
    pathname = new URL(value, "https://humanpenned.invalid").pathname;
  } catch {
    return "/other";
  }
  if (/^\/documents\/[^/]+$/.test(pathname)) return "/documents/:document";
  if (/^\/shared\/[^/]+$/.test(pathname)) return "/shared/:document";
  if (/^\/api\/documents\/[^/]+/.test(pathname)) {
    return pathname.replace(/^\/api\/documents\/[^/]+/, "/api/documents/:document").slice(0, 120);
  }
  if (pathname.startsWith("/api/")) return pathname.slice(0, 120);
  if (["/", "/documents", "/dashboard", "/verify"].includes(pathname)) return pathname;
  return "/other";
}

export function viewportBucket(width: number): "small" | "medium" | "large" | "unknown" {
  if (!Number.isFinite(width) || width <= 0) return "unknown";
  if (width < 700) return "small";
  if (width < 1200) return "medium";
  return "large";
}

export function localRateAllows(state: RateState, fingerprint: string, now: number): RateState | null {
  const sentAt = state.sentAt.filter((time) => now - time < 60 * 60 * 1000);
  if (sentAt.length >= MAX_REPORTS_PER_HOUR) return null;
  if (sentAt.some((time) => now - time < GLOBAL_COOLDOWN_MS)) return null;
  if (state.fingerprints[fingerprint] && now - state.fingerprints[fingerprint] < FINGERPRINT_COOLDOWN_MS) {
    return null;
  }
  const fingerprints = Object.fromEntries(
    Object.entries(state.fingerprints).filter(([, time]) => now - time < 60 * 60 * 1000),
  );
  fingerprints[fingerprint] = now;
  return { sentAt: [...sentAt, now], fingerprints };
}

function claimLocalRateSlot(fingerprint: string, now: number): boolean {
  const state = readRateState();
  const next = localRateAllows(state, fingerprint, now);
  if (!next) return false;
  memoryRateState = next;
  writeStorage(RATE_KEY, JSON.stringify(next));
  return true;
}

function readRateState(): RateState {
  try {
    if (typeof localStorage === "undefined") return memoryRateState;
    const raw = localStorage.getItem(RATE_KEY);
    if (!raw) return memoryRateState;
    const value = JSON.parse(raw) as Partial<RateState>;
    if (
      !Array.isArray(value.sentAt) ||
      !value.sentAt.every(Number.isFinite) ||
      !value.fingerprints ||
      typeof value.fingerprints !== "object" ||
      !Object.values(value.fingerprints).every(Number.isFinite)
    ) {
      throw new Error("Crash telemetry rate state has an invalid shape.");
    }
    memoryRateState = { sentAt: value.sentAt, fingerprints: value.fingerprints as Record<string, number> };
    return memoryRateState;
  } catch (error) {
    console.warn("Crash telemetry rate state was reset", error);
    try {
      localStorage.removeItem(RATE_KEY);
    } catch (removalError) {
      console.warn("Crash telemetry rate state could not be cleared", removalError);
    }
    memoryRateState = { sentAt: [], fingerprints: {} };
    return memoryRateState;
  }
}

function readConsent(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(CONSENT_KEY) === "enabled";
  } catch (error) {
    console.warn("Crash telemetry preference could not be read on this device", error);
    return false;
  }
}

function writeStorage(key: string, value: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn("Crash telemetry preference could not be stored on this device", error);
  }
}

function errorIdentity(value: unknown): { name: string; stack: string } {
  if (value instanceof Error) {
    return { name: safeErrorName(value.name), stack: value.stack ?? "" };
  }
  if (value && typeof value === "object") {
    const constructorName = (value as { constructor?: { name?: unknown } }).constructor?.name;
    return { name: safeErrorName(typeof constructorName === "string" ? constructorName : "UnknownError"), stack: "" };
  }
  return { name: "UnknownError", stack: "" };
}

function safeErrorName(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9 ._-]/g, "").slice(0, 80);
  return cleaned || "Error";
}

function currentBuild(): string {
  const source = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
  if (!source) return "unknown";
  const file = new URL(source).pathname.split("/").pop() ?? "unknown";
  return file.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 100) || "unknown";
}

function stableFingerprint(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
