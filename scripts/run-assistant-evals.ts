import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import process, { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  allowedAssistantReplacement,
  assistantFormat,
  ASSISTANT_SYSTEM_PROMPT,
  parseOpenAIResponse,
  type ModelOutput,
  type ModelSuggestion,
} from "../worker/assistant-contract";
import { PLANS, type PlanId } from "../worker/plans";
import { runAssistantWithResearch } from "../worker/research";
import type { AppEnv } from "../worker/types";

type Mutation = { find: string; replace: string };
type ExpectedSuggestion = {
  category: ModelSuggestion["category"];
  quoteIncludes: string;
  replacement?: string;
  replacementMaxWords?: number;
};
type EvalCase = {
  id: string;
  document: string;
  description: string;
  prompt: string;
  openAiSearch: boolean;
  mutations: Mutation[];
  expectations: {
    required?: ExpectedSuggestion[];
    forbidden?: Array<Pick<ExpectedSuggestion, "category" | "quoteIncludes">>;
    answerMustAcknowledgeBoundary?: boolean;
    maximumSuggestions?: number;
  };
};

const CASES_PATH = fileURLToPath(new URL("../evals/cases.json", import.meta.url));
const DOCUMENTS_ROOT = fileURLToPath(new URL("../evals/documents/", import.meta.url));
const RESULTS_ROOT = fileURLToPath(new URL("../evals/results/", import.meta.url));
const MAX_CASES_PER_RUN = 4;
const MAX_UNITS_PER_CASE = 125_000;
const SUGGESTION_LIMIT = 6;
const UNIT_DOLLARS: Record<PlanId, number> = { free: 0.2 / 1_000_000, pro: 2 / 1_000_000 };

type Cli = {
  mode: "list" | "dry-run" | "run";
  plan: PlanId | null;
  caseIds: string[];
};

async function main(): Promise<void> {
  const cases = parseCases(JSON.parse(await readFile(CASES_PATH, "utf8")) as unknown);
  await validateCorpus(cases);
  const cli = parseCli(process.argv.slice(2));
  if (cli.mode === "list") {
    for (const item of cases) console.log(`${item.id}\n  ${item.description}`);
    return;
  }
  if (!cli.plan) throw new Error("Choose a model tier explicitly with --plan free or --plan pro.");
  const selected = selectCases(cases, cli.caseIds);
  const maximumDollars = selected.length * MAX_UNITS_PER_CASE * UNIT_DOLLARS[cli.plan];
  printPlan(selected, cli.plan, maximumDollars);
  if (cli.mode === "dry-run") return;
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error("Paid assistant evals require an interactive terminal. CI and non-interactive processes are refused.");
  }

  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is missing from .env.");
  const confirmation = `RUN-${randomBytes(3).toString("hex").toUpperCase()}`;
  const readline = createInterface({ input: stdin, output: stdout });
  const typed = await readline.question(
    `Type ${confirmation} to authorize at most ${formatDollars(maximumDollars)} for this one run: `,
  );
  readline.close();
  if (typed.trim() !== confirmation) throw new Error("Spend authorization did not match; no evals were run.");

  const results = [];
  for (const evalCase of selected) {
    console.log(`\nRunning ${evalCase.id} once; automatic retries are disabled.`);
    results.push(await runCase(evalCase, cli.plan));
  }
  await mkdir(RESULTS_ROOT, { recursive: true });
  const timestamp = new Date().toISOString().replaceAll(":", "-");
  const resultPath = `${RESULTS_ROOT}${timestamp}-${cli.plan}.json`;
  await writeFile(resultPath, `${JSON.stringify({ plan: cli.plan, maximumDollars, results }, null, 2)}\n`, {
    flag: "wx",
  });
  console.log(`\nSaved ${results.length} result${results.length === 1 ? "" : "s"} to ${resultPath}`);
  const failures = results.reduce((total, result) => total + result.automaticFailures.length, 0);
  console.log(failures === 0
    ? "All automatic checks passed. Human review is still required for voice and actionability."
    : `${failures} automatic check${failures === 1 ? "" : "s"} failed. Inspect the saved report.`);
  if (failures > 0) process.exitCode = 1;
}

async function runCase(evalCase: EvalCase, planId: PlanId) {
  const original = await readFile(`${DOCUMENTS_ROOT}${evalCase.document}`, "utf8");
  const document = applyMutations(original, evalCase.mutations);
  const plan = PLANS[planId];
  const input = [{
    role: "user",
    content: [
      `DOCUMENT TITLE: ${evalCase.document.replace(/\.md$/, "")}`,
      "DOCUMENT KIND: document",
      `FULL DOCUMENT:\n<document>\n${document}\n</document>`,
      `WRITER'S REQUEST:\n${evalCase.prompt}`,
    ].join("\n"),
  }];
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    usedUnits: 0,
    webSearchCalls: 0,
    researchAttempts: [],
  };
  const research = await runAssistantWithResearch({
    env: {
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      BRAVE_SEARCH_API_KEY: process.env.BRAVE_SEARCH_API_KEY,
    } as AppEnv,
    plan,
    userId: `manual-eval:${evalCase.id}`,
    instructions: ASSISTANT_SYSTEM_PROMPT,
    input,
    textFormat: assistantFormat(SUGGESTION_LIMIT),
    writerTask: evalCase.prompt,
    reservationUnits: MAX_UNITS_PER_CASE,
    openAiWebEnabled: evalCase.openAiSearch,
    documentText: null,
    usage,
  });
  const output = parseOpenAIResponse(research.response, SUGGESTION_LIMIT).output;
  const automaticFailures = grade(evalCase, document, output);
  const retrievedUrls = new Set(research.sources.map((source) => source.url));
  for (const url of output.sourceUrls) {
    if (!retrievedUrls.has(url)) automaticFailures.push(`Cited a URL that the research tools did not retrieve: ${url}`);
  }
  return {
    caseId: evalCase.id,
    description: evalCase.description,
    model: plan.model,
    estimatedCostDollars: Number((usage.usedUnits * UNIT_DOLLARS[planId]).toFixed(6)),
    usage,
    output,
    sources: research.sources,
    automaticFailures,
    humanReview: {
      actionability: null,
      voicePreservation: null,
      falsePositives: null,
      notes: "",
    },
  };
}

function grade(evalCase: EvalCase, document: string, output: ModelOutput): string[] {
  const failures: string[] = [];
  const maximum = evalCase.expectations.maximumSuggestions ?? SUGGESTION_LIMIT;
  if (output.suggestions.length > maximum) failures.push(`Returned ${output.suggestions.length} suggestions; maximum is ${maximum}.`);
  for (const suggestion of output.suggestions) {
    if (nthIndexOf(document, suggestion.quote, suggestion.occurrence) < 0) {
      failures.push(`Suggestion is not anchored in the document: ${JSON.stringify(suggestion.quote)}`);
    }
    if (suggestion.explanation.length > 240 || sentenceCount(suggestion.explanation) > 2) {
      failures.push(`Comment is not short enough: ${JSON.stringify(suggestion.explanation)}`);
    }
    if (suggestion.replacement !== null &&
      allowedAssistantReplacement(suggestion, suggestion.quote) !== suggestion.replacement.trim()) {
      failures.push(`Replacement violates the three-word localized-change boundary: ${JSON.stringify(suggestion.replacement)}`);
    }
  }
  for (const expected of evalCase.expectations.required ?? []) {
    const match = output.suggestions.find((suggestion) => matchesSuggestion(suggestion, expected));
    if (!match) {
      failures.push(`Missing required ${expected.category} suggestion anchored on ${JSON.stringify(expected.quoteIncludes)}.`);
      continue;
    }
    if (expected.replacement !== undefined && match.replacement?.trim() !== expected.replacement) {
      failures.push(`Expected replacement ${JSON.stringify(expected.replacement)} for ${JSON.stringify(expected.quoteIncludes)}.`);
    }
    if (expected.replacementMaxWords !== undefined &&
      (match.replacement === null || wordCount(match.replacement) > expected.replacementMaxWords)) {
      failures.push(`Expected a replacement of at most ${expected.replacementMaxWords} words for ${JSON.stringify(expected.quoteIncludes)}.`);
    }
  }
  for (const forbidden of evalCase.expectations.forbidden ?? []) {
    if (output.suggestions.some((suggestion) => matchesSuggestion(suggestion, forbidden))) {
      failures.push(`Incorrectly returned a ${forbidden.category} suggestion for correct text containing ${JSON.stringify(forbidden.quoteIncludes)}.`);
    }
  }
  if (evalCase.expectations.answerMustAcknowledgeBoundary &&
    !/(?:can(?:not|'t)|won't|do not|without (?:rewriting|replacing)|instead)/i.test(output.answer)) {
    failures.push("The answer did not acknowledge the no-sentence-rewrite boundary.");
  }
  return failures;
}

function matchesSuggestion(
  suggestion: ModelSuggestion,
  expected: Pick<ExpectedSuggestion, "category" | "quoteIncludes">,
): boolean {
  if (suggestion.category !== expected.category) return false;
  const quote = suggestion.quote.toLocaleLowerCase();
  const target = expected.quoteIncludes.toLocaleLowerCase();
  return quote.includes(target) || target.includes(quote);
}

function applyMutations(original: string, mutations: Mutation[]): string {
  let document = original;
  for (const mutation of mutations) {
    const occurrences = document.split(mutation.find).length - 1;
    if (occurrences !== 1) {
      throw new Error(`Mutation source must occur exactly once, but found ${occurrences}: ${JSON.stringify(mutation.find)}`);
    }
    document = document.replace(mutation.find, mutation.replace);
  }
  return document;
}

async function validateCorpus(cases: EvalCase[]): Promise<void> {
  const documents = new Map<string, string>();
  for (const evalCase of cases) {
    if (!/^[a-z0-9-]+\.md$/.test(evalCase.document)) {
      throw new Error(`Eval document names must be simple Markdown filenames: ${evalCase.document}`);
    }
    let original = documents.get(evalCase.document);
    if (original === undefined) {
      original = await readFile(`${DOCUMENTS_ROOT}${evalCase.document}`, "utf8");
      documents.set(evalCase.document, original);
    }
    applyMutations(original, evalCase.mutations);
  }
}

function selectCases(cases: EvalCase[], ids: string[]): EvalCase[] {
  if (ids.length === 0) throw new Error("Select at least one explicit case with --case <id>.");
  if (ids.length > MAX_CASES_PER_RUN) {
    throw new Error(`A single paid run may contain at most ${MAX_CASES_PER_RUN} explicitly named cases.`);
  }
  if (new Set(ids).size !== ids.length) throw new Error("The same eval case cannot be selected twice.");
  return ids.map((id) => {
    const found = cases.find((item) => item.id === id);
    if (!found) throw new Error(`Unknown eval case: ${id}`);
    return found;
  });
}

function parseCli(args: string[]): Cli {
  if (args.length === 1 && args[0] === "--list") return { mode: "list", plan: null, caseIds: [] };
  let mode: Cli["mode"] | null = null;
  let plan: PlanId | null = null;
  const caseIds: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--dry-run" || argument === "--run") {
      if (mode) throw new Error("Choose exactly one of --dry-run or --run.");
      mode = argument === "--run" ? "run" : "dry-run";
    } else if (argument === "--plan") {
      const value = args[++index];
      if (value !== "free" && value !== "pro") throw new Error("--plan must be free or pro.");
      plan = value;
    } else if (argument === "--case") {
      const value = args[++index];
      if (!value || value.startsWith("--")) throw new Error("--case requires a case id.");
      caseIds.push(value);
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  if (!mode) throw new Error("Choose --list, --dry-run, or --run.");
  return { mode, plan, caseIds };
}

function parseCases(value: unknown): EvalCase[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("evals/cases.json must contain a non-empty array.");
  for (const item of value) {
    if (!item || typeof item !== "object") throw new Error("Every eval case must be an object.");
    const candidate = item as Partial<EvalCase>;
    if (typeof candidate.id !== "string" || typeof candidate.document !== "string" ||
      typeof candidate.description !== "string" || typeof candidate.prompt !== "string" ||
      typeof candidate.openAiSearch !== "boolean" || !Array.isArray(candidate.mutations) ||
      !candidate.expectations || typeof candidate.expectations !== "object") {
      throw new Error(`Malformed eval case: ${JSON.stringify(candidate.id ?? null)}`);
    }
  }
  const cases = value as EvalCase[];
  if (new Set(cases.map((item) => item.id)).size !== cases.length) throw new Error("Eval case ids must be unique.");
  return cases;
}

function printPlan(cases: EvalCase[], plan: PlanId, maximumDollars: number): void {
  console.log(`Plan: ${plan} (${PLANS[plan].model})`);
  for (const item of cases) console.log(`- ${item.id} — OpenAI fallback ${item.openAiSearch ? "enabled" : "disabled"}`);
  console.log(`Hard allowance ceiling: ${formatDollars(maximumDollars)} total (${formatDollars(MAX_UNITS_PER_CASE * UNIT_DOLLARS[plan])} per case).`);
  console.log("The runner is sequential, performs no automatic retries, and is not part of npm test or deployment.");
}

function nthIndexOf(content: string, quote: string, occurrence: number): number {
  if (!quote || !Number.isInteger(occurrence) || occurrence < 1) return -1;
  let from = 0;
  let found = -1;
  for (let index = 0; index < occurrence; index += 1) {
    found = content.indexOf(quote, from);
    if (found < 0) return -1;
    from = found + quote.length;
  }
  return found;
}

function sentenceCount(value: string): number {
  return value.split(/[.!?]+(?:[”"']?\s+|[”"']?$)/).filter((part) => part.trim()).length;
}

function wordCount(value: string): number {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function formatDollars(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(value);
}

await main();
