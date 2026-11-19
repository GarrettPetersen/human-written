export type ReviewAnchor = { before: string; after: string };

const contextSize = 24;

export function anchorContext(text: string, from: number, to: number): ReviewAnchor {
  return { before: text.slice(Math.max(0, from - contextSize), from), after: text.slice(to, to + contextSize) };
}

export function locateReviewAnchor(text: string, quote: string, anchor: ReviewAnchor): number | null {
  const needle = anchor.before + quote + anchor.after;
  const first = text.indexOf(needle);
  if (first < 0 || text.indexOf(needle, first + 1) >= 0) return null;
  return first + anchor.before.length;
}
