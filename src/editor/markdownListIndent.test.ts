import { markdown } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { GFM } from "@lezer/markdown";
import { describe, expect, it } from "vitest";
import {
  indentMarkdownListLess,
  indentMarkdownListMore,
  selectionIsInsideList,
} from "./markdownListIndent";

function stateFor(doc: string, anchor: number, head = anchor) {
  return EditorState.create({
    doc,
    selection: EditorSelection.single(anchor, head),
    extensions: [markdown({ extensions: GFM }), indentUnit.of("  ")],
  });
}

function runIndent(state: EditorState, direction: "more" | "less"): EditorState {
  const command = direction === "more" ? indentMarkdownListMore : indentMarkdownListLess;
  let next = state;
  const handled = command({
    state,
    dispatch: (transaction) => { next = transaction.state; },
  });
  expect(handled).toBe(true);
  return next;
}

describe("Markdown list indentation", () => {
  it("indents the current bullet with Tab", () => {
    const next = runIndent(stateFor("- first\n- second", 4), "more");
    expect(next.doc.toString()).toBe("  - first\n- second");
  });

  it("outdents a nested bullet with Shift-Tab", () => {
    const next = runIndent(stateFor("- first\n  - nested", 16), "less");
    expect(next.doc.toString()).toBe("- first\n- nested");
  });

  it("indents every selected list line", () => {
    const next = runIndent(stateFor("- first\n- second\nplain", 0, 16), "more");
    expect(next.doc.toString()).toBe("  - first\n  - second\nplain");
  });

  it("recognizes ordered and wrapped list items", () => {
    expect(selectionIsInsideList(stateFor("1. first\n   continued", 14))).toBe(true);
  });

  it("leaves Tab available for focus navigation outside a list", () => {
    const state = stateFor("A plain paragraph", 5);
    expect(selectionIsInsideList(state)).toBe(false);
    expect(indentMarkdownListMore({ state, dispatch: () => undefined })).toBe(false);
  });
});
