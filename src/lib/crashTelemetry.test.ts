import { describe, expect, it } from "vitest";
import {
  localRateAllows,
  normalizeClientRoute,
  sanitizeClientStack,
  viewportBucket,
} from "./crashTelemetry";

describe("crash telemetry privacy", () => {
  it("keeps application code locations but drops messages and external frames", () => {
    const stack = [
      "TypeError: secret document wording",
      "    at saveDraft (https://humanpenned.com/assets/index-AbC123.js:17:42)",
      "    at extension (https://example.com/leaky.js:1:2)",
      "    at Editor (http://localhost:5173/src/components/EditorPage.tsx?t=123:88:9)",
    ].join("\n");
    expect(sanitizeClientStack(stack)).toBe([
      "at saveDraft (/assets/index-AbC123.js:17:42)",
      "at Editor (/src/components/EditorPage.tsx:88:9)",
    ].join("\n"));
  });

  it("removes document identifiers and query strings from routes", () => {
    expect(normalizeClientRoute("/documents/very-secret-id?provenance=1")).toBe("/documents/:document");
    expect(normalizeClientRoute("/api/documents/secret/assistant?mode=full")).toBe("/api/documents/:document/assistant");
    expect(normalizeClientRoute("/unexpected/private-value")).toBe("/other");
  });

  it("uses only coarse viewport sizes", () => {
    expect(viewportBucket(390)).toBe("small");
    expect(viewportBucket(900)).toBe("medium");
    expect(viewportBucket(1440)).toBe("large");
    expect(viewportBucket(Number.NaN)).toBe("unknown");
  });
});

describe("client crash-report cooldown", () => {
  it("enforces a global minute, ten minutes per issue, and five reports per hour", () => {
    const empty = { sentAt: [], fingerprints: {} };
    const first = localRateAllows(empty, "one", 1_000);
    expect(first).not.toBeNull();
    expect(localRateAllows(first!, "two", 30_000)).toBeNull();
    expect(localRateAllows(first!, "one", 62_000)).toBeNull();

    const second = localRateAllows(first!, "two", 62_000)!;
    const third = localRateAllows(second, "three", 123_000)!;
    const fourth = localRateAllows(third, "four", 184_000)!;
    const fifth = localRateAllows(fourth, "five", 245_000)!;
    expect(localRateAllows(fifth, "six", 306_000)).toBeNull();
  });
});
