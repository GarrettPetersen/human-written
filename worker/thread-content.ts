export type StoredThreadBlock = {
  id: string;
  text: string;
};

export function parseStoredThread(content: string): StoredThreadBlock[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content) as unknown;
  } catch {
    throw new Error("Stored thread content is malformed.");
  }
  if (!Array.isArray(parsed)) throw new Error("Stored thread content is malformed.");
  return parsed.map((block) => {
    if (
      !block ||
      typeof block !== "object" ||
      typeof (block as { id?: unknown }).id !== "string" ||
      typeof (block as { text?: unknown }).text !== "string"
    ) {
      throw new Error("Stored thread content contains an invalid post.");
    }
    return block as StoredThreadBlock;
  });
}

export function storedThreadText(content: string): string {
  return parseStoredThread(content)
    .map((block, index) => `POST ${index + 1}\n${block.text}`)
    .join("\n\n");
}
