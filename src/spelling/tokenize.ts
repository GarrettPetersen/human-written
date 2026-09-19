import type { SpellingSegment } from "./types";

export type SpellingToken = {
  from: number;
  to: number;
  word: string;
};

const WORD = /[\p{L}][\p{L}\p{M}'’]*/gu;
const INLINE_CODE = /`+[^`\n]*`+/gu;
const MARKDOWN_DESTINATION = /\]\([^\n)]*\)/gu;
const URL = /(?:https?:\/\/|www\.)[^\s<>{}\[\]]+/giu;
const EMAIL = /\b[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+\b/gu;
const HTML_TAG = /<[^>\n]+>/gu;

export function spellingTokens(segment: SpellingSegment): SpellingToken[] {
  const excluded = excludedRanges(segment.text);
  const tokens: SpellingToken[] = [];
  let excludedIndex = 0;
  for (const match of segment.text.matchAll(WORD)) {
    const raw = match[0];
    const start = match.index;
    const leading = raw.match(/^[’']+/u)?.[0].length ?? 0;
    const trailing = raw.match(/[’']+$/u)?.[0].length ?? 0;
    const from = start + leading;
    const to = start + raw.length - trailing;
    if (to <= from) continue;
    while (excluded[excludedIndex] && excluded[excludedIndex].to <= from) excludedIndex += 1;
    if (excluded[excludedIndex] && excluded[excludedIndex].from < to) continue;
    const word = segment.text.slice(from, to);
    const preceding = segment.text[from - 1];
    if (
      word.length < 2 ||
      preceding === "@" ||
      /\d/u.test(word) ||
      (/^\p{Lu}{2,}$/u.test(word) && word.length <= 12)
    ) continue;
    tokens.push({
      from: segment.offset + from,
      to: segment.offset + to,
      word: word.replaceAll("’", "'"),
    });
  }
  return tokens;
}

function excludedRanges(text: string): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];
  for (const expression of [INLINE_CODE, MARKDOWN_DESTINATION, URL, EMAIL, HTML_TAG]) {
    for (const match of text.matchAll(expression)) {
      ranges.push({ from: match.index, to: match.index + match[0].length });
    }
  }
  ranges.push(...fencedCodeRanges(text));
  ranges.sort((left, right) => left.from - right.from || left.to - right.to);
  return mergeRanges(ranges);
}

function fencedCodeRanges(text: string): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];
  const lines = text.matchAll(/.*(?:\n|$)/gu);
  let open: { from: number; marker: "`" | "~"; length: number } | null = null;
  for (const match of lines) {
    if (!match[0]) continue;
    const fence = match[0].match(/^[ \t]{0,3}(`{3,}|~{3,})/u)?.[1];
    if (!fence) continue;
    if (!open) {
      open = { from: match.index, marker: fence[0] as "`" | "~", length: fence.length };
    } else if (fence[0] === open.marker && fence.length >= open.length) {
      ranges.push({ from: open.from, to: match.index + match[0].length });
      open = null;
    }
  }
  if (open) ranges.push({ from: open.from, to: text.length });
  return ranges;
}

function mergeRanges(ranges: Array<{ from: number; to: number }>): Array<{ from: number; to: number }> {
  const merged: Array<{ from: number; to: number }> = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (!previous || range.from > previous.to) merged.push({ ...range });
    else previous.to = Math.max(previous.to, range.to);
  }
  return merged;
}
