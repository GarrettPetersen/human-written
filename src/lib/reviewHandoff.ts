export const directAssistants = [
  { id: "grok-bot", name: "Grok Bot", brand: "grok-bot" },
  { id: "codex", name: "Codex", brand: "codex" },
  { id: "claude-desktop", name: "Claude Desktop", brand: "claude" },
] as const;

export type DirectAssistant = (typeof directAssistants)[number]["id"];
export type AssistantBrand = (typeof directAssistants)[number]["brand"] | "chatgpt";

export function reviewRequest(origin: string, documentId: string, documentTitle: string): string {
  const draft = new URL(`/documents/${encodeURIComponent(documentId)}`, origin);
  const server = new URL("/mcp", origin);
  const title = documentTitle.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").trim() || "Untitled";
  return `Review my latest changes in Human Penned: ${draft.href}\n` +
    `Draft title: ${JSON.stringify(title)}\nUse the draft title when naming this chat.\n` +
    "Use the Human Penned tools to leave actionable comments inline and propose small one-click corrections. " +
    "On first connection, use identify_reviewer with your display name if you know it. " +
    `If you need to connect Human Penned, its MCP server is ${server.href}. Ask me to approve access to this draft if needed.`;
}

export function reviewLaunchUrl(assistant: DirectAssistant | "claude-web" | "chatgpt-web", prompt: string): string {
  const text = encodeURIComponent(assistant === "grok-bot" ? prompt.replace(/\r\n?|\n/g, " ") : prompt);
  switch (assistant) {
    case "grok-bot": return `grokbot://app/v1/prompt?text=${text}`;
    case "claude-desktop": return `claude://claude.ai/new?q=${text}`;
    case "codex": return `codex://threads/new?prompt=${text}`;
    case "claude-web": return `https://claude.ai/new?q=${text}`;
    case "chatgpt-web": return `https://chatgpt.com/?prompt=${text}`;
  }
}
