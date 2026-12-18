export const directAssistants = [
  { id: "grok-bot", name: "Grok Bot", brand: "grok-bot", desktopOnly: false },
  { id: "codex", name: "Codex", brand: "codex", desktopOnly: true },
  { id: "claude-desktop", name: "Claude Desktop", brand: "claude", desktopOnly: true },
] as const;

const webAssistants = [
  { id: "claude-web", name: "Claude Web", mobileName: "Claude", brand: "claude" },
  { id: "chatgpt-web", name: "ChatGPT Web", mobileName: "ChatGPT", brand: "chatgpt" },
] as const;

export type DirectAssistant = (typeof directAssistants)[number]["id"];
type WebAssistant = (typeof webAssistants)[number]["id"];
export type AssistantBrand = (typeof directAssistants | typeof webAssistants)[number]["brand"];
export const terminalReviewCredentialPath = "~/.human-penned/reviews/<SHA-256(code)>";

type ReviewDevice = Pick<Navigator, "userAgent" | "maxTouchPoints"> & {
  userAgentData?: { mobile?: boolean; platform?: string };
};

export function isMobileReviewDevice(device: ReviewDevice): boolean {
  return device.userAgentData?.mobile === true || device.userAgentData?.platform === "Android" ||
    /\b(?:Android|iPhone|iPad|iPod)\b/i.test(device.userAgent) ||
    (/\bMacintosh\b/i.test(device.userAgent) && device.maxTouchPoints > 1);
}

export function directAssistantsForDevice(mobile: boolean) {
  return directAssistants.filter((assistant) => !mobile || !assistant.desktopOnly);
}

export function reviewLaunchers(mobile: boolean) {
  return [
    ...directAssistantsForDevice(mobile).map(({ id, brand, name }) => ({ id, brand, name, web: false as const })),
    ...webAssistants.map(({ id, brand, name, mobileName }) => ({ id, brand, name: mobile ? mobileName : name, web: true as const })),
  ];
}

export function reviewUsesCode(assistant: DirectAssistant | WebAssistant): boolean {
  return assistant === "grok-bot" || assistant === "codex";
}

export function reviewRequest(origin: string, documentId: string, documentTitle: string, code?: string): string {
  const draft = new URL(`/documents/${encodeURIComponent(documentId)}`, origin);
  const server = new URL("/mcp", origin);
  const title = documentTitle.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").trim() || "Untitled";
  const access = code
    ? `Reuse the private access_token on follow-ups. Shell: check ${terminalReviewCredentialPath} first; save it there (0600) before exiting. Use connected MCP first. Otherwise redeem this code once: ${code}. Call redeem_review_code or POST {"code":"…"} to ${new URL("/api/review/redeem", origin).href}; use its token as Bearer on ${server.href}.`
    : `Use the connected Human Penned integration at ${server.href}. If the tools are missing, ask me to enable Human Penned in this chat. If draft access is denied, ask me to allow this draft in Human Penned.`;
  return `${title}\n\nReview my latest changes: ${draft.href}\n` +
    "If this is a new chat, use the draft title as its name.\n" +
    "Use Human Penned MCP to read and review. Do not open the draft in a browser.\n" +
    access + " If you still lack MCP access, report the blocker and stop.\n" +
    "Use identify_reviewer with your display name if you know it. Leave actionable inline comments and small one-click corrections.";
}

export function reviewLaunchUrl(assistant: DirectAssistant | WebAssistant, connectedPrompt: string, handoffPrompt: string | null): string | undefined {
  const prompt = reviewUsesCode(assistant) ? handoffPrompt : connectedPrompt;
  if (!prompt) return undefined;
  const text = encodeURIComponent(assistant === "grok-bot" ? prompt.replace(/\r\n?|\n/g, " ") : prompt);
  switch (assistant) {
    case "grok-bot": return `grokbot://app/v1/prompt?text=${text}`;
    case "claude-desktop": return `claude://claude.ai/new?q=${text}`;
    case "codex": return `codex://threads/new?prompt=${text}`;
    case "claude-web": return `https://claude.ai/new?q=${text}`;
    case "chatgpt-web": return `https://chatgpt.com/?prompt=${text}`;
  }
}
