import { Suspense, useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "../api";
import { lazyWithRecovery } from "../lib/lazyWithRecovery";
import { isProcessView } from "../lib/shareLinks";
import { parseThread } from "../lib/thread";
import { useRevisionStream } from "../lib/useRevisionStream";
import type { PublicDocument } from "../types";
import { BrandWordmark } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";

const SharedProvenance = lazyWithRecovery("shared-provenance", () =>
  import("./SharedProvenance").then((module) => ({ default: module.SharedProvenance })),
);

export function SharedPage({
  token,
  dark,
  onToggleTheme,
}: {
  token: string;
  dark: boolean;
  onToggleTheme: () => void;
}) {
  const [document, setDocument] = useState<PublicDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const processView = isProcessView(window.location.search);

  const refresh = useCallback(async () => {
    try {
      const result = await api.publicDocument(token, processView);
      setDocument((current) => !current || result.document.revision >= current.revision ? result.document : current);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This shared page could not be opened.");
    }
  }, [processView, token]);

  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    window.document.title = document?.title.trim() || "Human Penned";
    return () => {
      window.document.title = "Human Penned";
    };
  }, [document?.title]);
  useRevisionStream(
    `/api/shared/${encodeURIComponent(token)}/live`,
    ({ revision }) => {
      if (!document || revision > document.revision) void refresh();
    },
    () => void refresh(),
  );

  if (error) return <main className="load-state"><BrandWordmark /><p className="notice notice--error">{error}</p></main>;
  if (!document) return <main className="load-state">Opening the shared page…</main>;

  return (
    <main className="shared-page">
      <article className={processView ? "shared-page__article shared-page__article--process" : "shared-page__article"}>
        <p className="utility-label">{processView ? "Process view · " : ""}Shared by {document.owner.name}</p>
        <h1>{document.title.trim() || "Untitled"}</h1>
        {processView ? (
          <Suspense fallback={<div className="shared-process-loading">Opening the process view…</div>}>
            <SharedProvenance document={document} />
          </Suspense>
        ) : document.kind === "document" ? (
          <div className="markdown-preview shared-page__content"><ReactMarkdown remarkPlugins={[remarkGfm]}>{document.content}</ReactMarkdown></div>
        ) : (
          <div className="shared-thread">{parseThread(document.content).map((block, index) => <section key={block.id}><span>{index + 1}</span><p>{block.text}</p></section>)}</div>
        )}
      </article>
      <footer className="shared-page__footer">
        <span>{processView ? "Process view" : "Reading view"} · Updated {new Date(document.updatedAt).toLocaleString()}</span>
        <div className="shared-page__tools">
          <ThemeToggle dark={dark} onToggle={onToggleTheme} />
          <a className="brand-link shared-page__signature" href="/api/auth/google/start" aria-label="Write with Human Penned">
            <span>Written with</span><BrandWordmark />
          </a>
        </div>
      </footer>
    </main>
  );
}
