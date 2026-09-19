import type { ThreadBlock } from "../types";

export function parseThread(content: string): ThreadBlock[] {
  const parsed = JSON.parse(content) as unknown;
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    parsed.some(
      (block) =>
        !block ||
        typeof block !== "object" ||
        typeof (block as ThreadBlock).id !== "string" ||
        typeof (block as ThreadBlock).text !== "string",
    )
  ) {
    throw new Error("This thread contains invalid data and cannot be edited safely.");
  }
  return parsed as ThreadBlock[];
}

export function threadAsText(content: string): string {
  const blocks = parseThread(content);
  return blocks.map((block, index) => `${index + 1}/${blocks.length}\n${block.text}`).join("\n\n");
}
