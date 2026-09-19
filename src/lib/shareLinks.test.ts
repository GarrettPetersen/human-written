import { describe, expect, it } from "vitest";
import { isProcessView, processViewUrl, versionedShareUrl } from "./shareLinks";

describe("shared process links", () => {
  it("versions copied links so social crawlers revisit changed documents", () => {
    expect(versionedShareUrl("https://humanpenned.com/shared/token", 290))
      .toBe("https://humanpenned.com/shared/token?v=290");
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
