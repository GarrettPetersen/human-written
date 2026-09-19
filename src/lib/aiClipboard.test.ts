import { describe, expect, it } from "vitest";
import { readAiClipboard, rememberAiClipboard } from "./aiClipboard";

describe("AI clipboard provenance", () => {
  it("recognizes exact text copied from assistant UI", () => {
    rememberAiClipboard("A selected assistant observation.", "suggestion-1");
    expect(readAiClipboard("A selected assistant observation.")).toMatchObject({
      suggestionId: "suggestion-1",
    });
  });

  it("does not label different clipboard text as AI-assisted", () => {
    rememberAiClipboard("Assistant text");
    expect(readAiClipboard("Human text")).toBeNull();
  });
});
