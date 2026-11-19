import { describe, expect, it } from "vitest";
import { directAssistants, reviewLaunchUrl, reviewRequest } from "./reviewHandoff";

describe("external review handoff", () => {
  it("passes the same request to each desktop assistant, including the private locator and server address", () => {
    const origin = "https://humanpenned.test";
    const id = "00000000-0000-4000-8000-000000000000";
    const request = reviewRequest(origin, id);
    expect(request).toContain(`${origin}/documents/${id}`);
    expect(request).toContain(`${origin}/mcp`);
    expect(request.length).toBeLessThan(1000);
    for (const assistant of directAssistants) {
      const url = new URL(reviewLaunchUrl(assistant.id, request));
      expect(Array.from(url.searchParams.values())).toEqual([request]);
    }
  });
});
