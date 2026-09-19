import { describe, expect, it } from "vitest";
import { coarseBrowser, normalizeTelemetryRoute, sanitizeTelemetryStack } from "./telemetry";

describe("crash telemetry server sanitization", () => {
  it("accepts only application stack frames", () => {
    const stack = [
      "Error: a writer's private sentence",
      "at render (https://humanpenned.com/assets/index-a1.js:1:234)",
      "at vendor (https://other.example/tracker.js:3:4)",
      "save@https://humanpenned.com/src/save.ts:12:8",
    ].join("\n");
    expect(sanitizeTelemetryStack(stack)).toBe([
      "at render (/assets/index-a1.js:1:234)",
      "at save (/src/save.ts:12:8)",
    ].join("\n"));
  });

  it("normalizes identifiers from document routes", () => {
    expect(normalizeTelemetryRoute("https://humanpenned.com/shared/private-token?v=14")).toBe("/shared/:document");
    expect(normalizeTelemetryRoute("/api/documents/private-id/evidence")).toBe("/api/documents/:document/evidence");
  });

  it("stores only coarse browser and operating-system labels", () => {
    expect(coarseBrowser("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36")).toBe("Chrome · macOS");
    expect(coarseBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1")).toBe("Safari · iOS");
  });
});
