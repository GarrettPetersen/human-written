import { Annotation, StateField, Transaction } from "@codemirror/state";
import { Decoration, EditorView, type ViewUpdate } from "@codemirror/view";
import { applyPasteRangeEvent } from "../lib/pasteRanges";
import type { PasteRange, ProvenanceEvent } from "../types";

export const pasteEventId = Annotation.define<string>();
export const aiAssistance = Annotation.define<{ suggestionId?: string; operation: "accepted-suggestion" | "assistant-paste" }>();
export const spellcheckCorrection = Annotation.define<{
  original: string;
  replacement: string;
  locale: string;
}>();
export type InternalTransfer = {
  operation: "copy" | "cut";
  restoredPasteRanges: Array<Pick<PasteRange, "from" | "to" | "sourceEventId" | "sourceKind">>;
};
export const internalTransfer = Annotation.define<InternalTransfer>();

function decorationFor(range: PasteRange) {
  const presentation = range.sourceKind === "ai"
    ? { class: "cm-ai-assisted-text", title: "AI-assisted edit" }
    : range.sourceKind === "spellcheck"
      ? { class: "cm-spellchecked-text", title: "Corrected with spellcheck" }
      : { class: "cm-pasted-text", title: "Entered by paste" };
  return Decoration.mark({
    class: presentation.class,
    attributes: { title: presentation.title },
    sourceEventId: range.sourceEventId,
  }).range(range.from, range.to);
}

export const pasteRangesField = StateField.define<PasteRange[]>({
  create: () => [],
  update(ranges, transaction) {
    if (!transaction.docChanged) return ranges;
    const changes: NonNullable<ProvenanceEvent["changes"]> = [];
    transaction.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      changes.push({ from, to, inserted: inserted.toString(), removed: "" });
    });
    return applyPasteRangeEvent(ranges, {
      id: transaction.annotation(pasteEventId) ?? "",
      kind: eventKind(transaction),
      changes,
      detail: transaction.annotation(internalTransfer) ?? transaction.annotation(spellcheckCorrection),
    });
  },
  provide: (field) => EditorView.decorations.from(
    field,
    (ranges) => Decoration.set(ranges.map(decorationFor), true),
  ),
});

export function initialPasteRanges(ranges: PasteRange[]) {
  return pasteRangesField.init(() => ranges.map(({ from, to, sourceEventId, sourceKind }) => ({ from, to, sourceEventId, sourceKind })));
}

export function readPasteRanges(view: EditorView, blockId?: string): PasteRange[] {
  return view.state.field(pasteRangesField).map((range) => ({ ...range, blockId }));
}

function eventKind(transaction: Transaction): ProvenanceEvent["kind"] {
  if (transaction.annotation(internalTransfer)) return "move";
  if (transaction.annotation(aiAssistance)) return "ai";
  if (transaction.annotation(spellcheckCorrection)) return "spellcheck";
  if (transaction.isUserEvent("input.paste")) return "paste";
  if (transaction.isUserEvent("delete.cut")) return "cut";
  if (transaction.isUserEvent("input.type") || transaction.isUserEvent("input.indent")) return "type";
  return "delete";
}

export function eventsFromUpdate(update: ViewUpdate, blockId?: string): ProvenanceEvent[] {
  const events: ProvenanceEvent[] = [];
  for (const transaction of update.transactions) {
    if (!transaction.docChanged) continue;
    const kind = eventKind(transaction);
    const changes: NonNullable<ProvenanceEvent["changes"]> = [];
    transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      changes.push({
        from: fromA,
        to: toA,
        inserted: inserted.toString(),
        removed: transaction.startState.doc.sliceString(fromA, toA),
        blockId,
      });
    });
    events.push({
      id: transaction.annotation(pasteEventId) ?? crypto.randomUUID(),
      kind,
      at: new Date().toISOString(),
      changes,
      detail: transaction.annotation(internalTransfer) ??
        transaction.annotation(aiAssistance) ??
        transaction.annotation(spellcheckCorrection),
    });
  }
  return events;
}
