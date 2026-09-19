import { type Diagnostic, forceLinting, linter } from "@codemirror/lint";
import { StateEffect, Transaction } from "@codemirror/state";
import {
  activateHover,
  closeHoverTooltips,
  EditorView,
  type ViewUpdate,
} from "@codemirror/view";
import {
  addPersonalWord,
  checkSpelling,
  selectedSpellingLocale,
  readPersonalWords,
  SpellingWorkerRestarted,
  spellingLocaleLabel,
} from "./client";
import type { SpellingIssue, SpellingLocale, SpellingSegment } from "./types";
import { pasteEventId, spellcheckCorrection } from "../editor/provenance";

const FULL_DOCUMENT_LIMIT = 120_000;
const VIEWPORT_CONTEXT = 2_000;
const reportedErrors = new Set<string>();
const refreshSpelling = StateEffect.define<null>();

export function spellingExtension() {
  const locale = selectedSpellingLocale(navigator.languages);
  const ignoredWords = new Set<string>();
  const source = async (view: EditorView): Promise<Diagnostic[]> => {
    try {
      const issues = await checkSpelling({
        locale,
        segments: spellingSegments(view),
        ignoredWords: [...ignoredWords],
        personalWords: readPersonalWords(locale),
      });
      return issues.map((issue) => diagnostic(issue, locale, ignoredWords));
    } catch (error) {
      if (error instanceof SpellingWorkerRestarted) return [];
      reportSpellingError(error);
      throw error;
    }
  };

  return [
    linter(source, {
      delay: 520,
      needsRefresh: (update: ViewUpdate) =>
        (update.viewportChanged && update.state.doc.length > FULL_DOCUMENT_LIMIT) ||
        update.transactions.some((transaction) => (
          transaction.effects.some((effect) => effect.is(refreshSpelling))
        )),
    }),
    EditorView.domEventHandlers({
      click(event, view) {
        const target = event.target instanceof Element
          ? event.target.closest(".cm-spelling-range")
          : null;
        if (!target || !view.contentDOM.contains(target)) return false;
        const from = view.posAtDOM(target, 0);
        activateHover(view, Math.min(view.state.doc.length, from + 1), 1, {
          until: (transaction) => transaction.docChanged || transaction.selection !== undefined,
        });
        return false;
      },
    }),
  ];
}

function diagnostic(
  issue: SpellingIssue,
  locale: SpellingLocale,
  ignoredWords: Set<string>,
): Diagnostic {
  const replacementActions = issue.suggestions.map((suggestion) => ({
    name: suggestion,
    markClass: "cm-spelling-replacement",
    apply(view: EditorView, from: number, to: number) {
      const original = view.state.sliceDoc(from, to);
      const eventId = crypto.randomUUID();
      view.dispatch({
        changes: { from, to, insert: suggestion },
        selection: { anchor: from + suggestion.length },
        annotations: [
          Transaction.userEvent.of("input.spellcheck"),
          pasteEventId.of(eventId),
          spellcheckCorrection.of({ original, replacement: suggestion, locale }),
        ],
      });
      view.focus();
    },
  }));
  return {
    from: issue.from,
    to: issue.to,
    severity: "info",
    markClass: "cm-spelling-range",
    message: `“${issue.word}” is not in the ${spellingLocaleLabel(locale)} dictionary.`,
    actions: [
      ...replacementActions,
      {
        name: "Ignore",
        markClass: "cm-spelling-secondary",
        apply(view: EditorView) {
          ignoredWords.add(normalize(issue.word, locale));
          refresh(view);
        },
      },
      {
        name: "Add to dictionary",
        markClass: "cm-spelling-secondary",
        apply(view: EditorView) {
          try {
            addPersonalWord(locale, issue.word);
            refresh(view);
          } catch (error) {
            reportSpellingError(error);
            throw error;
          }
        },
      },
    ],
  };
}

function spellingSegments(view: EditorView): SpellingSegment[] {
  const document = view.state.doc;
  if (document.length <= FULL_DOCUMENT_LIMIT) {
    return [{ text: document.toString(), offset: 0 }];
  }
  const ranges = view.visibleRanges.map(({ from, to }) => ({
    from: document.lineAt(Math.max(0, from - VIEWPORT_CONTEXT)).from,
    to: document.lineAt(Math.min(document.length, to + VIEWPORT_CONTEXT)).to,
  })).sort((left, right) => left.from - right.from);
  const merged: Array<{ from: number; to: number }> = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (!previous || range.from > previous.to) merged.push({ ...range });
    else previous.to = Math.max(previous.to, range.to);
  }
  return merged.map(({ from, to }) => ({ text: document.sliceString(from, to), offset: from }));
}

function refresh(view: EditorView): void {
  view.dispatch({ effects: [closeHoverTooltips, refreshSpelling.of(null)] });
  forceLinting(view);
}

function normalize(word: string, locale: SpellingLocale): string {
  return word.toLocaleLowerCase(locale).replaceAll("’", "'");
}

function reportSpellingError(error: unknown): void {
  const message = error instanceof Error ? error.message : "Local spellcheck failed.";
  console.error("Local spellcheck error", error);
  if (reportedErrors.has(message)) return;
  reportedErrors.add(message);
  window.dispatchEvent(new CustomEvent("humanpenned:spellcheck-error", {
    detail: `Spellcheck is unavailable: ${message}`,
  }));
}
