import { ArrowLeft, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { DashboardData } from "../types";
import { BrandWordmark } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";

type Props = {
  dark: boolean;
  onToggleTheme: () => void;
  onBack: () => void;
};

export function Dashboard({ dark, onToggleTheme, onBack }: Props) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.dashboard());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The dashboard could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    window.document.title = "Dashboard — Human Penned";
    return () => { window.document.title = "Human Penned"; };
  }, []);

  if (!data && loading) return <main className="load-state">Counting the pages…</main>;
  if (!data) return <main className="load-state"><p className="notice notice--error">{error}</p><button className="button" onClick={() => void load()}>Try again</button></main>;

  return (
    <main className="dashboard">
      <header className="dashboard__header">
        <a className="brand-link" href="/documents" onClick={(event) => { event.preventDefault(); onBack(); }} aria-label="Human Penned documents">
          <BrandWordmark />
        </a>
        <div>
          <button className="dashboard__back" onClick={onBack}><ArrowLeft size={15} /> Documents</button>
          <ThemeToggle dark={dark} onToggle={onToggleTheme} />
          <button className="icon-button" onClick={() => void load()} disabled={loading} aria-label="Refresh dashboard"><RefreshCw className={loading ? "spin" : ""} size={16} /></button>
        </div>
      </header>

      <section className="dashboard__intro">
        <p className="utility-label">Platform ledger</p>
        <h1>Writing, in aggregate.</h1>
        <p>A quiet count of the people, pages, and editing decisions passing through Human Penned.</p>
      </section>

      <section className="dashboard-ledger" aria-label="Platform totals">
        <Metric value={data.overview.users} label="Writers" />
        <Metric value={data.overview.documents} label="Documents" />
        <Metric value={data.overview.totalEdits} label="Recorded edits" />
        <Metric value={data.overview.currentCharacters} label="Characters on the page" />
      </section>

      <section className="dashboard-section dashboard-composition">
        <header><p className="utility-label">How text arrived</p><span>All recorded character entries</span></header>
        <ProvenanceBar data={data} />
        <div className="dashboard-composition__details">
          <span><i className="is-typed" /> {formatNumber(data.overview.typedCharacters)} typed</span>
          <span><i className="is-pasted" /> {formatNumber(data.overview.pastedCharacters)} pasted</span>
          <span><i className="is-ai" /> {formatNumber(data.overview.aiCharacters)} AI-assisted</span>
          <span><i className="is-spellcheck" /> {formatNumber(data.overview.spellcheckedCharacters)} spellchecked</span>
          <span>{formatNumber(data.overview.cutCharacters)} characters cut</span>
        </div>
      </section>

      <section className="dashboard-section dashboard-activity">
        <header><p className="utility-label">Fourteen days</p><span>{formatNumber(data.overview.editsToday)} edits today</span></header>
        <ActivityPlot
          label="Recorded edits"
          points={data.activity.map((day) => ({ day: day.day, value: day.edits, writers: day.writers }))}
        />
      </section>

      <section className="dashboard-facts" aria-label="More platform totals">
        <Fact value={data.overview.activeWriters30d} label="Active writers in 30 days" />
        <Fact value={data.overview.openDocuments} label="Open documents" />
        <Fact value={data.overview.threads} label="𝕏 threads" />
        <Fact value={data.overview.sharedDocuments} label="Public links enabled" />
        <Fact value={data.overview.collaborators} label="Collaborators" />
        <Fact value={data.overview.externalReviews} label="External reviews" />
        <Fact value={data.overview.acceptedSuggestions} label="AI suggestions accepted" />
      </section>

      {data.admin && <AdminLedger admin={data.admin} />}

      <footer className="dashboard__footer">Updated {new Date(data.generatedAt).toLocaleString()}</footer>
    </main>
  );
}

function Metric({ value, label, currency = false }: { value: number; label: string; currency?: boolean }) {
  return <div><strong>{currency ? formatCurrency(value) : formatNumber(value)}</strong><span>{label}</span></div>;
}

function Fact({ value, label }: { value: number; label: string }) {
  return <div><strong>{formatNumber(value)}</strong><span>{label}</span></div>;
}

function ProvenanceBar({ data }: { data: DashboardData }) {
  const total = data.overview.typedCharacters + data.overview.pastedCharacters +
    data.overview.aiCharacters + data.overview.spellcheckedCharacters;
  const pieces = total === 0
    ? { typed: 100, pasted: 0, ai: 0, spellcheck: 0 }
    : {
        typed: data.overview.typedCharacters / total * 100,
        pasted: data.overview.pastedCharacters / total * 100,
        ai: data.overview.aiCharacters / total * 100,
        spellcheck: data.overview.spellcheckedCharacters / total * 100,
      };
  return (
    <div className="dashboard-composition__bar" aria-label={`${Math.round(pieces.typed)}% typed, ${Math.round(pieces.pasted)}% pasted, ${Math.round(pieces.ai)}% AI-assisted, ${Math.round(pieces.spellcheck)}% spellchecked`}>
      <i className="is-typed" style={{ width: `${pieces.typed}%` }} />
      <i className="is-pasted" style={{ width: `${pieces.pasted}%` }} />
      <i className="is-ai" style={{ width: `${pieces.ai}%` }} />
      <i className="is-spellcheck" style={{ width: `${pieces.spellcheck}%` }} />
    </div>
  );
}

function ActivityPlot({ points, label }: {
  points: Array<{ day: string; value: number; writers: number }>;
  label: string;
}) {
  const maximum = Math.max(1, ...points.map((day) => day.value));
  return (
    <div className="dashboard-activity__plot" aria-label={`${label} for the last fourteen days`}>
      {points.map((day, index) => (
        <div key={day.day} title={`${new Date(`${day.day}T12:00:00Z`).toLocaleDateString()}: ${day.value} ${label.toLowerCase()} affecting ${day.writers} writers`}>
          <i style={{ height: day.value === 0 ? "1px" : `${Math.max(5, day.value / maximum * 100)}%` }} />
          {(index === 0 || index === points.length - 1) && <span>{new Date(`${day.day}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>}
        </div>
      ))}
    </div>
  );
}

function AdminLedger({ admin }: { admin: NonNullable<DashboardData["admin"]> }) {
  const totalSuggestions = admin.ai.openSuggestions + admin.ai.acceptedSuggestions + admin.ai.dismissedSuggestions;
  return (
    <section className="dashboard-admin">
      <header className="dashboard-admin__heading">
        <div><p className="utility-label">Admin ledger · {formatMonth(admin.month)}</p><h2>Business beneath the page.</h2></div>
        <span>Visible only to administrators</span>
      </header>

      <div className="dashboard-admin__finance">
        <Metric value={admin.finance.monthlyRecurringRevenueUsd} label="MRR" currency />
        <Metric value={admin.finance.activePro} label="Active Pro accounts" />
        <Metric value={admin.finance.estimatedTokenCostUsd} label="Estimated AI token cost" currency />
        <Metric value={admin.finance.grossAfterTokenCostUsd} label="Revenue less token cost" currency />
      </div>
      <p className="dashboard-admin__cost-note">
        {admin.finance.costNote} <a href="https://developers.openai.com/api/docs/models/compare" target="_blank" rel="noreferrer">Pricing basis</a>
        {!admin.finance.tokenCostComplete && <> Unpriced model data: {admin.finance.unpricedModels.join(", ")}.</>}
      </p>

      <div className="dashboard-admin__split">
        <section>
          <p className="utility-label">AI this month</p>
          <dl>
            <Row label="Requests" value={admin.ai.requests} />
            <Row label="Input tokens" value={admin.ai.inputTokens} />
            <Row label="Output tokens" value={admin.ai.outputTokens} />
            <Row label="Allowance units" value={admin.ai.usedUnits} />
            <Row label="Web searches" value={admin.finance.webRequests} />
          </dl>
        </section>
        <section>
          <p className="utility-label">Operations</p>
          <dl>
            <Row label="Active sessions" value={admin.operations.activeSessions} />
            <Row label="Open invitations" value={admin.operations.openInvitations} />
            <Row label="Trials" value={admin.finance.trialing} />
            <Row label="Payment attention" value={admin.finance.paymentAttention} />
            <Row label="Suggestions decided" value={totalSuggestions - admin.ai.openSuggestions} />
          </dl>
        </section>
      </div>

      <ResearchProviders month={admin.month} research={admin.research} />

      <CrashTelemetry telemetry={admin.telemetry} />

      <section className="dashboard-admin__users">
        <header><p className="utility-label">Recent accounts</p><span>Newest 20</span></header>
        <div className="dashboard-table-wrap">
          <table>
            <thead><tr><th>Writer</th><th>Previous plan</th><th>Documents</th><th>Built-in AI units</th><th>Joined</th></tr></thead>
            <tbody>
              {admin.recentUsers.map((user) => (
                <tr key={user.id}>
                  <td><strong>{user.name}{user.isAdmin ? " · Admin" : ""}</strong><span>{user.email}</span></td>
                  <td>{user.plan}</td>
                  <td>{formatNumber(user.documents)}</td>
                  <td>{formatNumber(user.aiUnits)}</td>
                  <td>{new Date(user.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}

function ResearchProviders({ month, research }: {
  month: string;
  research: NonNullable<DashboardData["admin"]>["research"];
}) {
  const providers = [
    { id: "wikipedia" as const, name: "Wikipedia", note: "Automatic · free tertiary lookup" },
    { id: "brave" as const, name: "Brave", note: "Automatic · lower-cost web index" },
    { id: "openai" as const, name: "OpenAI web", note: "Optional · last-resort fallback" },
  ];
  return (
    <section className="dashboard-research">
      <header>
        <div><p className="utility-label">Research providers · {formatMonth(month)}</p><h3>Did the tools answer?</h3></div>
        <span>Live provider calls only</span>
      </header>
      <div className="dashboard-research__providers">
        {providers.map((provider) => {
          const metric = research[provider.id];
          return (
            <article key={provider.id}>
              <div><strong>{provider.name}</strong><span>{provider.note}</span></div>
              <dl>
                <Row label="Calls" value={metric.calls} />
                <Row label="Succeeded" value={metric.successes} />
                <Row label="Failed" value={metric.failures} />
                <Row label="Average latency" value={metric.averageLatencyMs === null ? "—" : `${metric.averageLatencyMs} ms`} />
              </dl>
              <small>{metric.lastSuccessAt ? `Last success ${formatRelativeTime(metric.lastSuccessAt)}` : "No successful call recorded"}</small>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function CrashTelemetry({ telemetry }: { telemetry: NonNullable<DashboardData["admin"]>["telemetry"] }) {
  const optInRate = telemetry.totalWriters === 0 ? 0 : telemetry.enabledWriters / telemetry.totalWriters * 100;
  return (
    <section className="dashboard-telemetry">
      <header>
        <div>
          <p className="utility-label">Crash telemetry · 30-day retention</p>
          <h3>Where the app loses its place.</h3>
        </div>
        <span>{telemetry.latestReportAt ? `Last report ${formatRelativeTime(telemetry.latestReportAt)}` : "No crashes reported"}</span>
      </header>

      <div className="dashboard-telemetry__summary">
        <Fact value={telemetry.reports24h} label="Reports in 24 hours" />
        <Fact value={telemetry.reports7d} label="Reports in 7 days" />
        <Fact value={telemetry.affectedWriters7d} label="Affected writers in 7 days" />
        <div><strong>{Math.round(optInRate)}%</strong><span>Writers opted in · {telemetry.decidedWriters} decided</span></div>
      </div>

      <div className="dashboard-telemetry__plot">
        <ActivityPlot
          label="Crash reports"
          points={telemetry.activity.map((day) => ({ day: day.day, value: day.reports, writers: day.writers }))}
        />
      </div>

      <header className="dashboard-telemetry__issues-heading">
        <p className="utility-label">Recurring issues</p>
        <span>Grouped by code location and route</span>
      </header>
      {telemetry.topIssues.length === 0 ? (
        <p className="dashboard-telemetry__empty">Nothing has been reported in the last 30 days.</p>
      ) : (
        <div className="dashboard-table-wrap">
          <table>
            <thead><tr><th>Issue</th><th>Route</th><th>Reports</th><th>Writers</th><th>Last seen</th></tr></thead>
            <tbody>
              {telemetry.topIssues.map((issue) => (
                <tr key={issue.fingerprint}>
                  <td>
                    <strong>{telemetryIssueName(issue.category, issue.errorName)}</strong>
                    <span>{issue.browser} · {issue.build} · {issue.fingerprint.slice(0, 8)}</span>
                  </td>
                  <td><code>{issue.route}</code></td>
                  <td>{formatNumber(issue.reports)}</td>
                  <td>{formatNumber(issue.writers)}</td>
                  <td>{formatRelativeTime(issue.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="dashboard-telemetry__note">Only opted-in reports appear here. Payloads exclude writing, prompts, selections, keystrokes, full URLs, and IP addresses.</p>
    </section>
  );
}

function Row({ label, value }: { label: string; value: number | string }) {
  return <div><dt>{label}</dt><dd>{typeof value === "number" ? formatNumber(value) : value}</dd></div>;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat().format(value);
}

function formatCurrency(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const digits = Math.abs(value) < 0.01 && value !== 0 ? 4 : 2;
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

function formatMonth(value: string): string {
  return new Date(`${value}-01T12:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function telemetryIssueName(category: "render" | "runtime" | "rejection" | "api", errorName: string): string {
  if (category === "render") return `Render crash · ${errorName}`;
  if (category === "rejection") return `Unhandled promise · ${errorName}`;
  if (category === "api") return errorName;
  return `Runtime crash · ${errorName}`;
}

function formatRelativeTime(value: string): string {
  const elapsed = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(elapsed)) return "unknown";
  const minutes = Math.max(0, Math.round(elapsed / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
