import { describe, expect, it } from "vitest";
import { directAssistants, directAssistantsForDevice, isMobileReviewDevice, reviewLaunchers, reviewLaunchUrl, reviewRequest } from "./reviewHandoff";

describe("external review handoff", () => {
  const origin = "https://humanpenned.test";
  const id = "00000000-0000-4000-8000-000000000000";

  it.each([
    ["iPhone", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_4 like Mac OS X) AppleWebKit/605.1.15", maxTouchPoints: 5 }, true],
    ["iPad in desktop mode", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15", maxTouchPoints: 5 }, true],
    ["Android tablet", { userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel Tablet) Chrome/142.0.0.0", maxTouchPoints: 5, userAgentData: { mobile: false } }, true],
    ["Android with desktop user agent", { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/142.0.0.0", maxTouchPoints: 5, userAgentData: { mobile: false, platform: "Android" } }, true],
    ["macOS", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15", maxTouchPoints: 0 }, false],
    ["Windows touchscreen", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0.0.0", maxTouchPoints: 10 }, false],
  ] as const)("detects mobile correctly on %s", (_platform, device, expected) => {
    expect(isMobileReviewDevice(device)).toBe(expected);
  });

  it("offers mobile app links and omits desktop-only favorites on phones and tablets", () => {
    expect(reviewLaunchers(true).map(({ name }) => name)).toEqual(["Grok Bot", "Claude", "ChatGPT"]);
    expect(directAssistantsForDevice(true).map(({ id }) => id)).toEqual(["grok-bot"]);
    expect(reviewLaunchers(false).map(({ name }) => name)).toEqual(["Grok Bot", "Codex", "Claude Desktop", "Claude Web", "ChatGPT Web"]);
  });

  it("passes the draft title, private locator and server address to desktop assistants", () => {
    const request = reviewRequest(origin, id, "Fan Ye & the Later Han");
    expect(request).toContain(`${origin}/documents/${id}`);
    expect(request).toContain(`${origin}/mcp`);
    expect(request.startsWith("Fan Ye & the Later Han\n\n")).toBe(true);
    expect(request).toContain("If this is a new chat, use the draft title as its name.");
    expect(request).toContain("Use identify_reviewer with your display name");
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
    const title = "Fan Ye & the Later Han + 漢 #1";
    const request = reviewRequest(origin, id, title, "a".repeat(43), assistant);
    const url = new URL(reviewLaunchUrl(assistant, request));
    expect(url.origin + url.pathname).toBe(destination);
    expect(Array.from(url.searchParams.entries())).toEqual([[parameter, request]]);
    expect(url.searchParams.get(parameter)?.split("\n", 1)).toEqual([title]);
  });

  it("keeps the title on one line and handles an untitled draft", () => {
    expect(reviewRequest(origin, id, "  Essay\n“A title” 📚  ").split("\n", 1)).toEqual(["Essay “A title” 📚"]);
    expect(reviewRequest(origin, id, " \n ").split("\n", 1)).toEqual(["Untitled"]);
  });

  it("fits Grok Bot's prompt limit with a maximum-length title and review code", () => {
    const code = "a".repeat(43);
    const prompt = reviewRequest(origin, id, '"'.repeat(180), code);
    expect(prompt.length).toBeLessThanOrEqual(1000);
    const link = new URL(reviewLaunchUrl("grok-bot", prompt));
    expect(link.searchParams.get("text")).toContain(`Review code: ${code}.`);
    expect(link.searchParams.get("text")).toContain(`${origin}/api/review/redeem`);
    expect(link.searchParams.get("text")).not.toContain("Ask me to approve");
  });

  it("requires MCP to read the draft and prefers connected tools before redemption", () => {
    const prompt = reviewRequest(origin, id, "Review draft", "a".repeat(43));
    expect(prompt).toContain("Use Human Penned MCP to read and review. Do not open the draft in a browser.");
    expect(prompt).toContain("If you still lack MCP access, report the blocker and stop.");
    expect(prompt).toContain("If available, call redeem_review_code and pass its access_token to the review tools.");
    expect(prompt.indexOf("Otherwise try connected MCP")).toBeLessThan(prompt.indexOf("POST the code"));
  });

  it("asks ChatGPT to attach Human Penned instead of trying terminal redemption", () => {
    const prompt = reviewRequest(origin, id, "Review draft", "a".repeat(43), "chatgpt-web");
    expect(prompt).toContain("Call redeem_review_code and pass its access_token to the review tools.");
    expect(prompt).toContain("ask me to pick @Human Penned in the composer");
    expect(prompt).not.toContain("/api/review/redeem");
    expect(prompt).toContain("Do not open the draft in a browser.");
    expect(prompt).toContain("If you still lack MCP access, report the blocker and stop.");
  });
});
