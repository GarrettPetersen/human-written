import { describe, expect, it } from "vitest";
import { preferredSpellingLocale, spellingLocaleLabel } from "./client";

describe("spelling locales", () => {
  it("uses the writer's English regional dictionary", () => {
    expect(preferredSpellingLocale(["fr-CA", "en-CA"])).toBe("en-CA");
    expect(preferredSpellingLocale(["en-AU"])).toBe("en-GB");
    expect(preferredSpellingLocale(["en-US"])).toBe("en-US");
  });

  it("defaults to US English when no English preference is available", () => {
    expect(preferredSpellingLocale(["fr-CA"])).toBe("en-US");
    expect(spellingLocaleLabel("en-CA")).toBe("English (Canada)");
  });
});
