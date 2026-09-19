import { parseThread } from "../lib/thread";
import type { PublicDocument } from "../types";
import { WritingSurface } from "../editor/WritingSurface";

export function SharedProvenance({ document }: { document: PublicDocument }) {
  const provenance = document.provenance;
  if (!provenance) {
    throw new Error("The public process view loaded without provenance data.");
  }

  return (
    <div className="shared-process">
      <section className="shared-process__key" aria-label="Provenance key">
        <div>
          <strong>Process view</strong>
          <span>Unmarked text entered through typing.</span>
        </div>
        <ul>
          <li><i className="is-pasted" /> Pasted</li>
          <li><i className="is-ai" /> AI-assisted</li>
          <li><i className="is-spellcheck" /> Spellchecked</li>
        </ul>
        <p>
          <span>{formatCount(provenance.typedCharacters)} typed</span>
          <span>{formatCount(provenance.pastedCharacters)} pasted</span>
          <span>{formatCount(provenance.aiCharacters)} AI-assisted</span>
          <span>{formatCount(provenance.spellcheckedCharacters)} spellchecked</span>
          <span>{formatCount(provenance.cutCharacters)} cut</span>
        </p>
      </section>

      {document.kind === "document" ? (
        <WritingSurface
          key={`${document.id}-${document.revision}`}
          documentId={document.id}
          initialValue={document.content}
          initialRanges={provenance.pastedRanges}
          readOnly
          onChange={unexpectedChange}
        />
      ) : (
        <div className="shared-process-thread">
          {parseThread(document.content).map((block, index) => (
            <section key={`${block.id}-${document.revision}`}>
              <span>{index + 1}</span>
              <WritingSurface
                documentId={document.id}
                blockId={block.id}
                initialValue={block.text}
                initialRanges={provenance.pastedRanges.filter((range) => range.blockId === block.id)}
                variant="post"
                readOnly
                onChange={unexpectedChange}
              />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function formatCount(value: number): string {
  return value.toLocaleString();
}

function unexpectedChange(): never {
  throw new Error("A read-only shared document changed unexpectedly.");
}
