import { describe, expect, it } from "vitest";
import { countWriting } from "./writingCounts";

describe("writing counts", () => {
  it("counts whitespace and user-visible Unicode characters", () => {
    expect(countWriting(["Cafe\u0301 🧑🏽‍💻\n"])).toEqual({ words: 2, characters: 7 });
    expect(countWriting([" \t\n"])).toEqual({ words: 0, characters: 3 });
  });

  it("counts separate ranges or posts without inventing separators", () => {
    expect(countWriting(["one", "two", ""])).toEqual({ words: 2, characters: 6 });
  });
});
