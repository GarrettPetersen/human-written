import {
  AlertTriangle,
  Check,
  FileArchive,
  RefreshCcw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { strFromU8, unzipSync } from "fflate";
import { api, ApiError } from "../api";
import {
  analyzeEvidenceComposition,
  attestationMatches,
  parseEvidencePackage,
  verifyEvidenceLocally,
  type EvidenceComposition,
  type LocalEvidenceChecks,
} from "../lib/evidence";
import type { EvidenceAttestation, EvidencePackage } from "../types";
import { BrandWordmark } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";

const MAXIMUM_PACKAGE_BYTES = 32_000_000;

type Report = {
  filename: string;
  evidence: EvidencePackage;
  composition: EvidenceComposition;
  localChecks: LocalEvidenceChecks;
  attestation: EvidenceAttestation | null;
  onlineStatus: "confirmed" | "mismatch" | "unavailable";
};

export function EvidenceVerifier({ dark, onToggleTheme }: { dark: boolean; onToggleTheme: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Verify writing evidence — Human Penned";
  }, []);

  async function inspect(file: File) {
    setLoading(true);
    setError(null);
    setReport(null);
    try {
      if (!file.name.toLowerCase().endsWith(".zip")) {
        throw new Error("Choose the evidence ZIP exactly as it was downloaded from Human Penned.");
      }
      if (file.size > MAXIMUM_PACKAGE_BYTES) {
        throw new Error("This evidence package exceeds the 32 MB verifier limit.");
      }
      const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
      const manifestBytes = requiredFile(files, "manifest.json");
      const documentBytes = requiredFile(files, "document.json");
      const eventsBytes = requiredFile(files, "events.json");
      const evidence = parseEvidencePackage(
        strFromU8(manifestBytes),
        strFromU8(documentBytes),
        strFromU8(eventsBytes),
      );
      const writing = strFromU8(requiredFile(files, evidence.manifest.writingFile));
      const [localChecks, online] = await Promise.all([
        verifyEvidenceLocally(evidence, writing),
        fetchAttestation(evidence),
      ]);
      setReport({
        filename: file.name,
        evidence,
        composition: analyzeEvidenceComposition(evidence.document),
        localChecks,
        attestation: online.attestation,
        onlineStatus: online.status,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This evidence package could not be checked.");
    } finally {
      setLoading(false);
      setDragging(false);
      if (input.current) input.current.value = "";
    }
  }

  function dropped(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (file) void inspect(file);
  }

  const status = report ? reportStatus(report) : null;
  return (
    <main className="evidence-verifier">
      <header className="evidence-verifier__header">
        <a className="brand-link" href="/" aria-label="Human Penned home"><BrandWordmark /></a>
        <div>
          <a href="/documents">Writing room</a>
          <ThemeToggle dark={dark} onToggle={onToggleTheme} />
        </div>
      </header>

      {!report ? (
        <section className="evidence-intake">
          <p className="utility-label">Public evidence checker</p>
          <h1>Check a writing record</h1>
          <p className="evidence-intake__lede">
            Open a Human Penned evidence package to confirm its exported snapshot and see how its
            final text entered the page.
          </p>
          <button
            className={`evidence-drop ${dragging ? "is-dragging" : ""}`}
            type="button"
            onClick={() => input.current?.click()}
            onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDragging(false)}
            onDrop={dropped}
            disabled={loading}
          >
            <span className="evidence-drop__mark"><FileArchive size={25} strokeWidth={1.4} /></span>
            <strong>{loading ? "Checking the record…" : "Drop an evidence ZIP here"}</strong>
            <span>{loading ? "Hashing and reading locally" : "or choose a file"}</span>
          </button>
          <input
            ref={input}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void inspect(file);
            }}
          />
          {error && <p className="evidence-intake__error" role="alert"><AlertTriangle size={16} />{error}</p>}
          <aside className="evidence-privacy">
            <ShieldCheck size={17} strokeWidth={1.5} />
            <p><strong>The writing stays in this browser.</strong> Human Penned receives only the package’s opaque verification ID; no document text or ZIP is uploaded.</p>
          </aside>
        </section>
      ) : (
        <section className="evidence-report">
          <header className={`evidence-result evidence-result--${status!.tone}`}>
            <span>{status!.tone === "good" ? <Check size={21} /> : <AlertTriangle size={21} />}</span>
            <div>
              <p className="utility-label">{status!.eyebrow}</p>
              <h1>{status!.heading}</h1>
              <p>{status!.detail}</p>
            </div>
            <button type="button" onClick={() => { setReport(null); setError(null); }}>
              <RefreshCcw size={15} /> Check another
            </button>
          </header>

          <div className="evidence-report__identity">
            <div>
              <p className="utility-label">Exported writing</p>
              <h2>{report.evidence.manifest.title}</h2>
              <p>
                Revision {report.evidence.manifest.revision} · exported {formatDate(report.evidence.manifest.generatedAt)}
              </p>
            </div>
            <dl>
              <div><dt>Package</dt><dd>{report.filename}</dd></div>
              <div><dt>Contributors</dt><dd>{contributorNames(report.evidence)}</dd></div>
              <div><dt>Events</dt><dd>{formatCount(report.evidence.manifest.eventCount)}</dd></div>
            </dl>
          </div>

          <CompositionReport composition={report.composition} />
          <IntegrityReport report={report} />
          <PastedPassages composition={report.composition} />

          <footer className="evidence-report__footer">
            <span>Process evidence, not absolute proof of authorship.</span>
            <span>Attestation {shortHash(report.evidence.manifest.attestation.id)}</span>
          </footer>
        </section>
      )}
    </main>
  );
}

function CompositionReport({ composition }: { composition: EvidenceComposition }) {
  const parts = [
    { key: "typed", label: "Typed in Human Penned", value: composition.typedCharacters, color: "var(--evidence-typed)" },
    { key: "quote", label: "Pasted within quotations", value: composition.quotedPasteCharacters, color: "var(--evidence-quote)" },
    { key: "paste", label: "Other pasted text", value: composition.otherPasteCharacters, color: "var(--evidence-paste)" },
    { key: "ai", label: "AI-assisted edits", value: composition.aiCharacters, color: "var(--evidence-ai)" },
    { key: "spell", label: "Spellcheck edits", value: composition.spellcheckedCharacters, color: "var(--evidence-spell)" },
  ];
  const total = Math.max(1, composition.totalCharacters);
  let cursor = 0;
  const stops: string[] = [];
  for (const part of parts) {
    const start = cursor;
    cursor += part.value / total * 100;
    stops.push(`${part.color} ${start}% ${cursor}%`);
  }
  const typedPercent = composition.totalCharacters === 0
    ? 0
    : Math.round(composition.typedCharacters / composition.totalCharacters * 100);
  const style = { "--evidence-chart": `conic-gradient(${stops.join(",")})` } as CSSProperties;
  return (
    <section className="evidence-composition">
      <header>
        <p className="utility-label">Final-text provenance</p>
        <h2>How this version entered the page</h2>
      </header>
      <div className="evidence-composition__body">
        <div className="evidence-donut" style={style} role="img" aria-label={`${typedPercent}% recorded as typed`}>
          <span><strong>{typedPercent}%</strong><small>typed</small></span>
        </div>
        <dl className="evidence-legend">
          {parts.map((part) => (
            <div key={part.key}>
              <dt><i style={{ background: part.color }} />{part.label}</dt>
              <dd><strong>{percent(part.value, composition.totalCharacters)}</strong><span>{formatCount(part.value)} characters</span></dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="evidence-explainer">
        “Typed” means the characters were entered through Human Penned’s editor. Quotation detection recognizes Markdown block quotes and paired straight or curly double quotation marks.
      </p>
    </section>
  );
}

function IntegrityReport({ report }: { report: Report }) {
  const checks = [
    { label: "Human Penned attestation", passed: report.onlineStatus === "confirmed", unavailable: report.onlineStatus === "unavailable" },
    { label: "Package snapshot", passed: report.localChecks.payloadMatches },
    { label: "Document content", passed: report.localChecks.contentMatches && report.localChecks.writingMatches },
    { label: "Event chain", passed: report.localChecks.eventChainMatches },
  ];
  return (
    <section className="evidence-integrity">
      <header>
        <p className="utility-label">Integrity checks</p>
        <h2>Four independent checks</h2>
      </header>
      <div>
        {checks.map((check) => (
          <article className={check.passed ? "is-passed" : check.unavailable ? "is-unavailable" : "is-failed"} key={check.label}>
            <span>{check.passed ? <Check size={16} /> : <AlertTriangle size={16} />}</span>
            <strong>{check.label}</strong>
            <small>{check.passed ? "Passed" : check.unavailable ? "Could not reach server" : "Did not match"}</small>
          </article>
        ))}
      </div>
      <p>The event chain shows whether recorded events were removed, reordered, or changed. The public attestation confirms this exact historical export, even if the live document has since changed.</p>
    </section>
  );
}

function PastedPassages({ composition }: { composition: EvidenceComposition }) {
  if (composition.pastedPassages.length === 0) return null;
  return (
    <section className="evidence-passages">
      <header>
        <p className="utility-label">External paste review</p>
        <h2>Pasted passages in this version</h2>
      </header>
      <div>
        {composition.pastedPassages.map((passage, index) => {
          const quoteShare = passage.quotedCharacters / passage.totalCharacters;
          const label = quoteShare === 1 ? "Inside quotation" : quoteShare > 0 ? "Partly quoted" : "Outside quotation";
          return (
            <article key={`${passage.blockId ?? "document"}-${index}`}>
              <span className={quoteShare > 0 ? "is-quote" : ""}>{label}</span>
              <p>{passage.text || "Whitespace-only pasted passage"}</p>
              <small>{formatCount(passage.totalCharacters)} characters</small>
            </article>
          );
        })}
      </div>
    </section>
  );
}

async function fetchAttestation(evidence: EvidencePackage): Promise<{
  status: Report["onlineStatus"];
  attestation: EvidenceAttestation | null;
}> {
  try {
    const { attestation } = await api.evidenceAttestation(evidence.manifest.attestation.id);
    return {
      status: attestationMatches(evidence, attestation) ? "confirmed" : "mismatch",
      attestation,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { status: "mismatch", attestation: null };
    return { status: "unavailable", attestation: null };
  }
}

function reportStatus(report: Report): { tone: "good" | "warn" | "bad"; eyebrow: string; heading: string; detail: string } {
  const localPassed = Object.values(report.localChecks).every(Boolean);
  if (!localPassed || report.onlineStatus === "mismatch") {
    return {
      tone: "bad",
      eyebrow: "Verification failed",
      heading: "This package does not match",
      detail: "At least one file, recorded event, or server attestation differs from the exported snapshot. Ask the writer for the original ZIP.",
    };
  }
  if (report.onlineStatus === "unavailable") {
    return {
      tone: "warn",
      eyebrow: "Local checks passed",
      heading: "The files are internally intact",
      detail: "Human Penned could not be reached to confirm the historical export. Try again while online for the complete check.",
    };
  }
  return {
    tone: "good",
    eyebrow: "Verified export",
    heading: "This package matches Human Penned’s record",
    detail: "The snapshot, writing file, and event chain match the immutable attestation created when this package was exported.",
  };
}

function requiredFile(files: Record<string, Uint8Array>, name: string): Uint8Array {
  const file = files[name];
  if (!file) throw new Error(`The package is missing ${name}.`);
  return file;
}

function contributorNames(evidence: EvidencePackage): string {
  const names = [...new Set(evidence.manifest.contributors.map((contributor) => contributor.name))];
  return names.join(", ") || "Not recorded";
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatCount(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function percent(value: number, total: number): string {
  return total === 0 ? "0%" : `${Math.round(value / total * 100)}%`;
}

function shortHash(value: string): string {
  return `${value.slice(0, 7)}…${value.slice(-5)}`;
}
