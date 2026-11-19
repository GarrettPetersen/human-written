export const directAssistants = [
  { id: "grok-bot", name: "Grok Bot" },
  { id: "claude-desktop", name: "Claude Desktop" },
  { id: "codex", name: "Codex" },
] as const;

export type DirectAssistant = (typeof directAssistants)[number]["id"];

export function reviewRequest(origin: string, documentId: string): string {
  const draft = new URL(`/documents/${encodeURIComponent(documentId)}`, origin);
  const server = new URL("/mcp", origin);
  return `Review my latest changes in Human Penned: ${draft.href}\n` +
    "Use the Human Penned tools to leave actionable comments inline and propose small one-click corrections. " +
    `If you need to connect Human Penned, its MCP server is ${server.href}. Ask me to approve access to this draft if needed.`;
}

export function reviewLaunchUrl(assistant: DirectAssistant, prompt: string): string {
  const text = encodeURIComponent(prompt);
  switch (assistant) {
    case "grok-bot": return `grokbot://app/v1/prompt?text=${text}`;
    case "claude-desktop": return `claude://claude.ai/new?q=${text}`;
    case "codex": return `codex://threads/new?prompt=${text}`;
  }
}
