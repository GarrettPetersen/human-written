export type WritingCounts = {
  words: number;
  characters: number;
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function countWriting(parts: Iterable<string>): WritingCounts {
  let words = 0;
  let characters = 0;
  for (const text of parts) {
    words += text.match(/\S+/gu)?.length ?? 0;
    // Ordinary ASCII needs no segmentation. Use graphemes for emoji and combined letters.
    if (/[^\t\n -~]/u.test(text)) {
      for (const _ of graphemes.segment(text)) characters++;
    } else {
      characters += text.length;
    }
  }
  return { words, characters };
}
