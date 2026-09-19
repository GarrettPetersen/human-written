import { markdown } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { GFM } from "@lezer/markdown";
import { describe, expect, it } from "vitest";
import { markdownBlockRange } from "./liveMarkdown";

function stateFor(doc: string) {
  return EditorState.create({ doc, extensions: [markdown({ extensions: GFM })] });
}

describe("markdownBlockRange", () => {
  it("treats a wrapped Markdown paragraph as one source block", () => {
    const state = stateFor("First line\nsecond line\n\nNext paragraph");
    expect(markdownBlockRange(state, 14)).toEqual({ from: 0, to: 22 });
  });

  it("reveals only the selected list item rather than the complete list", () => {
    const state = stateFor("- first\n- second\n- third");
    expect(markdownBlockRange(state, 12)).toEqual({ from: 8, to: 16 });
  });

  it("keeps an entire fenced code block together", () => {
    const state = stateFor("Before\n\n```js\nconst value = 1\n```\n\nAfter");
    expect(markdownBlockRange(state, 22)).toEqual({ from: 8, to: 33 });
  });
});
