import type { ReviewConnection } from "../types";

const assistants = [
  { id: "chatgpt-web", name: "ChatGPT", brand: "chatgpt", web: true, desktopOnly: false, section: "primary" },
  { id: "codex", name: "Codex", brand: "codex", web: false, desktopOnly: true, section: "primary" },
  { id: "claude-web", name: "Claude", brand: "claude", web: true, desktopOnly: false, section: "other" },
  { id: "claude-desktop", name: "Claude Desktop", brand: "claude", web: false, desktopOnly: true, section: "other" },
  { id: "grok-bot", name: "Grok Bot", brand: "grok-bot", web: false, desktopOnly: false, section: "advanced" },
] as const;

export type ReviewLauncher = (typeof assistants)[number];
export type AssistantBrand = ReviewLauncher["brand"];
export type AssistantId = ReviewLauncher["id"];
export const terminalReviewCredentialPath = "~/.human-penned/reviews/<SHA-256(code)>";

type ReviewDevice = Pick<Navigator, "userAgent" | "maxTouchPoints"> & {
  userAgentData?: { mobile?: boolean; platform?: string };
};

export function isMobileReviewDevice(device: ReviewDevice): boolean {
  return device.userAgentData?.mobile === true || device.userAgentData?.platform === "Android" ||
    /\b(?:Android|iPhone|iPad|iPod)\b/i.test(device.userAgent) ||
    (/\bMacintosh\b/i.test(device.userAgent) && device.maxTouchPoints > 1);
}

export function reviewLaunchers(mobile: boolean) {
  return assistants.filter(assistant => !mobile || !assistant.desktopOnly);
}

export function matchingConnections(launcher: ReviewLauncher, connections: ReviewConnection[]) {
  // A registered ChatGPT client can also serve Codex. A reviewer name can
  // disqualify a match, but can never establish a connection on its own.
  if (reviewUsesCode(launcher.id)) return [];
  const client = launcher.brand === "chatgpt" ? /\bchatgpt\b/i : /\b(claude|anthropic)\b/i;
  return connections.filter(c => !c.oneClick && client.test(c.clientLabel) &&
    !/\bcodex\b/i.test(c.clientLabel) && !/\bcodex\b/i.test(c.label));
}

export function preferredReviewer(mobile: boolean, stored: string | null, connections: ReviewConnection[]) {
  const launchers = reviewLaunchers(mobile);
  return launchers.find(a => a.id === stored)
    ?? launchers.find(a => a.web && matchingConnections(a, connections).some(c => c.allowed))
    ?? launchers.find(a => a.web && matchingConnections(a, connections).length > 0);
}

export function reviewUsesCode(assistant: AssistantId): boolean {
  return assistant === "grok-bot" || assistant === "codex";
}

export function reviewRequest(origin: string, documentId: string, documentTitle: string, code?: string): string {
  const draft = new URL(`/documents/${encodeURIComponent(documentId)}`, origin);
  const server = new URL("/mcp", origin);
  const title = documentTitle.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").trim() || "Untitled";
  const request = `${title}\n\nReview my latest changes inline: ${draft.href}\n`;
  if (!code) {
    return request + "Use Human Penned tools to read the draft and leave comments or small corrections. Do not open the draft in a browser. Submit the review even if there’s nothing to flag. " +
      "Use the draft title for this chat. If you can’t access the draft, ask me to check the Human Penned connection.";
  }
  const access = `Reuse the private access_token on follow-ups. Shell: check ${terminalReviewCredentialPath} first; save it there (0600) before exiting. Use connected MCP first. Otherwise redeem this code once: ${code}. Call redeem_review_code or POST {"code":"…"} to ${new URL("/api/review/redeem", origin).href}; use its token as Bearer on ${server.href}.`;
  return request +
    "If this is a new chat, use the draft title as its name.\n" +
    "Use Human Penned MCP to read and review. Do not open the draft in a browser.\n" +
    access + " If you still lack MCP access, report the blocker and stop.\n" +
    "Use identify_reviewer with your display name. Start with read_changes. Finish with post_feedback, even if empty.";
}

export function reviewLaunchUrl(assistant: AssistantId, connectedPrompt: string, handoffPrompt: string | null): string | undefined {
  const prompt = reviewUsesCode(assistant) ? handoffPrompt : connectedPrompt;
  if (!prompt) return undefined;
  const text = encodeURIComponent(assistant === "grok-bot" ? prompt.replace(/\r\n?|\n/g, " ") : prompt);

  switch (assistant) {
    case "grok-bot": return `grokbot://app/v1/prompt?text=${text}`;
    case "claude-desktop": return `claude://claude.ai/new?q=${text}`;
    case "codex": return `codex://threads/new?prompt=${text}`;
    case "claude-web": return `https://claude.ai/new?q=${text}`;
    case "chatgpt-web": {
      // Prefill alone does not attach the plugin to a new chat.
      const selection = " If the Human Penned plugin tools are missing, ask me to select Human Penned with @ in this chat.";
      return `https://chatgpt.com/?prompt=${text}${encodeURIComponent(selection)}`;
    }
  }
}
