import { Archive, ArrowUpRight, BarChart3, Bug, FileText, LogOut, Plus, RotateCcw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { DocumentKind, DocumentRecord, User } from "../types";
import { BrandWordmark } from "./Brand";
import { LibraryReviewAccess } from "./LibraryReviewAccess";
import { ThemeToggle } from "./ThemeToggle";

type Props = {
  user: User;
  dark: boolean;
  onToggleTheme: () => void;
  onOpen: (id: string) => void;
  onDashboard: () => void;
  onCrashTelemetryChange: (enabled: boolean) => void;
  onLogout: () => Promise<void>;
};

export function Library({ user, dark, onToggleTheme, onOpen, onDashboard, onCrashTelemetryChange, onLogout }: Props) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [archived, setArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState<DocumentKind | null>(null);
  const [telemetrySaving, setTelemetrySaving] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.documents(archived);
      setDocuments(result.documents);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load documents.");
    } finally {
      setLoading(false);
    }
  }, [archived]);

  useEffect(() => void load(), [load]);

  async function create(kind: DocumentKind) {
    setCreating(kind);
    setError(null);
    try {
      const document = await api.createDocument(kind);
      onOpen(document.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the document.");
      setCreating(null);
    }
  }

  async function restore(document: DocumentRecord) {
    try {
      await api.archive(document.id, false);
      setDocuments((current) => current.filter((item) => item.id !== document.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not restore the document.");
    }
  }

  async function setCrashTelemetry(enabled: boolean) {
    setTelemetrySaving(true);
    setTelemetryError(null);
    try {
      await api.updateCrashTelemetry(enabled);
      onCrashTelemetryChange(enabled);
    } catch (caught) {
      setTelemetryError(caught instanceof Error ? caught.message : "Could not save the crash-report preference.");
    } finally {
      setTelemetrySaving(false);
    }
  }

  return (
    <main className="library">
      <header className="library__header">
        <a className="brand-link" href="/documents" aria-label="Human Penned documents">
          <BrandWordmark />
        </a>
        <div className="library__account">
          <span>{user.name}</span>
          <a className="library-dashboard" href="/verify"><ShieldCheck size={15} /><span>Verify</span></a>
          <button className="library-dashboard" onClick={onDashboard}><BarChart3 size={15} /><span>Dashboard</span></button>
          <ThemeToggle dark={dark} onToggle={onToggleTheme} />
          <button className="icon-button" onClick={() => void onLogout()} aria-label="Sign out">
            <LogOut size={17} strokeWidth={1.7} />
          </button>
        </div>
      </header>

      <section className="library__intro">
        <p>Your writing room</p>
        <h1>What are you working on?</h1>
        <div className="library__create">
          <button className="button button--ink" disabled={creating !== null} onClick={() => void create("document")}>
            <Plus size={17} /> {creating === "document" ? "Opening…" : "New page"}
          </button>
          <button className="button button--plain" disabled={creating !== null} onClick={() => void create("thread")}>
            <Plus size={17} /> {creating === "thread" ? "Opening…" : "New 𝕏 thread"}
          </button>
        </div>
      </section>

      <nav className="library__tabs" aria-label="Document views">
        <button className={!archived ? "is-active" : ""} onClick={() => setArchived(false)}>Open</button>
        <button className={archived ? "is-active" : ""} onClick={() => setArchived(true)}>Archive</button>
      </nav>

      {error && <p className="notice notice--error">{error}</p>}
      <section className="document-list" aria-live="polite">
        {loading ? (
          <div className="library__empty">Gathering your pages…</div>
        ) : documents.length === 0 ? (
          <div className="library__empty">
            {archived ? "The archive is empty." : "The page is blank. That’s allowed."}
          </div>
        ) : (
          documents.map((document) => (
            <article className="document-row" key={document.id}>
              <button className="document-row__open" onClick={() => onOpen(document.id)}>
                <span className="document-row__icon">
                  {document.kind === "thread" ? <span aria-hidden="true">𝕏</span> : <FileText size={18} strokeWidth={1.5} />}
                </span>
                <span className="document-row__body">
                  <strong>{document.title}</strong>
                  <span>{snippet(document)}</span>
                  {document.accessRole !== "owner" && <small>Shared by {document.owner.name} · {document.accessRole === "editor" ? "Can edit" : "View only"}</small>}
                </span>
                <span className="document-row__meta">
                  {formatDate(document.updatedAt)}
                  <ArrowUpRight size={16} strokeWidth={1.5} />
                </span>
              </button>
              {archived && document.accessRole === "owner" && (
                <button className="document-row__restore" onClick={() => void restore(document)}>
                  <RotateCcw size={15} /> Restore
                </button>
              )}
            </article>
          ))
        )}
      </section>

      {!archived && documents.length > 0 && (
        <p className="library__hint"><Archive size={14} /> Archive pages from their floating ink menu.</p>
      )}

      <LibraryReviewAccess />

      <section className={`telemetry-choice ${user.crashTelemetryDecided ? "telemetry-choice--compact" : ""}`} aria-labelledby="telemetry-title">
        <Bug size={17} strokeWidth={1.5} aria-hidden="true" />
        <div>
          <p className="utility-label">Private diagnostics</p>
          <h2 id="telemetry-title">{user.crashTelemetryDecided ? "Crash reports" : "Help us catch crashes?"}</h2>
          <p>
            Reports include code locations and coarse browser details. They never include your writing, prompts, selections, or keystrokes, and are deleted after 30 days.
          </p>
          {!user.crashTelemetryDecided && <small>Reports are attached to your account only for consent and rate limiting; administrators see aggregate diagnostics.</small>}
          {telemetryError && <span className="telemetry-choice__error" role="alert">{telemetryError}</span>}
        </div>
        {user.crashTelemetryDecided ? (
          <button
            className={`telemetry-switch ${user.crashTelemetryEnabled ? "is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={user.crashTelemetryEnabled}
            disabled={telemetrySaving}
            onClick={() => void setCrashTelemetry(!user.crashTelemetryEnabled)}
          >
            <i aria-hidden="true" />
            <span>{user.crashTelemetryEnabled ? "On" : "Off"}</span>
          </button>
        ) : (
          <div className="telemetry-choice__actions">
            <button className="button button--ink" disabled={telemetrySaving} onClick={() => void setCrashTelemetry(true)}>Share crash reports</button>
            <button className="button button--plain" disabled={telemetrySaving} onClick={() => void setCrashTelemetry(false)}>Not now</button>
          </div>
        )}
      </section>
    </main>
  );
}

function snippet(document: DocumentRecord): string {
  if (document.kind === "thread") {
    try {
      const blocks = JSON.parse(document.content) as Array<{ text?: unknown }>;
      if (!Array.isArray(blocks)) throw new Error("Invalid thread");
      return blocks.map((block) => (typeof block.text === "string" ? block.text : "")).join(" ").trim().slice(0, 130) || "Empty thread";
    } catch {
      return "Thread data needs repair";
    }
  }
  return document.content.replace(/[#*_>`\[\]-]/g, "").replace(/\s+/g, " ").trim().slice(0, 130) || "Empty page";
}

function formatDate(value: string): string {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  }
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}
