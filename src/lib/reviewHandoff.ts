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

export function reviewRequest(origin: string, documentId: string, documentTitle: string, code?: string, assistant?: DirectAssistant | WebAssistant): string {
  const draft = new URL(`/documents/${encodeURIComponent(documentId)}`, origin);
  const server = new URL("/mcp", origin);
  const title = documentTitle.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").trim() || "Untitled";
  let access = `If you need to connect Human Penned, its MCP server is ${server.href}. Ask me to approve access to this draft if needed.`;
  if (code && assistant === "chatgpt-web") {
    access = `Review code: ${code}. Use the attached Human Penned plugin. Call redeem_review_code and pass its access_token to the review tools. Keep the token private. If the tools are missing, ask me to pick @Human Penned in the composer. Do not try a terminal or direct HTTP request.`;
  } else if (code) {
    access = `Review code: ${code}. If available, call redeem_review_code and pass its access_token to the review tools. Otherwise try connected MCP, or POST the code in a JSON code field to ${new URL("/api/review/redeem", origin).href} and use its Bearer token on ${server.href}. Keep the token private.`;
  }
  return `${title}\n\nReview my latest changes: ${draft.href}\n` +
    "If this is a new chat, use the draft title as its name.\n" +
    "Use Human Penned MCP to read and review. Do not open the draft in a browser.\n" +
    access + " If you still lack MCP access, report the blocker and stop.\n" +
    "Use identify_reviewer with your display name if you know it. Leave actionable inline comments and small one-click corrections.";
}

export function reviewLaunchUrl(assistant: DirectAssistant | WebAssistant, prompt: string): string {
  const text = encodeURIComponent(assistant === "grok-bot" ? prompt.replace(/\r\n?|\n/g, " ") : prompt);
  switch (assistant) {
    case "grok-bot": return `grokbot://app/v1/prompt?text=${text}`;
    case "claude-desktop": return `claude://claude.ai/new?q=${text}`;
    case "codex": return `codex://threads/new?prompt=${text}`;
    case "claude-web": return `https://claude.ai/new?q=${text}`;
    case "chatgpt-web": return `https://chatgpt.com/?prompt=${text}`;
  }
}
