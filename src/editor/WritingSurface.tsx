import { basicSetup } from "codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { GFM } from "@lezer/markdown";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { PasteRange, ProvenanceEvent } from "../types";
import { readAiClipboard } from "../lib/aiClipboard";
import { countWriting, type WritingCounts } from "../lib/writingCounts";
import {
  aiAssistance,
  eventsFromUpdate,
  initialPasteRanges,
  internalTransfer,
  pasteEventId,
  readPasteRanges,
  type InternalTransfer,
} from "./provenance";
import { liveMarkdown } from "./liveMarkdown";
import { findPanel } from "./findPanel";
import { markdownListIndentKeymap } from "./markdownListIndent";
import { selectedSpellingLocale } from "../spelling/client";
import { spellingExtension } from "../spelling/extension";

const INTERNAL_CLIPBOARD_TYPE = "application/x-humanpenned-provenance+json";
const MEMORY_CLIPBOARD_LIFETIME_MS = 10 * 60 * 1000;

type InternalClipboard = InternalTransfer & {
  version: 1;
  documentId: string;
  text: string;
  recordedAt: number;
};

let memoryClipboard: InternalClipboard | null = null;

type Props = {
  initialValue: string;
  initialRanges: PasteRange[];
  documentId: string;
  blockId?: string;
  variant?: "page" | "post";
  autoFocus?: boolean;
  readOnly?: boolean;
  onChange: (value: string, ranges: PasteRange[], events: ProvenanceEvent[]) => void;
  onSelectionChange?: (counts: WritingCounts | null) => void;
  onModEnter?: () => void;
  onGeometryChange?: () => void;
};

export type WritingSurfaceHandle = {
  applyAiEdit: (edit: {
    from: number;
    to: number;
    expected: string;
    replacement: string;
    suggestionId: string;
  }) => boolean;
  focusRange: (from: number, to: number) => boolean;
  view: () => EditorView | null;
};

export const WritingSurface = forwardRef<WritingSurfaceHandle, Props>(function WritingSurface({
  initialValue,
  initialRanges,
  documentId,
  blockId,
  variant = "page",
  autoFocus = false,
  readOnly = false,
  onChange,
  onSelectionChange,
  onModEnter,
  onGeometryChange,
}, forwardedRef) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const onModEnterRef = useRef(onModEnter);
  const onGeometryChangeRef = useRef(onGeometryChange);
  const initialRef = useRef({ value: initialValue, ranges: initialRanges });

  onChangeRef.current = onChange;
  onSelectionChangeRef.current = onSelectionChange;
  onModEnterRef.current = onModEnter;
  onGeometryChangeRef.current = onGeometryChange;

  useImperativeHandle(forwardedRef, () => ({
    applyAiEdit(edit) {
      const view = viewRef.current;
      if (!view || readOnly || view.state.sliceDoc(edit.from, edit.to) !== edit.expected) return false;
      view.dispatch({
        changes: { from: edit.from, to: edit.to, insert: edit.replacement },
        selection: { anchor: edit.from + edit.replacement.length },
        annotations: [
          pasteEventId.of(crypto.randomUUID()),
          aiAssistance.of({
            operation: "accepted-suggestion",
            suggestionId: edit.suggestionId,
          }),
        ],
      });
      view.focus();
      return true;
    },
    focusRange(from, to) {
      const view = viewRef.current;
      if (!view) return false;
      view.dispatch({
        selection: { anchor: from, head: to },
        effects: EditorView.scrollIntoView(from, { y: "center" }),
      });
      view.focus();
      return true;
    },
    view: () => viewRef.current,
  }), [readOnly]);

  useEffect(() => {
    if (!host.current) return;
    const extensions = [
      basicSetup,
      findPanel,
      initialPasteRanges(initialRef.current.ranges),
      variant === "page" ? [markdown({ extensions: GFM }), liveMarkdown()] : [],
      variant === "page" && !readOnly ? keymap.of(markdownListIndentKeymap) : [],
      readOnly ? [] : spellingExtension(),
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly),
      EditorView.editable.of(!readOnly),
      EditorView.contentAttributes.of({
        "aria-label": variant === "page" ? "Markdown document" : "𝕏 post",
        lang: selectedSpellingLocale(navigator.languages),
        spellcheck: "false",
        "aria-readonly": readOnly ? "true" : "false",
      }),
      EditorView.domEventHandlers({
        blur() {
          onSelectionChangeRef.current?.(null);
        },
        copy(event, view) {
          return writeInternalClipboard(event, view, documentId, "copy");
        },
        cut(event, view) {
          if (readOnly) return false;
          const selection = view.state.selection.ranges;
          if (selection.length !== 1 || selection[0].empty) return false;
          if (!writeInternalClipboard(event, view, documentId, "cut")) return false;
          view.dispatch({
            changes: { from: selection[0].from, to: selection[0].to, insert: "" },
            selection: { anchor: selection[0].from },
            annotations: Transaction.userEvent.of("delete.cut"),
          });
          return true;
        },
        paste(event, view) {
          if (readOnly) return false;
          const text = event.clipboardData?.getData("text/plain");
          if (text === undefined) return false;
          event.preventDefault();
          const transfer = readInternalClipboard(event, documentId, text);
          if (transfer) {
            view.dispatch({
              ...view.state.replaceSelection(text),
              annotations: [
                Transaction.userEvent.of("input.paste"),
                internalTransfer.of({
                  operation: transfer.operation,
                  restoredPasteRanges: transfer.restoredPasteRanges,
                }),
              ],
            });
            return true;
          }
          const aiTransfer = readAiClipboard(text);
          if (aiTransfer) {
            view.dispatch({
              ...view.state.replaceSelection(text),
              annotations: [
                Transaction.userEvent.of("input.paste"),
                pasteEventId.of(crypto.randomUUID()),
                aiAssistance.of({
                  operation: "assistant-paste",
                  suggestionId: aiTransfer.suggestionId,
                }),
              ],
            });
            return true;
          }
          const id = crypto.randomUUID();
          view.dispatch({
            ...view.state.replaceSelection(text),
            annotations: [Transaction.userEvent.of("input.paste"), pasteEventId.of(id)],
          });
          return true;
        },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current(
            update.state.doc.toString(),
            readPasteRanges(update.view, blockId),
            eventsFromUpdate(update, blockId),
          );
        }
        const reportSelection = onSelectionChangeRef.current;
        if (reportSelection && update.view.hasFocus && (update.selectionSet || update.docChanged || update.focusChanged)) {
          const selected = update.state.selection.ranges
            .filter((range) => !range.empty)
            .map(({ from, to }) => update.state.sliceDoc(from, to));
          reportSelection(selected.length ? countWriting(selected) : null);
        }
        if (update.viewportChanged || update.geometryChanged) {
          window.requestAnimationFrame(() => onGeometryChangeRef.current?.());
        }
      }),
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            if (readOnly || !onModEnterRef.current) return false;
            onModEnterRef.current();
            return true;
          },
        },
      ]),
    ];
    const state = EditorState.create({ doc: initialRef.current.value, extensions });
    const view = new EditorView({ state, parent: host.current });
    viewRef.current = view;
    if (autoFocus) view.focus();
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, [blockId, documentId, readOnly, variant]);

  return <div className={`writing-surface writing-surface--${variant}`} ref={host} />;
});

function writeInternalClipboard(
  event: ClipboardEvent,
  view: EditorView,
  documentId: string,
  operation: "copy" | "cut",
): boolean {
  const selection = view.state.selection.ranges;
  if (!event.clipboardData || selection.length !== 1 || selection[0].empty) return false;
  const { from, to } = selection[0];
  const text = view.state.sliceDoc(from, to);
  const restoredPasteRanges = readPasteRanges(view).flatMap((range) => {
    const clippedFrom = Math.max(from, range.from);
    const clippedTo = Math.min(to, range.to);
    if (clippedTo <= clippedFrom || !range.sourceEventId) return [];
    return [{
      from: clippedFrom - from,
      to: clippedTo - from,
      sourceEventId: range.sourceEventId,
      sourceKind: range.sourceKind,
    }];
  });
  const metadata: InternalClipboard = {
    version: 1,
    documentId,
    text,
    operation,
    restoredPasteRanges,
    recordedAt: Date.now(),
  };
  event.clipboardData.setData("text/plain", text);
  try {
    event.clipboardData.setData(INTERNAL_CLIPBOARD_TYPE, JSON.stringify(metadata));
  } catch (error) {
    console.warn("The browser did not retain Human Penned clipboard provenance.", error);
  }
  memoryClipboard = metadata;
  event.preventDefault();
  return true;
}

function readInternalClipboard(
  event: ClipboardEvent,
  documentId: string,
  text: string,
): InternalClipboard | null {
  const encoded = event.clipboardData?.getData(INTERNAL_CLIPBOARD_TYPE);
  let candidate: unknown = null;
  if (encoded) {
    try {
      candidate = JSON.parse(encoded) as unknown;
    } catch (error) {
      console.warn("Human Penned clipboard provenance was malformed.", error);
    }
  } else if (
    memoryClipboard &&
    Date.now() - memoryClipboard.recordedAt <= MEMORY_CLIPBOARD_LIFETIME_MS
  ) {
    candidate = memoryClipboard;
  }
  if (!isInternalClipboard(candidate) || candidate.documentId !== documentId || candidate.text !== text) {
    if (!encoded) memoryClipboard = null;
    return null;
  }
  return candidate;
}

function isInternalClipboard(value: unknown): value is InternalClipboard {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<InternalClipboard>;
  return candidate.version === 1 &&
    typeof candidate.documentId === "string" &&
    typeof candidate.text === "string" &&
    (candidate.operation === "copy" || candidate.operation === "cut") &&
    typeof candidate.recordedAt === "number" &&
    Array.isArray(candidate.restoredPasteRanges) &&
    candidate.restoredPasteRanges.every((range) =>
      Boolean(range) &&
      Number.isInteger(range.from) &&
      Number.isInteger(range.to) &&
      range.from >= 0 &&
      range.to > range.from &&
      typeof range.sourceEventId === "string" &&
      range.sourceEventId.length > 0 &&
      (range.sourceKind === undefined || range.sourceKind === "external" || range.sourceKind === "ai" || range.sourceKind === "spellcheck"),
    );
}
