import { describe, expect, it } from "vitest";
import { isProcessView, processViewUrl } from "./shareLinks";

describe("shared process links", () => {
  it("uses only the provenance flag on a stable document link", () => {
    expect(processViewUrl("https://humanpenned.com/shared/token"))
      .toBe("https://humanpenned.com/shared/token?provenance=1");
  });

  it("adds the provenance flag without losing an existing query", () => {
    expect(processViewUrl("https://humanpenned.com/shared/token?ref=teacher"))
      .toBe("https://humanpenned.com/shared/token?ref=teacher&provenance=1");
  });

  it("enables process view only for the explicit flag value", () => {
    expect(isProcessView("?provenance=1")).toBe(true);
    expect(isProcessView("?provenance=0")).toBe(false);
    expect(isProcessView("?provenance=true")).toBe(false);
  });
});
