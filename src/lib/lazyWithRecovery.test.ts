import { describe, expect, it } from "vitest";
import { isRecoverableChunkError } from "./lazyWithRecovery";

describe("chunk recovery", () => {
  it.each([
    "Failed to fetch dynamically imported module",
    "Importing a module script failed.",
    "ChunkLoadError: Loading chunk 42 failed",
    "error loading dynamically imported module",
  ])("recognizes a stale deployed chunk: %s", (message) => {
    expect(isRecoverableChunkError(new TypeError(message))).toBe(true);
  });

  it("does not reload for an ordinary application exception", () => {
    expect(isRecoverableChunkError(new Error("Stored document is malformed."))).toBe(false);
  });
});
