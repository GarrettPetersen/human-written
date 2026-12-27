import { describe, expect, it } from "vitest";
import { documentShareCardSvg, productShareCardSvg } from "./shareCard";

const wordmark = "data:image/svg+xml;base64,PHN2Zy8+";

describe("share cards", () => {
  it("builds a document-first card without exposing markdown syntax", () => {
    const svg = documentShareCardSvg({
      title: "A quieter kind of editor",
      ownerName: "Ada & Bea",
      kind: "document",
      content: "# Opening\n\nA [careful argument](https://example.com) in **my own** words.",
    }, wordmark);
    expect(svg).toContain('width="1200" height="630"');
    expect(svg).toContain("A quieter kind of editor");
    expect(svg).toContain("A careful argument in my own words.");
    expect(svg.match(/Ada &amp; Bea/gu)).toHaveLength(1);
    expect(svg).toContain(`<image href="${wordmark}"`);
    expect(svg).not.toContain("https://example.com");
  });

  it("omits a repeated Markdown heading but preserves the opening sentence", () => {
    const card = { title: "The tide", ownerName: "Ada", kind: "document" as const, content: "# The tide\n\nThe tide turned." };
    const svg = documentShareCardSvg(card, wordmark);
    expect(svg.match(/The tide/g)).toHaveLength(2);
    expect(svg).toContain(">The tide turned.</text>");
    expect(documentShareCardSvg({ ...card, content: "The tide turned." }, wordmark)).toEqual(svg);
  });

  it("truncates unusually long titles within the card", () => {
    const title = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ");
    const svg = documentShareCardSvg({ title, ownerName: "Ada", kind: "document", content: "" }, wordmark);
    expect(svg).toContain("…");
    expect(svg.length).toBeLessThan(8_000);
  });

  it("uses the double-struck 𝕏 mark on thread cards", () => {
    const svg = documentShareCardSvg({
      title: "A short thread",
      ownerName: "Ada",
      kind: "thread",
      content: JSON.stringify([{ id: "one", text: "First post." }]),
    }, wordmark);
    expect(svg).toContain('aria-label="𝕏"');
    expect(svg).not.toContain("THREAD");
  });

  it("builds the generic product card", () => {
    const svg = productShareCardSvg(wordmark);
    expect(svg).toContain("The final wording");
    expect(svg).toContain("is always yours.");
    expect(svg).toContain("Markdown");
    expect(svg).toContain(`<image href="${wordmark}"`);
  });

  it("refuses to render a card without embedded brand artwork", () => {
    expect(() => productShareCardSvg("/brand/human-penned-wordmark.svg"))
      .toThrow("embedded SVG data URL");
  });
});
