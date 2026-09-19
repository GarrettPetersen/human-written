import { describe, expect, it } from "vitest";
import { readDocument, searchDocument } from "./research";

describe("assistant document readers", () => {
  const document = [
    "Opening paragraph about editing.",
    "A later section identifies Fan Ye as a fifth-century Chinese historian.",
    "Closing paragraph about preserving a writer's voice.",
  ].join("\n\n");

  it("returns offsets and surrounding text for document searches", () => {
    const result = searchDocument(document, "Fan Ye");
    expect(result).toContain("characters");
    expect(result).toContain("Fan Ye as a fifth-century Chinese historian");
  });

  it("reads exact ranges and caps oversized reads explicitly", () => {
    expect(readDocument(document, 0, 20)).toContain(document.slice(0, 20));
    const longDocument = "x".repeat(9_000);
    const result = readDocument(longDocument, 0, 9_000);
    expect(result).toContain("limited to 8,000 characters");
    expect(result.split("\n").at(-1)).toHaveLength(8_000);
  });
});
