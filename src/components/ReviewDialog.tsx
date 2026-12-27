import { ArrowUpRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { matchingConnections, reviewLaunchers, reviewLaunchUrl, reviewUsesCode, type AssistantId, type ReviewLauncher } from "../lib/reviewHandoff";
import type { useReviewAccess } from "../lib/useReviewAccess";
import type { ReviewConnection } from "../types";
import { AssistantLogo } from "./AssistantLogo";

const chatgptPluginUrl = "https://chatgpt.com/plugins/plugin_asdk_app_6b1089d63a0081918aa846f7e829df56";
type Props = {
  access: ReturnType<typeof useReviewAccess>;
  prompt: string;
  handoffPrompt: string | null;
  handoffError?: string;
  onRenewHandoff: () => void;
  onAdvanced: (open: boolean) => void;
  mobile: boolean;
  ready: boolean;
  saveError: string | null;
  focusedConnectionId: string | null;
  onRetry: () => void;
  onChoose: (assistant: AssistantId) => void;
  onDocuments: () => void;
  onClose: () => void;
};

export function ReviewDialog({ access, prompt, handoffPrompt, handoffError, onRenewHandoff,
  onAdvanced, mobile, ready, saveError, focusedConnectionId, onRetry, onChoose, onDocuments, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focusedConnection = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<ReviewLauncher | null>(null);
  const endpoint = new URL("/mcp", window.location.origin).href;
  const claudeSetup = new URL("https://claude.ai/customize/connectors");
  claudeSetup.search = new URLSearchParams({ modal: "add-custom-connector", connectorName: "Human Penned", connectorUrl: endpoint }).toString();
  const { connections, working } = access;
  const launchers = reviewLaunchers(mobile);
  const waiting = connecting && !matchingConnections(connecting, connections ?? []).length;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (focusedConnectionId) focusedConnection.current?.focus();
  }, [focusedConnectionId, connections]);

  async function copy(text: string, message: string) {
    setError(null);
    setNotice(null);
    try {
      await navigator.clipboard.writeText(text);
      setManual(null);
      setNotice(message);
    } catch {
      setManual(text);
      setError("Select and copy the text below.");
    }
  }

  async function change(connection: ReviewConnection, launcher?: ReviewLauncher) {
    setNotice(null);
    setError(null);
    // Reserve the new tab within the click, but send the request only after permission succeeds.
    const tab = launcher?.web && !mobile ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      await access.change(connection, !connection.allowed);
      if (launcher) {
        const href = reviewLaunchUrl(launcher.id, prompt, null);
        if (!href) throw new Error("Could not prepare the review request.");
        if (tab && !tab.closed) tab.location.replace(href);
        else if (launcher.web && !mobile) {
          setNotice("Access granted. Your browser blocked the new tab. Open the assistant above.");
          return;
        } else window.location.assign(href);
        onChoose(launcher.id);
        onClose();
      } else {
        setNotice(connection.allowed ? "Draft access removed." : "Draft access granted.");
      }
    } catch (caught) {
      tab?.close();
      setError(caught instanceof Error ? caught.message : "Could not change assistant access.");
    }
  }

  function action(assistant: ReviewLauncher) {
    const matches = matchingConnections(assistant, connections ?? []);
    const code = reviewUsesCode(assistant.id);
    const connect = !code && !matches.length;
    const name = assistant.name;
    if (connect && assistant.id === "claude-desktop") return null;
    const icon = <AssistantLogo brand={assistant.brand} />;
    const arrow = <ArrowUpRight className="review-handoff__arrow" size={15} aria-hidden="true" />;
    if (!connect && !code && !matches.some(c => c.allowed)) {
      return matches.map(connection => <button key={assistant.id + connection.id} className="button" disabled={working}
        onClick={() => void change(connection, assistant)}>
        {icon}<span>Allow feedback and open {name}
          <small className="review-handoff__detail">{connection.clientLabel}{matches.length > 1 ? " · " + connection.id.slice(0, 8) : ""} can review this draft until you revoke access.</small>
        </span>{arrow}
      </button>);
    }
    const href = connect ? assistant.brand === "chatgpt" ? chatgptPluginUrl : claudeSetup.href
      : reviewLaunchUrl(assistant.id, prompt, handoffPrompt);
    return <a key={assistant.id} className="button" href={href} aria-disabled={href ? undefined : true}
      target={connect || (assistant.web && !mobile) ? "_blank" : undefined} rel="noreferrer"
      onClick={href ? () => {
        if (connect) setConnecting(assistant);
        else {
          onChoose(assistant.id);
          if (code) onRenewHandoff();
          onClose();
        }
      } : undefined}>
      {icon}<span>{connect ? "Connect" : "Review with"} {name}
        {assistant.id === "codex" && <small className="review-handoff__detail">Opens the desktop app</small>}
        {assistant.id === "chatgpt-web" && <small className="review-handoff__detail">{connect ? "Add the Human Penned plugin" : "Select @Human Penned if needed"}</small>}
        {assistant.id === "grok-bot" && <small className="review-handoff__detail">Opens your primary bot’s chat</small>}
      </span>{arrow}
    </a>;
  }

  function actions(section: ReviewLauncher["section"]) {
    return <div className={section === "primary" ? "review-handoff review-primary" : "review-handoff"}>
      {launchers.filter(a => a.section === section).map(action)}
    </div>;
  }

  return <dialog ref={dialog} className="sharing-modal review-dialog" aria-labelledby="review-heading"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2 id="review-heading">Get feedback</h2>
      <button className="icon-button" onClick={onClose} aria-label="Close review options"><X size={18} /></button>
    </header>
    <div className="sharing-modal__body">
      {!ready && <p role="status">{saveError ?? "Saving the draft…"} {saveError && <button className="button" onClick={onRetry}>Retry save</button>}</p>}
      {access.error && <p role="alert">{access.error} <button className="button" onClick={() => void access.refresh()}>Try again</button></p>}
      {!connections && !access.error && <p role="status">Checking assistant access…</p>}
      {ready && connections && <>
        <p className="sharing-note" role="status">{waiting
          ? "Finish connecting in the other tab, then come back here."
          : "Send the request in chat. Comments appear beside your text."}</p>
        {waiting && <button className="button" onClick={() => void access.refresh()}>Check connection</button>}
        {actions("primary")}
        <button className="button" onClick={() => void copy(prompt, "Review request copied.")} title="Paste into an existing connected chat">Copy review request</button>
        <details className="review-access">
          <summary>Other assistants</summary>
          {actions("other")}
        </details>
        <details className="review-access" onToggle={e => onAdvanced(e.currentTarget.open)}>
          <summary>Advanced setup</summary>
          {actions("advanced")}
          <p className="sharing-note">For Muse Code or another MCP client, add this server and sign in.</p>
          <div className="review-server-address"><code>{endpoint}</code>
            <button className="button" onClick={() => void copy(endpoint, "Server address copied.")}>Copy address</button></div>
          <p className="sharing-note">For assistants with terminal network access, use a one-time code within 15 minutes. Anyone who redeems it can review this draft until you revoke access.</p>
          <button className="button" disabled={!handoffPrompt} onClick={() => {
            if (!handoffPrompt) return;
            void copy(handoffPrompt, "One-time request copied. Only share it with an assistant you trust.");
            onRenewHandoff();
          }}>Copy one-time review request</button>
        </details>
        {handoffError && <p role="alert">{handoffError} <button className="button" onClick={onRenewHandoff}>Try again</button></p>}
      </>}
      {!!connections?.length && <details className="review-access" open={focusedConnectionId ? true : undefined}>
        <summary>Manage access</summary>
        {connections.map(connection => {
          const focused = focusedConnectionId === connection.id;
          const duplicate = connections.some(c => c.id !== connection.id && c.label === connection.label && c.clientLabel === connection.clientLabel);
          return <div className="review-connection" key={connection.id} ref={focused ? focusedConnection : undefined} tabIndex={focused ? -1 : undefined}>
            <div><span>{connection.label}{duplicate ? " · " + connection.id.slice(0, 8) : ""}</span>
              <small>{connection.clientLabel !== connection.label && connection.clientLabel + " · "}
                {connection.reviewsLibrary ? "All drafts" : connection.allowed ? "This draft" : "Access off"}</small></div>
            {connection.reviewsLibrary ? <button className="button" disabled={working || !ready} onClick={onDocuments}>Manage in Documents</button> :
              (connection.allowed || !connection.oneClick) && <button className="button" disabled={working}
              onClick={() => void change(connection)}>{connection.allowed ? "Remove access" : "Allow this draft"}</button>}
          </div>;
        })}
      </details>}
      {focusedConnectionId && connections && !connections.some(c => c.id === focusedConnectionId) &&
        <p role="status">The assistant that left this comment is no longer connected.</p>}
      {notice && <p className="sharing-note" role="status">{notice}</p>}
      {error && <p className="notice notice--error" role="alert">{error}</p>}
      {manual && <textarea readOnly value={manual} aria-label="Text to copy" onFocus={e => e.currentTarget.select()} />}
    </div>
  </dialog>;
}
