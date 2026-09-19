import type {
  SpellingIssue,
  SpellingLocale,
  SpellingRequest,
  SpellingResponse,
  SpellingSegment,
} from "./types";

const PERSONAL_DICTIONARY_PREFIX = "humanpenned.spelling.personal.";
const SPELLING_LOCALE_KEY = "humanpenned.spelling.locale";
let worker: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<number, {
  resolve: (issues: SpellingIssue[]) => void;
  reject: (error: Error) => void;
}>();

export function preferredSpellingLocale(languages: readonly string[]): SpellingLocale {
  const english = languages.find((language) => language.toLocaleLowerCase().startsWith("en"));
  const normalized = english?.toLocaleLowerCase() ?? "en-us";
  if (normalized === "en-ca" || normalized.startsWith("en-ca-")) return "en-CA";
  if (
    normalized === "en-gb" || normalized.startsWith("en-gb-") ||
    normalized === "en-au" || normalized.startsWith("en-au-") ||
    normalized === "en-nz" || normalized.startsWith("en-nz-") ||
    normalized === "en-ie" || normalized.startsWith("en-ie-")
  ) return "en-GB";
  return "en-US";
}

export function selectedSpellingLocale(languages: readonly string[]): SpellingLocale {
  const stored = window.localStorage.getItem(SPELLING_LOCALE_KEY);
  if (stored === null) return preferredSpellingLocale(languages);
  if (stored !== "en-US" && stored !== "en-CA" && stored !== "en-GB") {
    throw new Error("The saved spelling language is invalid.");
  }
  return stored;
}

export function setSelectedSpellingLocale(locale: SpellingLocale): void {
  window.localStorage.setItem(SPELLING_LOCALE_KEY, locale);
  restartSpellingWorker();
}

export function spellingLocaleLabel(locale: SpellingLocale): string {
  if (locale === "en-CA") return "English (Canada)";
  if (locale === "en-GB") return "English (United Kingdom)";
  return "English (United States)";
}

export function checkSpelling(input: {
  locale: SpellingLocale;
  segments: SpellingSegment[];
  ignoredWords: string[];
  personalWords: string[];
}): Promise<SpellingIssue[]> {
  const id = nextRequestId;
  nextRequestId += 1;
  const request: SpellingRequest = { id, type: "check", ...input };
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      spellingWorker().postMessage(request);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error("The local spelling worker could not start."));
    }
  });
}

export function readPersonalWords(locale: SpellingLocale): string[] {
  const stored = window.localStorage.getItem(`${PERSONAL_DICTIONARY_PREFIX}${locale}`);
  if (stored === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored) as unknown;
  } catch {
    throw new Error("The saved personal spelling dictionary could not be read.");
  }
  if (!Array.isArray(parsed) || parsed.some((word) => typeof word !== "string" || !word.trim())) {
    throw new Error("The saved personal spelling dictionary is malformed.");
  }
  return Array.from(new Set(parsed.map((word) => word.trim()))).sort((left, right) => left.localeCompare(right));
}

export function addPersonalWord(locale: SpellingLocale, word: string): void {
  const normalized = word.trim();
  if (!normalized) throw new Error("A blank word cannot be added to the spelling dictionary.");
  const words = Array.from(new Set([...readPersonalWords(locale), normalized]))
    .sort((left, right) => left.localeCompare(right));
  window.localStorage.setItem(`${PERSONAL_DICTIONARY_PREFIX}${locale}`, JSON.stringify(words));
}

export function removePersonalWord(locale: SpellingLocale, word: string): void {
  const words = readPersonalWords(locale).filter((candidate) => candidate !== word);
  window.localStorage.setItem(`${PERSONAL_DICTIONARY_PREFIX}${locale}`, JSON.stringify(words));
  restartSpellingWorker();
}

export class SpellingWorkerRestarted extends Error {
  constructor() {
    super("The spelling dictionary changed.");
    this.name = "SpellingWorkerRestarted";
  }
}

function spellingWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./spellcheck.worker.ts", import.meta.url), {
    name: "human-penned-spellcheck",
    type: "module",
  });
  worker.onmessage = (event: MessageEvent<SpellingResponse>) => {
    const response = event.data;
    const request = pending.get(response.id);
    if (!request) return;
    pending.delete(response.id);
    if (response.ok) request.resolve(response.issues);
    else request.reject(new Error(response.error));
  };
  worker.onerror = (event) => {
    const error = new Error(event.message || "The local spelling worker stopped unexpectedly.");
    rejectPending(error);
    worker?.terminate();
    worker = null;
  };
  worker.onmessageerror = () => {
    const error = new Error("The local spelling worker returned an unreadable response.");
    rejectPending(error);
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function rejectPending(error: Error): void {
  for (const request of pending.values()) request.reject(error);
  pending.clear();
}

function restartSpellingWorker(): void {
  if (!worker) return;
  rejectPending(new SpellingWorkerRestarted());
  worker.terminate();
  worker = null;
}
