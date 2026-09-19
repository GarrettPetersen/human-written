import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

type BlockRange = { from: number; to: number };

const BLOCK_NODES = new Set([
  "Blockquote",
  "FencedCode",
  "HorizontalRule",
  "ListItem",
  "Paragraph",
  "Table",
]);

const HIDDEN_MARKS = new Set([
  "CodeInfo",
  "CodeMark",
  "EmphasisMark",
  "LinkMark",
  "StrikethroughMark",
]);

class SymbolWidget extends WidgetType {
  constructor(
    private readonly symbol: string,
    private readonly className: string,
  ) {
    super();
  }

  eq(other: SymbolWidget) {
    return other.symbol === this.symbol && other.className === this.className;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = this.className;
    span.textContent = this.symbol;
    span.setAttribute("aria-hidden", "true");
    return span;
  }

  ignoreEvent() {
    return true;
  }
}

/**
 * Returns the structural Markdown block containing a document position. The
 * document itself remains one string; these ranges are derived from its syntax
 * tree and are never persisted.
 */
export function markdownBlockRange(state: EditorState, position: number): BlockRange {
  const resolved = syntaxTree(state).resolveInner(Math.min(position, state.doc.length), 1);
  let block: BlockRange | null = null;
  for (let node = resolved; node.parent; node = node.parent) {
    if (BLOCK_NODES.has(node.name) || /^ATXHeading[1-6]$/.test(node.name) || /^SetextHeading[12]$/.test(node.name)) {
      block = { from: node.from, to: node.to };
    }
    if (node.parent.name === "Document") break;
  }
  if (block) return block;
  const line = state.doc.lineAt(Math.min(position, state.doc.length));
  return { from: line.from, to: line.to };
}

export function liveMarkdown(): Extension {
  return ViewPlugin.fromClass<{
    decorations: DecorationSet;
    update: (update: ViewUpdate) => void;
  }, undefined>(class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.focusChanged ||
        update.viewportChanged
      ) {
        this.decorations = buildDecorations(update.view);
      }
    }
  }, {
    decorations: (plugin) => plugin.decorations,
  });
}

function buildDecorations(view: EditorView): DecorationSet {
  const state = view.state;
  const active = view.hasFocus ? markdownBlockRange(state, state.selection.main.head) : null;
  const ranges: Array<Range<Decoration>> = [];
  const cursor = syntaxTree(state).cursor();

  function visit(parentName = "") {
    const name = cursor.name;
    const from = cursor.from;
    const to = cursor.to;
    const sourceVisible = active !== null && from >= active.from && to <= active.to;

    if (/^ATXHeading[1-6]$/.test(name)) {
      addLineClass(state, ranges, from, `cm-live-heading cm-live-heading-${name.at(-1)}`);
    } else if (/^SetextHeading[12]$/.test(name)) {
      addLineClass(state, ranges, from, `cm-live-heading cm-live-heading-${name.endsWith("1") ? "1" : "2"}`);
    } else if (name === "Blockquote") {
      addLineClasses(state, ranges, from, to, "cm-live-blockquote");
    } else if (name === "FencedCode") {
      addLineClasses(state, ranges, from, to, "cm-live-code-block");
      if (!sourceVisible) {
        addLineClass(state, ranges, from, "cm-live-code-boundary");
        addLineClass(state, ranges, Math.max(from, to - 1), "cm-live-code-boundary");
      }
    } else if (name === "ListItem") {
      addLineClasses(state, ranges, from, to, "cm-live-list-item");
    } else if (name === "Table") {
      addLineClasses(state, ranges, from, to, "cm-live-table");
    } else if (name === "StrongEmphasis") {
      ranges.push(Decoration.mark({ class: "cm-live-strong" }).range(from, to));
    } else if (name === "Emphasis") {
      ranges.push(Decoration.mark({ class: "cm-live-emphasis" }).range(from, to));
    } else if (name === "Strikethrough") {
      ranges.push(Decoration.mark({ class: "cm-live-strikethrough" }).range(from, to));
    } else if (name === "InlineCode") {
      ranges.push(Decoration.mark({ class: "cm-live-inline-code" }).range(from, to));
    } else if (name === "Link" || name === "Autolink") {
      ranges.push(Decoration.mark({ class: "cm-live-link" }).range(from, to));
    } else if (name === "Image") {
      ranges.push(Decoration.mark({ class: "cm-live-image-alt" }).range(from, to));
    }

    if (!sourceVisible) {
      if (HIDDEN_MARKS.has(name)) {
        ranges.push(Decoration.replace({}).range(from, to));
      } else if (name === "HeaderMark" || name === "QuoteMark") {
        const end = to < state.doc.length && /[\t ]/.test(state.sliceDoc(to, to + 1)) ? to + 1 : to;
        ranges.push(Decoration.replace({}).range(from, end));
      } else if (name === "URL" && (parentName === "Link" || parentName === "Image")) {
        ranges.push(Decoration.replace({}).range(from, to));
      } else if (name === "ListMark") {
        const marker = state.sliceDoc(from, to);
        if (marker === "-" || marker === "+" || marker === "*") {
          ranges.push(Decoration.replace({
            widget: new SymbolWidget("•", "cm-live-list-mark"),
          }).range(from, to));
        }
      } else if (name === "TaskMarker") {
        const checked = /x/i.test(state.sliceDoc(from, to));
        ranges.push(Decoration.replace({
          widget: new SymbolWidget(checked ? "☒" : "☐", "cm-live-task-mark"),
        }).range(from, to));
      } else if (name === "HorizontalRule") {
        ranges.push(Decoration.replace({
          widget: new SymbolWidget("", "cm-live-horizontal-rule"),
        }).range(from, to));
      } else if (name === "TableDelimiter" && (parentName === "TableHeader" || parentName === "TableRow")) {
        ranges.push(Decoration.replace({}).range(from, to));
      } else if (name === "TableDelimiter" && parentName === "Table") {
        ranges.push(Decoration.replace({
          widget: new SymbolWidget("", "cm-live-table-rule"),
        }).range(from, to));
      }
    }

    if (cursor.firstChild()) {
      do {
        visit(name);
      } while (cursor.nextSibling());
      cursor.parent();
    }
  }

  visit();
  return Decoration.set(ranges, true);
}

function addLineClasses(
  state: EditorState,
  ranges: Array<Range<Decoration>>,
  from: number,
  to: number,
  className: string,
) {
  let line = state.doc.lineAt(from);
  const last = state.doc.lineAt(Math.max(from, to - 1)).number;
  while (line.number <= last) {
    ranges.push(Decoration.line({ class: className }).range(line.from));
    if (line.number === state.doc.lines) break;
    line = state.doc.line(line.number + 1);
  }
}

function addLineClass(
  state: EditorState,
  ranges: Array<Range<Decoration>>,
  position: number,
  className: string,
) {
  ranges.push(Decoration.line({ class: className }).range(state.doc.lineAt(position).from));
}
