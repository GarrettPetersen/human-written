/// <reference lib="webworker" />

import nspell from "nspell";
import { spellingTokens } from "./tokenize";
import type {
  SpellingIssue,
  SpellingLocale,
  SpellingRequest,
  SpellingResponse,
} from "./types";

type Spellchecker = ReturnType<typeof nspell>;
type DictionaryModule = { default: { aff: string; dic: string } };

const loaders: Record<SpellingLocale, () => Promise<DictionaryModule>> = {
  "en-US": () => import("virtual:spelling-dictionary-en-us"),
  "en-CA": () => import("virtual:spelling-dictionary-en-ca"),
  "en-GB": () => import("virtual:spelling-dictionary-en-gb"),
};
const checkers = new Map<SpellingLocale, Promise<Spellchecker>>();

self.onmessage = (event: MessageEvent<SpellingRequest>) => {
  void handle(event.data).then(
    (issues) => send({ id: event.data.id, ok: true, issues }),
    (error: unknown) => send({
      id: event.data.id,
      ok: false,
      error: error instanceof Error ? error.message : "The spelling worker failed.",
    }),
  );
};

async function handle(request: SpellingRequest): Promise<SpellingIssue[]> {
  if (request.type !== "check") throw new Error("The spelling worker received an unknown request.");
  const checker = await getChecker(request.locale);
  for (const word of request.personalWords) checker.add(word);
  const ignored = new Set(request.ignoredWords.map((word) => normalize(word, request.locale)));
  const results = new Map<string, { correct: boolean; suggestions: string[] }>();
  const issues: SpellingIssue[] = [];
  for (const segment of request.segments) {
    for (const token of spellingTokens(segment)) {
      const key = normalize(token.word, request.locale);
      if (ignored.has(key)) continue;
      let result = results.get(key);
      if (!result) {
        const correct = checker.correct(token.word);
        result = {
          correct,
          suggestions: correct
            ? []
            : checker.suggest(token.word).slice(0, 3).map((word) => matchCase(word, token.word)),
        };
        results.set(key, result);
      }
      if (!result.correct) issues.push({ ...token, suggestions: result.suggestions });
    }
  }
  return issues;
}

function getChecker(locale: SpellingLocale): Promise<Spellchecker> {
  let checker = checkers.get(locale);
  if (!checker) {
    checker = loaders[locale]().then(({ default: dictionary }) => nspell(dictionary));
    checkers.set(locale, checker);
  }
  return checker;
}

function normalize(word: string, locale: SpellingLocale): string {
  return word.toLocaleLowerCase(locale).replaceAll("’", "'");
}

function matchCase(suggestion: string, original: string): string {
  if (original === original.toLocaleUpperCase() && original !== original.toLocaleLowerCase()) {
    return suggestion.toLocaleUpperCase();
  }
  if (!suggestion) return suggestion;
  const first = original[0];
  return first === first.toLocaleUpperCase()
    ? suggestion[0]?.toLocaleUpperCase() + suggestion.slice(1)
    : suggestion;
}

function send(response: SpellingResponse): void {
  self.postMessage(response);
}

export {};
