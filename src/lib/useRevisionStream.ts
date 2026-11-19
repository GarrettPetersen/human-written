import { useEffect, useRef } from "react";

export type RevisionNotice = {
  revision: number;
  authorName: string;
};

export function useRevisionStream(
  path: string | null,
  onRevision: (notice: RevisionNotice) => void,
  onCheck: () => void,
  onFeedback?: () => void,
): void {
  const revisionRef = useRef(onRevision);
  const checkRef = useRef(onCheck);
  const feedbackRef = useRef(onFeedback);
  revisionRef.current = onRevision;
  checkRef.current = onCheck;
  feedbackRef.current = onFeedback;

  useEffect(() => {
    if (!path) return;
    const streamPath = path;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pongTimer: number | null = null;
    let stopped = false;
    let attempts = 0;

    function connect() {
      if (stopped) return;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const url = new URL(streamPath, window.location.href);
      url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const next = new WebSocket(url);
      socket = next;
      next.addEventListener("open", () => {
        if (socket !== next) return;
        attempts = 0;
        checkRef.current();
        verifyConnection();
      });
      next.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        if (event.data === "pong") {
          if (pongTimer !== null) window.clearTimeout(pongTimer);
          pongTimer = null;
          return;
        }
        let value: unknown;
        try {
          value = JSON.parse(event.data) as unknown;
        } catch {
          return;
        }
        if (value && typeof value === "object" && (value as { type?: unknown }).type === "feedback") {
          feedbackRef.current?.();
        } else if (
          value &&
          typeof value === "object" &&
          (value as { type?: unknown }).type === "revision" &&
          Number.isInteger((value as { revision?: unknown }).revision) &&
          typeof (value as { authorName?: unknown }).authorName === "string"
        ) {
          revisionRef.current(value as RevisionNotice);
        }
      });
      next.addEventListener("close", () => {
        if (stopped || socket !== next) return;
        socket = null;
        if (pongTimer !== null) window.clearTimeout(pongTimer);
        pongTimer = null;
        attempts += 1;
        reconnectTimer = window.setTimeout(connect, Math.min(1000 * 2 ** attempts, 15_000));
      });
      next.addEventListener("error", () => next.close());
    }

    function verifyConnection() {
      const current = socket;
      if (!current || current.readyState !== WebSocket.OPEN) {
        reconnectNow();
        return;
      }
      if (pongTimer !== null) window.clearTimeout(pongTimer);
      current.send("ping");
      pongTimer = window.setTimeout(() => {
        if (socket !== current) return;
        reconnectNow();
      }, 5_000);
    }

    function reconnectNow() {
      if (stopped) return;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
      const previous = socket;
      socket = null;
      previous?.close(1000, "Page resumed");
      connect();
    }

    function checkWhenVisible() {
      if (document.visibilityState !== "visible") return;
      checkRef.current();
      verifyConnection();
    }

    connect();
    window.addEventListener("focus", checkWhenVisible);
    document.addEventListener("visibilitychange", checkWhenVisible);
    return () => {
      stopped = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (pongTimer !== null) window.clearTimeout(pongTimer);
      socket?.close(1000, "Page closed");
      window.removeEventListener("focus", checkWhenVisible);
      document.removeEventListener("visibilitychange", checkWhenVisible);
    };
  }, [path]);
}
