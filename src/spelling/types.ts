export type SpellingLocale = "en-US" | "en-CA" | "en-GB";

export type SpellingSegment = {
  text: string;
  offset: number;
};

export type SpellingIssue = {
  from: number;
  to: number;
  word: string;
  suggestions: string[];
};

export type SpellingRequest = {
  id: number;
  type: "check";
  locale: SpellingLocale;
  segments: SpellingSegment[];
  ignoredWords: string[];
  personalWords: string[];
};

export type SpellingResponse =
  | { id: number; ok: true; issues: SpellingIssue[] }
  | { id: number; ok: false; error: string };
