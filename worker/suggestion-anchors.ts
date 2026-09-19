import { allowedAssistantReplacement, type ModelSuggestion } from "./assistant-contract";
import { parseStoredThread } from "./thread-content";
import type { DocumentKind } from "./types";

export function anchorSuggestions(kind: DocumentKind, content: string, suggestions: ModelSuggestion[]) {
  const searchable = kind === "thread"
    ? parseStoredThread(content).map((block) => block.text)
    : [content];
  return suggestions.flatMap((suggestion) => {
    const quote = suggestion.quote.trim();
    const explanation = suggestion.explanation.trim();
    if (!quote || !explanation || quote.length > 500) return [];
    const occurrence = Math.max(1, Math.min(100, Math.trunc(suggestion.occurrence)));
    const location = nthIndexAcross(searchable, quote, occurrence);
    if (!location) return [];
    const replacement = allowedAssistantReplacement(suggestion, quote);
    return [{
      id: crypto.randomUUID(),
      category: suggestion.category,
      quote,
      occurrence,
      from: location.from,
      to: location.from + quote.length,
      explanation: clip(explanation, 800),
      replacement,
    }];
  });
}

function nthIndexAcross(
  contents: readonly string[],
  quote: string,
  occurrence: number,
): { contentIndex: number; from: number } | null {
  let seen = 0;
  for (let contentIndex = 0; contentIndex < contents.length; contentIndex += 1) {
    const content = contents[contentIndex] ?? "";
    let from = 0;
    while (from <= content.length - quote.length) {
      const found = content.indexOf(quote, from);
      if (found < 0) break;
      seen += 1;
      if (seen === occurrence) return { contentIndex, from: found };
      from = found + quote.length;
    }
  }
  return null;
}

function clip(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}
