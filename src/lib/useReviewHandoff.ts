import { useEffect, useState } from "react";
import { api } from "../api";

type Preparation = { documentId: string; generation: number } & (
  | { code: string; expiresAt: number; error?: never }
  | { code?: never; expiresAt?: never; error: string }
);

export function useReviewHandoff(documentId: string, enabled: boolean) {
  const [generation, setGeneration] = useState(0);
  const [preparation, setPreparation] = useState<Preparation | null>(null);
  const renew = () => setGeneration((current) => current + 1);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const startedAt = Date.now();
    let refreshTimer: number | undefined;
    void api.issueReviewHandoff(documentId, controller.signal).then(({ code, validForMs }) => {
      if (controller.signal.aborted) return;
      const expiresAt = startedAt + validForMs;
      const refreshAfter = expiresAt - Date.now() - 60_000;
      if (refreshAfter <= 0) {
        setPreparation({ documentId, generation, error: "The review request expired while preparing it." });
        return;
      }
      setPreparation({ documentId, generation, code, expiresAt });
      refreshTimer = window.setTimeout(renew, refreshAfter);
    }, (error: unknown) => {
      if (controller.signal.aborted) return;
      setPreparation({ documentId, generation, error: error instanceof Error ? error.message : "Could not prepare the review request." });
    });
    return () => {
      controller.abort();
      window.clearTimeout(refreshTimer);
    };
  }, [documentId, enabled, generation]);

  const current = enabled && preparation?.documentId === documentId && preparation.generation === generation ? preparation : null;
  const code = current?.expiresAt && Date.now() < current.expiresAt ? current.code : undefined;
  return { code, error: current?.error, renew };
}
