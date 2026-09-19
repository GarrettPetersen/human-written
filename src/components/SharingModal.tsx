import { Check, Copy, Link2, Share2, Trash2, X } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api } from "../api";
import { processViewUrl, versionedShareUrl } from "../lib/shareLinks";
import type { CollaboratorRole, DocumentKind, SharingSettings } from "../types";
import { BrandWordmark } from "./Brand";

type Props = {
  documentId: string;
  title: string;
  kind: DocumentKind;
  revision: number;
  ownerName: string;
  onClose: () => void;
};

export function SharingModal({ documentId, title, kind, revision, ownerName, onClose }: Props) {
  const [settings, setSettings] = useState<SharingSettings | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<CollaboratorRole>("editor");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"reading" | "process" | null>(null);

  useEffect(() => {
    let active = true;
    void api.sharing(documentId).then(
      (result) => active && setSettings(result),
      (caught: unknown) => active && setError(message(caught)),
    );
    return () => { active = false; };
  }, [documentId]);

  async function invite(event: FormEvent) {
    event.preventDefault();
    setWorking(true);
    setError(null);
    try {
      setSettings(await api.invite(documentId, email, role));
      setEmail("");
    } catch (caught) {
      setError(message(caught));
    } finally {
      setWorking(false);
    }
  }

  async function toggleLink() {
    if (!settings) return;
    setWorking(true);
    setError(null);
    try {
      setSettings(await api.setLinkSharing(documentId, !settings.linkEnabled));
    } catch (caught) {
      setError(message(caught));
    } finally {
      setWorking(false);
    }
  }

  async function remove(type: "member" | "invitation", id: string) {
    setWorking(true);
    setError(null);
    try {
      setSettings(await api.removeCollaborator(documentId, type, id));
    } catch (caught) {
      setError(message(caught));
    } finally {
      setWorking(false);
    }
  }

  async function copyLink(view: "reading" | "process") {
    if (!settings?.linkUrl) return;
    const readingUrl = versionedShareUrl(settings.linkUrl, revision);
    const url = view === "process" ? processViewUrl(readingUrl) : readingUrl;
    await navigator.clipboard.writeText(url);
    setCopied(view);
    window.setTimeout(() => setCopied((current) => current === view ? null : current), 1800);
  }

  async function shareLink() {
    if (!settings?.linkUrl || !navigator.share) return;
    try {
      await navigator.share({
        title: title.trim() || "Untitled",
        text: `${kind === "thread" ? "An 𝕏 thread" : "A document"} by ${ownerName}, shared from Human Penned.`,
        url: versionedShareUrl(settings.linkUrl, revision),
      });
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setError(message(caught));
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="sharing-modal" role="dialog" aria-modal="true" aria-label="Share document">
        <header>
          <div><span className="utility-label">Access</span><h2>Share this page</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Close sharing"><X size={18} /></button>
        </header>
        <div className="sharing-modal__body">
          <form className="sharing-invite" onSubmit={(event) => void invite(event)}>
            <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" aria-label="Collaborator email" />
            <select value={role} onChange={(event) => setRole(event.target.value as CollaboratorRole)} aria-label="Collaborator role">
              <option value="editor">Can edit</option>
              <option value="viewer">Can view</option>
            </select>
            <button className="button button--ink" disabled={working}>Add</button>
          </form>
          <p className="sharing-note">If they have not joined yet, access appears when they sign in with this email.</p>
          {error && <p className="notice notice--error" role="alert">{error}</p>}

          <div className="sharing-link">
            <div><Link2 size={17} /><span><strong>Anyone with the link</strong><small>Can view. Editing always requires sign-in.</small></span></div>
            <button className={`sharing-switch ${settings?.linkEnabled ? "is-on" : ""}`} onClick={() => void toggleLink()} disabled={!settings || working} aria-pressed={settings?.linkEnabled ?? false} aria-label="Toggle link sharing"><i /></button>
          </div>
          {settings?.linkUrl && (
            <div className="sharing-public">
              <article className="sharing-card" aria-label="Shared link preview">
                <div className="sharing-card__paper">
                  <div>
                    <span>{kind === "thread" ? "Shared 𝕏 thread" : "Shared document"}</span>
                    <h3>{title.trim() || "Untitled"}</h3>
                    <p>by {ownerName}</p>
                  </div>
                  <BrandWordmark />
                </div>
                <footer>
                  <span>{new URL(settings.linkUrl).host}</span>
                  <div>
                    {typeof navigator.share === "function" && (
                      <button onClick={() => void shareLink()}><Share2 size={15} /> Share</button>
                    )}
                    <button onClick={() => void copyLink("reading")}>
                      {copied === "reading" ? <Check size={15} /> : <Copy size={15} />}
                      {copied === "reading" ? "Copied" : "Copy link"}
                    </button>
                  </div>
                </footer>
              </article>
              <div className="sharing-process-link">
                <span><strong>Need to show the writing process?</strong><small>This version includes typed, pasted, spellchecked, and AI-assisted provenance.</small></span>
                <button onClick={() => void copyLink("process")}>
                  {copied === "process" ? <Check size={15} /> : <Copy size={15} />}
                  {copied === "process" ? "Copied" : "Copy process link"}
                </button>
              </div>
            </div>
          )}

          <div className="sharing-people">
            <span className="utility-label">People with access</span>
            {settings?.collaborators.length === 0 && <p>Only you.</p>}
            {settings?.collaborators.map((collaborator) => (
              <div key={`${collaborator.type}-${collaborator.id}`}>
                <span><strong>{collaborator.name ?? collaborator.email}</strong><small>{collaborator.name ? collaborator.email : "Invitation pending"}</small></span>
                <em>{collaborator.role === "editor" ? "Can edit" : "Can view"}</em>
                <button className="icon-button" onClick={() => void remove(collaborator.type, collaborator.id)} disabled={working} aria-label={`Remove ${collaborator.email}`}><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Sharing could not be updated.";
}
