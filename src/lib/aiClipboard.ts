const AI_CLIPBOARD_LIFETIME_MS = 10 * 60 * 1000;

type AiClipboard = {
  text: string;
  suggestionId?: string;
  recordedAt: number;
};

let aiClipboard: AiClipboard | null = null;

export function rememberAiClipboard(text: string, suggestionId?: string): void {
  if (!text) return;
  aiClipboard = { text, suggestionId, recordedAt: Date.now() };
}

export function readAiClipboard(text: string): AiClipboard | null {
  if (!aiClipboard || Date.now() - aiClipboard.recordedAt > AI_CLIPBOARD_LIFETIME_MS) {
    aiClipboard = null;
    return null;
  }
  if (aiClipboard.text !== text) return null;
  return aiClipboard;
}
