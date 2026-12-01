import { ArrowUpRight, Check, Clipboard, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { reviewLaunchers, reviewLaunchUrl, type DirectAssistant } from "../lib/reviewHandoff";
import type { ReviewConnection } from "../types";
import { AssistantLogo } from "./AssistantLogo";

type ReviewClipboardItem = "request" | "url" | "chatgpt-url";

type Props = {
  documentId: string;
  prompt: string;
  handoffPrompt: string | null;
  chatgptPrompt: string | null;
  handoffError?: string;
  onRenewHandoff: () => void;
  mobile: boolean;
  ready: boolean;
  saveError: string | null;
  focusedConnectionId: string | null;
  onRetry: () => void;
  onChoose: (assistant: DirectAssistant) => void;
  onClose: () => void;
};

export function ReviewDialog({ documentId, prompt, handoffPrompt, chatgptPrompt, handoffError, onRenewHandoff, mobile, ready, saveError, focusedConnectionId, onRetry, onChoose, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focusedConnection = useRef<HTMLDivElement>(null);
  const didFocusConnection = useRef(false);
  const [connections, setConnections] = useState<ReviewConnection[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<ReviewClipboardItem | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const endpoint = new URL("/mcp", window.location.origin).href;
  const chatgptEndpoint = new URL("/mcp/review", window.location.origin).href;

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

  useEffect(() => {
    if (!focusedConnection.current || didFocusConnection.current) return;
    focusedConnection.current.focus();
    didFocusConnection.current = true;
  }, [connections]);

  async function copy(what: ReviewClipboardItem) {
    setError(null);
    setAccessNotice(null);
    const text = what === "request" ? handoffPrompt : what === "chatgpt-url" ? chatgptEndpoint : endpoint;
    if (!text) return;
    const writing = writeToClipboard(what, text);
    if (what === "request") onRenewHandoff();
    setError(await writing);
  }

  async function writeToClipboard(what: ReviewClipboardItem, text: string): Promise<string | null> {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      if (what === "request") setManual(null);
      return null;
    } catch {
      if (what === "request") setManual(text);
      return what === "request" ? "Select and copy the review request below." : "Select and copy the server address shown above.";
    }
  }

  async function changeAccess(connection: ReviewConnection) {
    const allow = !connection.allowed;
    setWorking(true);
    setError(null);
    setAccessNotice(null);
    setCopied(null);
    ++requestVersion.current;
    // Start the clipboard write during the click, while the browser still allows it.
    const [access, clipboard] = await Promise.allSettled([
      api.setReviewAccess(documentId, connection.id, allow),
      allow ? writeToClipboard("request", prompt) : Promise.resolve(null),
    ]);
    ++requestVersion.current;
    setWorking(false);

    const copyError = clipboard.status === "fulfilled" ? clipboard.value : "Could not copy the review request.";
    if (access.status === "rejected") {
      const message = access.reason instanceof Error ? access.reason.message : "Could not change assistant access.";
      setError(copyError ? `${message} ${copyError}` : message);
      return;
    }
    setConnections(access.value.connections);
    if (access.value.connections.find(({ id }) => id === connection.id)?.allowed !== allow) {
      setError(copyError ? `Assistant access changed elsewhere. ${copyError}` : "Assistant access changed elsewhere. Try again.");
      return;
    }
    setError(copyError);
    setAccessNotice(allow
      ? `${connection.label} can now review this draft until you disable access.`
      : `Access disabled for ${connection.label}.`);
  }

  return (
    <dialog ref={dialog} className="sharing-modal review-dialog" aria-labelledby="review-heading"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header>
        <h2 id="review-heading">Review with your assistant</h2>
        <button className="icon-button" onClick={onClose} aria-label="Close review options"><X size={18} /></button>
      </header>
      <div className="sharing-modal__body">
        <p className="sharing-note">The review request grants access to this draft. You choose which edits to accept.</p>
        {!ready && <p role="status">{saveError ?? "Saving the draft…"} {saveError && <button className="button" onClick={onRetry}>Retry save</button>}</p>}
        {ready && !handoffPrompt && <p role="status">{handoffError ?? "Preparing the review request…"}
          {handoffError && <button className="button" onClick={onRenewHandoff}>Try again</button>}
        </p>}
        {ready && <div className="review-handoff">
          {reviewLaunchers(mobile).map((assistant) => {
            const isChatgpt = assistant.id === "chatgpt-web";
            const launchPrompt = isChatgpt ? chatgptPrompt : handoffPrompt;
            return <a key={assistant.id} className="button" href={launchPrompt ? reviewLaunchUrl(assistant.id, launchPrompt) : undefined}
              aria-disabled={launchPrompt ? undefined : true}
              target={assistant.web && !mobile ? "_blank" : undefined} rel={assistant.web ? "noreferrer" : undefined}
              onClick={launchPrompt ? () => {
                if (!assistant.web) onChoose(assistant.id);
                window.setTimeout(onRenewHandoff, 0);
              } : undefined}>
              <AssistantLogo brand={assistant.brand} />
              <span>{assistant.name}
                {assistant.id === "grok-bot" && <small className="review-handoff__detail">Primary Bot’s chat</small>}
                {isChatgpt && <small className="review-handoff__detail">Select @Human Penned in chat</small>}
              </span>
              <ArrowUpRight className="review-handoff__arrow" size={15} aria-hidden="true" />
            </a>;
          })}
          <button className="button" disabled={working || !handoffPrompt} onClick={() => void copy("request")}>
            <span className="review-handoff__copy" aria-hidden="true">{copied === "request" ? <Check size={17} /> : <Clipboard size={17} />}</span>
            <span>Copy review request</span>
          </button>
        </div>}
        <details className="review-access">
          <summary>Set up Human Penned in ChatGPT</summary>
          <p className="sharing-note">In <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">ChatGPT Plugins</a>, create and install a custom MCP server called Human Penned with the address below. Choose <strong>No authentication</strong>. In the review chat, select the plugin from the <code>@</code> picker, then send the request.</p>
          <div className="review-server-address"><code>{chatgptEndpoint}</code><button className="button" onClick={() => void copy("chatgpt-url")}>{copied === "chatgpt-url" ? "Copied" : "Copy ChatGPT address"}</button></div>
        </details>
        {(accessNotice || copied === "request") && <p className="sharing-note" role="status">
          {accessNotice}{accessNotice && copied === "request" ? " " : ""}
          {copied === "request" && "Review request copied. Paste it into your assistant chat."}
        </p>}
        {manual && <textarea readOnly value={manual} aria-label="Review request" onFocus={(event) => event.currentTarget.select()} />}
        <section className="review-access" aria-labelledby="review-access-heading">
          <h3 id="review-access-heading">Your assistants on this draft</h3>
          <p className="sharing-note" id="review-access-duration">Once allowed, an assistant can read this draft and leave feedback until you disable access.</p>
          {connections === null && !error && <p className="sharing-note">Loading connected assistants…</p>}
          {connections?.length === 0 && <p className="sharing-note">No assistants connected yet.</p>}
          {focusedConnectionId && connections && !connections.some(({ id }) => id === focusedConnectionId) &&
            <p className="sharing-note">The assistant that left this comment is no longer connected.</p>}
          {connections?.map((connection) => {
            const focused = focusedConnectionId === connection.id;
            const action = connection.allowed ? "Disable access" : "Allow and copy request";
            const status = connection.allowed ? "Access on" : "Access off";
            const clientLabel = connection.clientLabel === connection.label ? null : connection.clientLabel;
            const duplicateLabel = connections.some(({ id, label, clientLabel }) =>
              id !== connection.id && label === connection.label && clientLabel === connection.clientLabel);
            const label = duplicateLabel ? `${connection.label} (${connection.id.slice(0, 8)})` : connection.label;
            const detail = clientLabel ? `${clientLabel} · ${status}` : status;
            return <div className="review-connection" key={connection.id}
              role="group" aria-label={`${label}, ${detail}`}
              ref={focused ? focusedConnection : undefined} tabIndex={focused ? -1 : undefined}>
              <div><span>{label}</span><small>{detail}</small></div>
              {(connection.allowed || !connection.oneClick) && <button className="button" disabled={working || (!connection.allowed && !ready)}
                aria-label={`${action} for ${clientLabel ? `${label} via ${clientLabel}` : label}`} aria-describedby="review-access-duration"
                onClick={() => void changeAccess(connection)}>{action}</button>}
            </div>;
          })}
        </section>
        <details className="review-access">
          <summary>Manual connector setup</summary>
          <p className="sharing-note">For OAuth connectors, use the address below. In Muse Code, add it as a remote MCP server and sign in with <code>muse mcp login</code>.</p>
          <div className="review-server-address"><code>{endpoint}</code><button className="button" onClick={() => void copy("url")}>{copied === "url" ? "Copied" : "Copy server address"}</button></div>
        </details>
        {error && <p className="notice notice--error" role="alert">{error}</p>}
      </div>
    </dialog>
  );
}
