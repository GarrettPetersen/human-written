import { X } from "lucide-react";
import { useMemo, useState } from "react";
import type { DocumentKind, ProvenanceEvent, ThreadBlock } from "../types";

type Props = {
  title: string;
  kind: DocumentKind;
  events: ProvenanceEvent[];
  onClose: () => void;
};

export function HistoryModal({ title, kind, events, onClose }: Props) {
  const snapshots = useMemo(() => buildSnapshots(kind, events), [events, kind]);
  const [index, setIndex] = useState(Math.max(0, snapshots.length - 1));
  const snapshot = snapshots[index];

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="history-modal" role="dialog" aria-modal="true" aria-label={`History for ${title}`}>
        <header>
          <div>
            <span className="utility-label">Writing history</span>
            <h2>{title}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close history"><X size={18} /></button>
        </header>
        <div className="history-modal__scrubber">
          <input
            aria-label="History point"
            type="range"
            min={0}
            max={Math.max(0, snapshots.length - 1)}
            value={index}
            onChange={(event) => setIndex(Number(event.target.value))}
          />
          <div>
            <strong>{snapshot?.label ?? "Created"}</strong>
            <span>{snapshot?.author ? `${snapshot.author} · ` : ""}{snapshot?.at ? new Date(snapshot.at).toLocaleString() : "No changes yet"}</span>
          </div>
        </div>
        <pre className="history-modal__page">{displaySnapshot(kind, snapshot?.content ?? "")}</pre>
        <footer>
          <span>{events.length} recorded events</span>
          <span>Hashes are included in the evidence export.</span>
        </footer>
      </section>
    </div>
  );
}

function buildSnapshots(kind: DocumentKind, events: ProvenanceEvent[]) {
  let content = kind === "thread" ? "[]" : "";
  return events.map((event) => {
    if (kind === "thread" && typeof event.detail?.threadContent === "string") {
      content = event.detail.threadContent;
    } else if (kind === "document" && event.changes?.length) {
      let offset = 0;
      for (const change of [...event.changes].sort((a, b) => a.from - b.from)) {
        const from = change.from + offset;
        const to = change.to + offset;
        content = content.slice(0, from) + change.inserted + content.slice(to);
        offset += change.inserted.length - (change.to - change.from);
      }
    }
    return {
      content,
      at: event.at,
      label: event.kind === "create"
        ? "Created"
        : event.kind === "move"
          ? event.detail?.operation === "copy" ? "Copied within document" : "Moved within document"
          : event.kind === "ai"
            ? "AI-assisted edit"
          : `${event.kind[0].toUpperCase()}${event.kind.slice(1)}`,
      author: event.author?.name,
    };
  });
}

function displaySnapshot(kind: DocumentKind, content: string): string {
  if (kind === "document") return content || "Nothing on the page yet.";
  try {
    const blocks = JSON.parse(content) as ThreadBlock[];
    return blocks.map((block, index) => `${index + 1}\n${block.text}`).join("\n\n────────\n\n") || "Nothing in the thread yet.";
  } catch {
    return "This historical thread snapshot is malformed.";
  }
}
