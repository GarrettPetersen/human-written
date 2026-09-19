import { describe, expect, it } from "vitest";
import { spellingTokens } from "./tokenize";

describe("spelling tokenization", () => {
  it("keeps prose offsets while excluding markdown destinations, code, and URLs", () => {
    const text = "A tpye beside [mispelled](https://example.com/wierd) and `const wrod = 1` but another eror.";
    const words = spellingTokens({ text, offset: 10 });
    expect(words.find((token) => token.word === "tpye")).toEqual({ from: 12, to: 16, word: "tpye" });
    expect(words.some((token) => token.word === "wrod" || token.word === "wierd")).toBe(false);
    expect(words.some((token) => token.word === "mispelled")).toBe(true);
    expect(words.find((token) => token.word === "eror")?.from).toBe(10 + text.indexOf("eror"));
  });

  it("excludes fenced code and social handles", () => {
    const text = "Words here\n```js\nconst mispelled = true\n```\n@humanpenned said somthing";
    const words = spellingTokens({ text, offset: 0 }).map((token) => token.word);
    expect(words).not.toContain("mispelled");
    expect(words).not.toContain("humanpenned");
    expect(words).toContain("somthing");
  });

  it("does not report short uppercase acronyms", () => {
    expect(spellingTokens({ text: "AI and NASA beside tpye", offset: 0 }).map((token) => token.word))
      .toEqual(["and", "beside", "tpye"]);
  });
});
