import { describe, expect, it } from "vitest";
import { directAssistants, reviewLaunchUrl, reviewRequest } from "./reviewHandoff";

describe("external review handoff", () => {
  const origin = "https://humanpenned.test";
  const id = "00000000-0000-4000-8000-000000000000";

  it("passes the draft title, private locator and server address to desktop assistants", () => {
    const request = reviewRequest(origin, id, "Fan Ye & the Later Han");
    expect(request).toContain(`${origin}/documents/${id}`);
    expect(request).toContain(`${origin}/mcp`);
    expect(request).toContain('Draft title: "Fan Ye & the Later Han"\nUse the draft title when naming this chat.');
    expect(request).toContain("use identify_reviewer with your display name");
    for (const assistant of directAssistants) {
      const url = new URL(reviewLaunchUrl(assistant.id, request));
      const expected = assistant.id === "grok-bot" ? request.replaceAll("\n", " ") : request;
      expect(Array.from(url.searchParams.values())).toEqual([expected]);
    }
  });

  it("passes a single-line prompt to the primary Grok Bot chat", () => {
    const url = new URL(reviewLaunchUrl("grok-bot", "Review Fan Ye & the Later Han.\nUse the draft title.\r\nLeave inline comments."));
    expect(`${url.protocol}//${url.host}${url.pathname}`).toBe("grokbot://app/v1/prompt");
    expect(url.searchParams.get("id")).toBeNull();
    expect(url.searchParams.get("text")).toBe("Review Fan Ye & the Later Han. Use the draft title. Leave inline comments.");
  });

  it.each([
    ["chatgpt-web", "https://chatgpt.com/", "prompt"],
    ["claude-web", "https://claude.ai/new", "q"],
  ] as const)("preserves the full request for %s", (assistant, destination, parameter) => {
    const request = reviewRequest(origin, id, 'Fan Ye & the Later Han + 漢 #1');
    const url = new URL(reviewLaunchUrl(assistant, request));
    expect(url.origin + url.pathname).toBe(destination);
    expect(Array.from(url.searchParams.entries())).toEqual([[parameter, request]]);
  });

  it("keeps the title on one line and handles an untitled draft", () => {
    expect(reviewRequest(origin, id, '  Essay\n“A title” 📚  ')).toContain('Draft title: "Essay “A title” 📚"\n');
    expect(reviewRequest(origin, id, " \n ")).toContain('Draft title: "Untitled"\n');
  });

  it("fits Grok Bot's prompt limit even when the maximum-length title needs escaping", () => {
    expect(reviewRequest(origin, id, '"'.repeat(180)).length).toBeLessThanOrEqual(1000);
  });
});
