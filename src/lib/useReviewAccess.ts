import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ReviewConnection } from "../types";

export function useReviewAccess(documentId: string, enabled: boolean) {
  const [connections, setConnections] = useState<ReviewConnection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const version = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const request = ++version.current;
    try {
      const result = await api.reviewAccess(documentId);
      if (request !== version.current) return;
      setConnections(result.connections);
      setError(null);
    } catch (caught) {
      if (request !== version.current) return;
      setConnections(null);
      setError(caught instanceof Error ? caught.message : "Could not load assistant access.");
    }
  }, [enabled, documentId]);

  useEffect(() => {
    setConnections(null);
    void refresh();
    function resume() {
      if (document.visibilityState === "visible") void refresh();
    }
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      version.current++;
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refresh]);

  async function change(connection: ReviewConnection, allow: boolean) {
    setWorking(true);
    ++version.current;
    try {
      const result = await api.setReviewAccess(documentId, connection.id, allow);
      ++version.current;
      setConnections(result.connections);
      setError(null);
      if (result.connections.find(c => c.id === connection.id)?.allowed !== allow) {
        throw new Error("Assistant access changed elsewhere. Try again.");
      }
    } catch (caught) {
      void refresh();
      throw caught;
    } finally {
      setWorking(false);
    }
  }

  return { connections, error, working, refresh, change };
}
