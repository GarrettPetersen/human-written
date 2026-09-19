import { describe, expect, it } from "vitest";
import { countXText } from "./xText";

describe("countXText", () => {
  it("counts a URL using X's transformed length", () => {
    expect(countXText("https://example.com/a/very/long/path").weightedLength).toBe(23);
  });

  it("uses X's weighted Unicode rules", () => {
    expect(countXText("a").weightedLength).toBe(1);
    expect(countXText("界").weightedLength).toBe(2);
  });

  it("rejects text over the weighted 280 limit", () => {
    expect(countXText("a".repeat(281)).valid).toBe(false);
  });
});
