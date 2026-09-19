import { describe, expect, it } from "vitest";
import { anchorSuggestions } from "./suggestion-anchors";
import type { ModelSuggestion } from "./assistant-contract";

function suggestion(quote: string, occurrence = 1): ModelSuggestion {
  return {
    category: "clarity",
    quote,
    occurrence,
    explanation: "Clarify the referent.",
    replacement: null,
  };
}

describe("assistant suggestion anchors", () => {
  it("anchors X-thread comments against post text instead of serialized JSON", () => {
    const content = JSON.stringify([
      { id: "one", text: "The first post is clear." },
      { id: "two", text: "Explain what \"this claim\" refers to." },
    ]);

    const [anchored] = anchorSuggestions("thread", content, [suggestion('"this claim"')]);

    expect(anchored).toMatchObject({
      quote: '"this claim"',
      from: 13,
      to: 25,
    });
  });

  it("counts duplicate passages across posts in reading order", () => {
    const content = JSON.stringify([
      { id: "one", text: "Repeated wording in one." },
      { id: "two", text: "Repeated wording in two." },
    ]);

    const [anchored] = anchorSuggestions("thread", content, [suggestion("Repeated wording", 2)]);

    expect(anchored).toMatchObject({ from: 0, to: 16, occurrence: 2 });
  });
});
