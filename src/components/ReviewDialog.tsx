import { Check, Clipboard, ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { directAssistants, reviewLaunchUrl, type DirectAssistant } from "../lib/reviewHandoff";
import type { ReviewConnection } from "../types";

type Props = {
  documentId: string;
  prompt: string;
  ready: boolean;
  saveError: string | null;
  onRetry: () => void;
  onChoose: (assistant: DirectAssistant) => void;
  onClose: () => void;
};

export function ReviewDialog({ documentId, prompt, ready, saveError, onRetry, onChoose, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [connections, setConnections] = useState<ReviewConnection[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"request" | "url" | null>(null);
  const [manual, setManual] = useState(false);
  const requestVersion = useRef(0);
  const endpoint = new URL("/mcp", window.location.origin).href;

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const response = await api.reviewAccess(documentId);
      if (version === requestVersion.current) setConnections(response.connections);
    } catch (caught) {
      if (version === requestVersion.current) setError(caught instanceof Error ? caught.message : "Could not load assistant access.");
    }
  }, [documentId]);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    function reload() { void refresh(); }
    reload();
    window.addEventListener("focus", reload);
    return () => {
      requestVersion.current++;
      window.removeEventListener("focus", reload);
    };
  }, [refresh]);

  async function copy(what: "request" | "url") {
    setError(null);
    try {
      await navigator.clipboard.writeText(what === "request" ? prompt : endpoint);
      setCopied(what);
    } catch {
      if (what === "request") setManual(true);
      setError(what === "request" ? "Select and copy the request below." : "Select and copy the server address shown above.");
    }
  }

  async function changeAccess(connection: ReviewConnection) {
    setWorking(true);
    setError(null);
    ++requestVersion.current;
    try {
      const result = await api.setReviewAccess(documentId, connection.id, !connection.allowed);
      ++requestVersion.current;
      setConnections(result.connections);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not change assistant access.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <dialog ref={dialog} className="sharing-modal review-dialog" aria-labelledby="review-heading"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header>
        <h2 id="review-heading">Review with your assistant</h2>
        <button className="icon-button" onClick={onClose} aria-label="Close review options"><X size={18} /></button>
      </header>
      <div className="sharing-modal__body">
        <p className="sharing-note">Ask for inline feedback on the saved draft. You choose which edits to accept.</p>
        {!ready && <p role="status">{saveError ?? "Saving the draft…"} {saveError && <button className="button" onClick={onRetry}>Retry save</button>}</p>}
        {ready && <div className="review-handoff">
          {directAssistants.map((assistant) => (
            <a key={assistant.id} className="button" href={reviewLaunchUrl(assistant.id, prompt)}
              onClick={() => onChoose(assistant.id)}>{assistant.name} <ExternalLink size={14} aria-hidden="true" /></a>
          ))}
          <a className="button" href="https://claude.ai/new" target="_blank" rel="noreferrer" onClick={() => void copy("request")}>Copy and open Claude web</a>
          <a className="button" href="https://chatgpt.com/" target="_blank" rel="noreferrer" onClick={() => void copy("request")}>Copy and open ChatGPT web</a>
          <button className="button button--ink" onClick={() => void copy("request")}>
            {copied === "request" ? <Check size={15} /> : <Clipboard size={15} />} Copy review request
          </button>
        </div>}
        {copied === "request" && <p className="sharing-note" role="status">Copied. Paste into your assistant chat or Muse Code.</p>}
        {manual && <textarea readOnly value={prompt} aria-label="Review request" onFocus={(event) => event.currentTarget.select()} />}
        <details className="review-access">
          <summary>Assistant access</summary>
          <p className="sharing-note">Add the server in your assistant’s connector settings, sign in, and approve this draft. For Muse Code, add a remote MCP server and sign in with <code>muse mcp login</code>.</p>
          <div className="review-server-address"><code>{endpoint}</code><button className="button" onClick={() => void copy("url")}>{copied === "url" ? "Copied" : "Copy server address"}</button></div>
          {connections === null && !error && <p className="sharing-note">Loading connected assistants…</p>}
          {connections?.length === 0 && <p className="sharing-note">No assistants connected yet.</p>}
          {connections?.map((connection) => <div className="review-connection" key={connection.id}>
            <span>{connection.label}</span>
            <button className="button" disabled={working} onClick={() => void changeAccess(connection)}>
              {connection.allowed ? "Revoke for this draft" : "Allow for this draft"}
            </button>
          </div>)}
        </details>
        {error && <p className="notice notice--error" role="alert">{error}</p>}
      </div>
    </dialog>
  );
}
