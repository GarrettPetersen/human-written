import { describe, expect, it } from "vitest";
import { analyzeEditingEvents, suggestionLimitForInsertedCharacters } from "./assistant-diff";

describe("editing-pass change locators", () => {
  it("labels shortened insertions as excerpts instead of fake document endings", () => {
    const insertion = `${"A".repeat(9_000)}complete continuation`;
    const analysis = analyzeEditingEvents([{
      sequence: 9,
      kind: "type",
      payload: JSON.stringify({ changes: [{ from: 20, inserted: insertion, removed: "" }] }),
    }]);

    expect(analysis.summary).toContain("inserted 9,021 characters; excerpt");
    expect(analysis.summary).toContain("more characters continue in the full document");
    expect(analysis.summary).not.toContain("A…");
    expect(analysis.insertedCharacters).toBe(9_021);
  });

  it("keeps an ordinary long paragraph complete", () => {
    const insertion = `${"A useful sentence. ".repeat(80)}The paragraph really ends here.`;
    const analysis = analyzeEditingEvents([{
      sequence: 10,
      kind: "type",
      payload: JSON.stringify({ changes: [{ from: 50, inserted: insertion, removed: "" }] }),
    }]);

    expect(analysis.summary).toContain("The paragraph really ends here.");
    expect(analysis.summary).not.toContain("excerpt stops here");
  });

  it("fails loudly when a stored event payload is malformed", () => {
    expect(() => analyzeEditingEvents([{
      sequence: 1,
      kind: "type",
      payload: "[]",
    }])).toThrow("malformed payload");
  });

  it("scales the comment ceiling with the amount of newly written text", () => {
    expect(suggestionLimitForInsertedCharacters(0)).toBe(6);
    expect(suggestionLimitForInsertedCharacters(3_000)).toBe(6);
    expect(suggestionLimitForInsertedCharacters(3_001)).toBe(8);
    expect(suggestionLimitForInsertedCharacters(9_001)).toBe(12);
    expect(suggestionLimitForInsertedCharacters(1_000_000)).toBe(16);
  });
});
