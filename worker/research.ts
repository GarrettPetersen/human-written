import { sha256 } from "./crypto";
import { HttpError } from "./http";
import type { Plan } from "./plans";
import type { AppEnv } from "./types";

type ResponseOutputItem = {
  type?: string;
  name?: string;
  call_id?: string;
  arguments?: string;
  content?: Array<{
    type?: string;
    text?: string;
    annotations?: Array<{ type?: string; url?: string; title?: string }>;
  }>;
};

export type OpenAIResponse = {
  id?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  error?: { message?: string } | null;
  output?: ResponseOutputItem[];
  usage?: { input_tokens?: number; output_tokens?: number } | null;
};

export type ResearchUsage = {
  inputTokens: number;
  outputTokens: number;
  usedUnits: number;
  webSearchCalls: number;
  researchAttempts: ResearchAttempt[];
};

export type ResearchProvider = "wikipedia" | "brave" | "openai";

export type ResearchAttempt = {
  provider: ResearchProvider;
  status: "success" | "failure";
  latencyMs: number;
  occurredAt: string;
};

export type ResearchSource = { url: string; title: string };

type ResearchOptions = {
  env: AppEnv;
  plan: Plan;
  userId: string;
  instructions: string;
  input: unknown[];
  textFormat: unknown;
  writerTask: string;
  reservationUnits: number;
  openAiWebEnabled: boolean;
  documentText: string | null;
  usage: ResearchUsage;
};

type ExternalResearchCall = {
  name: "lookup_wikipedia" | "search_general_web" | "search_openai_web";
  callId: string;
  query: string;
  purpose: string;
};

type ToolCall = ExternalResearchCall | {
  name: "search_document";
  callId: string;
  query: string;
} | {
  name: "read_document";
  callId: string;
  from: number;
  to: number;
};

type GateDecision = { approved: boolean; reason: string };

const RESEARCH_MODEL = "gpt-5.6-luna";
const GATE_MAX_OUTPUT_TOKENS = 160;
const SEARCH_MAX_OUTPUT_TOKENS = 500;
const WIKIPEDIA_RESULT_CHARACTERS = 5_400;
const SEARCH_RESULT_CHARACTERS = 4_000;

export async function runAssistantWithResearch(options: ResearchOptions): Promise<{
  response: OpenAIResponse;
  usage: ResearchUsage;
  sources: ResearchSource[];
}> {
  const usage = options.usage;
  const sources = new Map<string, ResearchSource>();
  const safetyIdentifier = await sha256(options.userId);
  const input = [...options.input];
  const researchMemos: string[] = [];

  while (true) {
    ensureRoom(
      options.reservationUnits,
      usage.usedUnits,
      estimateAssistantCallUnits(
        options.plan,
        options.instructions,
        input,
        options.plan.maxOutputTokens,
        options.plan.assistantTokenUnitScale,
      ),
      "There is not enough AI allowance left to finish this response.",
    );
    const response = await openAIResponse(options.env.OPENAI_API_KEY!, {
      model: options.plan.model,
      instructions: options.instructions,
      input,
      text: { format: options.textFormat, verbosity: "low" },
      reasoning: { effort: "low" },
      max_output_tokens: options.plan.maxOutputTokens,
      tools: assistantTools(
        options.documentText !== null,
        options.openAiWebEnabled,
        Boolean(options.env.BRAVE_SEARCH_API_KEY),
      ),
      store: false,
      safety_identifier: safetyIdentifier,
    });
    recordModelUsage(usage, response, options.plan, options.plan.assistantTokenUnitScale);
    collectSources(response, sources);

    const calls = parseToolCalls(response);
    if (calls.length === 0) {
      return { response, usage, sources: [...sources.values()] };
    }

    input.push(...(response.output ?? []));
    for (const call of calls) {
      let output: string;
      if (call.name === "search_document") {
        output = searchDocument(requiredDocumentText(options), call.query);
      } else if (call.name === "read_document") {
        output = readDocument(requiredDocumentText(options), call.from, call.to);
      } else if (call.name === "lookup_wikipedia") {
        const predictedOutput = "x".repeat(WIKIPEDIA_RESULT_CHARACTERS);
        if (!hasRoomForNextWriterTurn(options, usage, input, predictedOutput)) {
          output = "Lookup skipped: the remaining AI allowance is needed to finish the response.";
        } else {
          const result = await trackResearchAttempt(
            usage,
            "wikipedia",
            () => lookupWikipedia(call.query),
          );
          output = result.memo;
          researchMemos.push(result.memo);
          for (const source of result.sources) sources.set(source.url, source);
        }
      } else {
        const openAiSearch = call.name === "search_openai_web";
        const paidSearchUnits = openAiSearch
          ? options.plan.webSearchUnits
          : Math.ceil(options.plan.webSearchUnits / 2);
        const gateInput = gatePrompt(
          options.writerTask,
          call,
          researchMemos,
          approximateSearchesRemaining(options, usage, paidSearchUnits),
        );
        const gateWorstCase = estimateAssistantCallUnits(
          options.plan,
          SEARCH_GATE_PROMPT,
          [gateInput],
          GATE_MAX_OUTPUT_TOKENS,
          options.plan.researchTokenUnitScale,
        );
        const predictedSearchOutput = "x".repeat(SEARCH_RESULT_CHARACTERS);
        const nextTurnWorstCase = estimateAssistantCallUnits(
          options.plan,
          options.instructions,
          [...input, toolOutput(call.callId, predictedSearchOutput)],
          options.plan.maxOutputTokens,
          options.plan.assistantTokenUnitScale,
        );
        const remaining = options.reservationUnits - usage.usedUnits;
        if (gateWorstCase + paidSearchUnits + nextTurnWorstCase > remaining) {
          output = "General web search rejected: the remaining AI allowance is needed to finish the response.";
        } else {
          const decision = await decideSearch(options, usage, safetyIdentifier, gateInput);
          if (!decision.approved) {
            output = `General web search rejected by the cost gate: ${decision.reason}`;
          } else {
            const result = openAiSearch
              ? await trackResearchAttempt(
                  usage,
                  "openai",
                  () => searchWithOpenAI(options, usage, safetyIdentifier, call.query),
                )
              : await trackResearchAttempt(
                  usage,
                  "brave",
                  () => searchBrave(requiredBraveKey(options.env), call.query),
                );
            usage.usedUnits += paidSearchUnits;
            usage.webSearchCalls += 1;
            output = result.memo;
            researchMemos.push(result.memo);
            for (const source of result.sources) sources.set(source.url, source);
          }
        }
      }
      input.push(toolOutput(call.callId, output));
    }
  }
}

async function decideSearch(
  options: ResearchOptions,
  usage: ResearchUsage,
  safetyIdentifier: string,
  input: string,
): Promise<GateDecision> {
  const response = await openAIResponse(options.env.OPENAI_API_KEY!, {
    model: RESEARCH_MODEL,
    instructions: SEARCH_GATE_PROMPT,
    input,
    text: { format: SEARCH_GATE_FORMAT },
    reasoning: { effort: "none" },
    max_output_tokens: GATE_MAX_OUTPUT_TOKENS,
    store: false,
    safety_identifier: safetyIdentifier,
  });
  recordModelUsage(usage, response, options.plan, options.plan.researchTokenUnitScale);
  const text = responseText(response);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(502, "The search cost gate returned malformed output.");
  }
  if (!isGateDecision(parsed)) {
    throw new HttpError(502, "The search cost gate returned an invalid decision.");
  }
  return { approved: parsed.approved, reason: parsed.reason.trim() };
}

async function lookupWikipedia(query: string): Promise<{
  memo: string;
  sources: ResearchSource[];
}> {
  const parameters = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "0",
    gsrlimit: "3",
    prop: "extracts|info",
    exintro: "1",
    explaintext: "1",
    exchars: "1200",
    inprop: "url",
    format: "json",
    formatversion: "2",
    maxlag: "5",
  });
  const response = await fetch(`https://en.wikipedia.org/w/api.php?${parameters}`, {
    headers: {
      "User-Agent": "HumanPenned/1.0 (https://humanpenned.com)",
      "Api-User-Agent": "HumanPenned/1.0 (https://humanpenned.com)",
      accept: "application/json",
    },
    cf: { cacheEverything: true, cacheTtl: 86_400 },
  });
  if (!response.ok) {
    console.error("Wikipedia lookup failed", response.status);
    throw new HttpError(502, "Wikipedia could not complete this lookup.");
  }
  const payload = await response.json() as {
    error?: { info?: string };
    query?: { pages?: Array<{ title?: string; extract?: string; fullurl?: string }> };
  };
  if (payload.error) {
    console.error("Wikipedia lookup returned an API error", payload.error.info);
    throw new HttpError(502, "Wikipedia could not complete this lookup.");
  }
  const pages = (payload.query?.pages ?? []).filter((page) => page.title && page.fullurl);
  if (pages.length === 0) {
    return { memo: `Wikipedia returned no matching articles for ${JSON.stringify(query)}.`, sources: [] };
  }
  const sources = pages.map((page) => ({ url: page.fullurl!, title: `${page.title} — Wikipedia` }));
  const memo = [
    "Wikipedia lookup (tertiary background source; verify important claims with a primary source):",
    ...pages.map((page) => `\n${page.title}\nURL: ${page.fullurl}\n${clip(page.extract ?? "No extract available.", 1_200)}`),
  ].join("\n");
  return { memo: clip(memo, WIKIPEDIA_RESULT_CHARACTERS), sources };
}

async function searchBrave(apiKey: string, query: string): Promise<{
  memo: string;
  sources: ResearchSource[];
}> {
  const parameters = new URLSearchParams({ q: query, count: "8", search_lang: "en" });
  const response = await fetch(`https://api.search.brave.com/res/v1/web/search?${parameters}`, {
    headers: {
      "x-subscription-token": apiKey,
      accept: "application/json",
      "accept-encoding": "gzip",
    },
  });
  if (!response.ok) {
    console.error("Brave Search failed", response.status);
    throw new HttpError(502, "The configured general web search provider could not complete this search.");
  }
  const payload = await response.json() as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string; extra_snippets?: string[] }> };
  };
  const results = (payload.web?.results ?? []).filter((result) => result.title && result.url).slice(0, 8);
  if (results.length === 0) {
    return { memo: `Brave Search returned no results for ${JSON.stringify(query)}.`, sources: [] };
  }
  const sources = results.map((result) => ({ url: result.url!, title: result.title! }));
  const memo = [
    `General web results for ${JSON.stringify(query)}:`,
    ...results.map((result, index) => [
      `\n${index + 1}. ${result.title}`,
      `URL: ${result.url}`,
      clip([result.description, ...(result.extra_snippets ?? [])].filter(Boolean).join(" "), 600),
    ].join("\n")),
  ].join("\n");
  return { memo: clip(memo, SEARCH_RESULT_CHARACTERS), sources };
}

async function searchWithOpenAI(
  options: ResearchOptions,
  usage: ResearchUsage,
  safetyIdentifier: string,
  query: string,
): Promise<{ memo: string; sources: ResearchSource[] }> {
  const response = await openAIResponse(options.env.OPENAI_API_KEY!, {
    model: RESEARCH_MODEL,
    instructions: "Use web search once. Return a compact research memo with concrete findings and preserve citations. Do not offer writing or prose for the user's document.",
    input: query,
    reasoning: { effort: "none" },
    max_output_tokens: SEARCH_MAX_OUTPUT_TOKENS,
    max_tool_calls: 1,
    tools: [{ type: "web_search", search_context_size: "low" }],
    tool_choice: { type: "web_search" },
    store: false,
    safety_identifier: safetyIdentifier,
  });
  recordModelUsage(usage, response, options.plan, options.plan.researchTokenUnitScale);
  const calls = (response.output ?? []).filter((item) => item.type === "web_search_call").length;
  if (calls !== 1) {
    throw new HttpError(502, "The general web search did not execute exactly once.");
  }
  const sourceMap = new Map<string, ResearchSource>();
  collectSources(response, sourceMap);
  return {
    memo: clip(responseText(response), SEARCH_RESULT_CHARACTERS),
    sources: [...sourceMap.values()],
  };
}

async function openAIResponse(apiKey: string, body: unknown): Promise<OpenAIResponse> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as OpenAIResponse | null;
  if (!response.ok || !payload) {
    console.error("OpenAI Responses request failed", response.status, response.headers.get("x-request-id"));
    throw new HttpError(502, "The writing assistant could not complete this request.");
  }
  if (payload.error) {
    console.error("OpenAI Responses request returned an error", payload.error.message);
    throw new HttpError(502, "The writing assistant could not complete this request.");
  }
  if (payload.status !== "completed") {
    const reason = payload.incomplete_details?.reason ?? "unknown";
    console.error("OpenAI Responses request did not complete", {
      responseId: payload.id ?? null,
      requestId: response.headers.get("x-request-id"),
      status: payload.status ?? null,
      reason,
      inputTokens: payload.usage?.input_tokens ?? 0,
      outputTokens: payload.usage?.output_tokens ?? 0,
    });
    if (reason === "max_output_tokens") {
      throw new HttpError(502, "The assistant used its response space before it finished. This attempt was not counted; try again.");
    }
    throw new HttpError(502, "The writing assistant stopped before completing its response. This attempt was not counted; try again.");
  }
  return payload;
}

function parseToolCalls(response: OpenAIResponse): ToolCall[] {
  return (response.output ?? []).filter((item) => item.type === "function_call").map((item) => {
    if (item.name !== "search_document" && item.name !== "read_document" &&
      item.name !== "lookup_wikipedia" && item.name !== "search_general_web" &&
      item.name !== "search_openai_web") {
      throw new HttpError(502, "The writing assistant requested an unknown research tool.");
    }
    if (!item.call_id || !item.arguments) {
      throw new HttpError(502, "The writing assistant returned an incomplete research request.");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(item.arguments) as unknown;
    } catch {
      throw new HttpError(502, "The writing assistant returned malformed research arguments.");
    }
    if (item.name === "search_document") {
      if (!isDocumentSearchArguments(parsed)) {
        throw new HttpError(502, "The writing assistant returned invalid document search arguments.");
      }
      return { name: item.name, callId: item.call_id, query: parsed.query.trim() };
    }
    if (item.name === "read_document") {
      if (!isDocumentReadArguments(parsed)) {
        throw new HttpError(502, "The writing assistant returned invalid document read arguments.");
      }
      return { name: item.name, callId: item.call_id, from: parsed.from, to: parsed.to };
    }
    if (!isResearchToolArguments(parsed)) {
      throw new HttpError(502, "The writing assistant returned invalid research arguments.");
    }
    return { name: item.name, callId: item.call_id, query: parsed.query.trim(), purpose: parsed.purpose.trim() };
  });
}

function recordModelUsage(
  usage: ResearchUsage,
  response: OpenAIResponse,
  plan: Plan,
  unitScale: number,
): void {
  const inputTokens = response.usage?.input_tokens ?? 0;
  const outputTokens = response.usage?.output_tokens ?? 0;
  usage.inputTokens += inputTokens;
  usage.outputTokens += outputTokens;
  usage.usedUnits += Math.ceil(
    (inputTokens + outputTokens * plan.outputTokenWeight) * unitScale,
  );
}

function collectSources(response: OpenAIResponse, sources: Map<string, ResearchSource>): void {
  for (const item of response.output ?? []) {
    for (const content of item.content ?? []) {
      for (const annotation of content.annotations ?? []) {
        if (annotation.type !== "url_citation" || !annotation.url) continue;
        sources.set(annotation.url, {
          url: annotation.url,
          title: annotation.title?.trim() || new URL(annotation.url).hostname,
        });
      }
    }
  }
}

async function trackResearchAttempt<T>(
  usage: ResearchUsage,
  provider: ResearchProvider,
  operation: () => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await operation();
    usage.researchAttempts.push({
      provider,
      status: "success",
      latencyMs: Math.max(0, Date.now() - startedAt),
      occurredAt: new Date().toISOString(),
    });
    return result;
  } catch (error) {
    usage.researchAttempts.push({
      provider,
      status: "failure",
      latencyMs: Math.max(0, Date.now() - startedAt),
      occurredAt: new Date().toISOString(),
    });
    throw error;
  }
}

function responseText(response: OpenAIResponse): string {
  let text = "";
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    for (const content of item.content ?? []) {
      if (content.type === "output_text" && content.text) text += content.text;
    }
  }
  if (!text.trim()) throw new HttpError(502, "The writing assistant returned no readable output.");
  return text;
}

function hasRoomForNextWriterTurn(
  options: ResearchOptions,
  usage: ResearchUsage,
  input: unknown[],
  predictedOutput: string,
): boolean {
  const required = estimateAssistantCallUnits(
    options.plan,
    options.instructions,
    [...input, toolOutput("predicted", predictedOutput)],
    options.plan.maxOutputTokens,
    options.plan.assistantTokenUnitScale,
  );
  return usage.usedUnits + required <= options.reservationUnits;
}

export function estimateAssistantCallUnits(
  plan: Plan,
  instructions: string,
  input: unknown,
  maxOutputTokens: number,
  unitScale: number,
): number {
  const bytes = new TextEncoder().encode(`${instructions}\n${JSON.stringify(input)}`).length;
  // Tool schemas, structured-output schemas, and message framing also consume input
  // tokens. The fixed overhead deliberately makes every preflight conservative.
  return Math.ceil((bytes + 8_000 + maxOutputTokens * plan.outputTokenWeight) * unitScale);
}

function approximateSearchesRemaining(
  options: ResearchOptions,
  usage: ResearchUsage,
  paidSearchUnits: number,
): number {
  return Math.max(0, Math.floor((options.reservationUnits - usage.usedUnits) / paidSearchUnits));
}

function ensureRoom(reserved: number, used: number, needed: number, message: string): void {
  if (used + needed > reserved) throw new HttpError(402, message);
}

function requiredBraveKey(env: AppEnv): string {
  if (!env.BRAVE_SEARCH_API_KEY) {
    throw new Error("The assistant requested Brave Search without a configured BRAVE_SEARCH_API_KEY.");
  }
  return env.BRAVE_SEARCH_API_KEY;
}

function toolOutput(callId: string, output: string) {
  return { type: "function_call_output", call_id: callId, output };
}

function gatePrompt(
  writerTask: string,
  call: ExternalResearchCall,
  memos: string[],
  searchesRemaining: number,
): string {
  return [
    `WRITER'S REQUEST:\n${clip(writerTask, 4_000)}`,
    `PROPOSED PAID SEARCH PROVIDER: ${call.name === "search_openai_web" ? "OpenAI web search (last resort, one cent)" : "Brave Search (lower-cost index search)"}`,
    `QUERY:\n${call.query}\nPURPOSE:\n${call.purpose}`,
    `APPROXIMATE PAID SEARCHES AFFORDABLE FROM THE REMAINING ALLOWANCE: ${searchesRemaining}`,
    `PRIOR RESEARCH:\n${clip(memos.join("\n\n"), 5_000) || "None."}`,
  ].join("\n\n");
}

function isResearchToolArguments(value: unknown): value is { query: string; purpose: string } {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { query?: unknown; purpose?: unknown };
  return typeof candidate.query === "string" && candidate.query.trim().length > 0 &&
    candidate.query.length <= 400 && typeof candidate.purpose === "string" &&
    candidate.purpose.trim().length > 0 && candidate.purpose.length <= 600;
}

function isDocumentSearchArguments(value: unknown): value is { query: string } {
  if (!value || typeof value !== "object") return false;
  const query = (value as { query?: unknown }).query;
  return typeof query === "string" && query.trim().length > 0 && query.length <= 400;
}

function isDocumentReadArguments(value: unknown): value is { from: number; to: number } {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { from?: unknown; to?: unknown };
  return Number.isInteger(candidate.from) && Number.isInteger(candidate.to) &&
    Number(candidate.from) >= 0 && Number(candidate.to) > Number(candidate.from);
}

function isGateDecision(value: unknown): value is GateDecision {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { approved?: unknown; reason?: unknown };
  return typeof candidate.approved === "boolean" &&
    typeof candidate.reason === "string" && candidate.reason.trim().length > 0;
}

function clip(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function assistantTools(
  documentToolsEnabled: boolean,
  openAiWebEnabled: boolean,
  braveConfigured: boolean,
) {
  const tools: Array<Record<string, unknown>> = [];
  if (documentToolsEnabled) tools.push({
    type: "function",
    name: "search_document",
    description: "Search the complete current document when only selected excerpts were placed in context. Returns matching passages with exact character offsets. Use this before claiming that text is missing, truncated, inconsistent, or unsupported outside the visible excerpts.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A distinctive phrase or a few terms to locate in the document." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  }, {
    type: "function",
    name: "read_document",
    description: "Read an exact character range from the complete current document. Search first to obtain offsets. Read at most 8,000 characters per call and make additional calls when materially necessary.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        from: { type: "integer", description: "Zero-based inclusive starting character offset." },
        to: { type: "integer", description: "Zero-based exclusive ending character offset, no more than 8,000 characters after from." },
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
  });
  tools.push({
    type: "function",
    name: "lookup_wikipedia",
    description: "Search English Wikipedia for established background facts. Use this free tertiary-source lookup before paid general web search when it is a plausible fit. Do not treat it as sufficient for current, contested, high-stakes, or source-critical claims.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A concise Wikipedia search query." },
        purpose: { type: "string", description: "The factual uncertainty this lookup should resolve." },
      },
      required: ["query", "purpose"],
      additionalProperties: false,
    },
  });
  if (braveConfigured) tools.push({
    type: "function",
    name: "search_general_web",
    description: "Request a lower-cost Brave index search for current, precise, contested, missing, or source-critical information. A separate small model approves or rejects every request. Use after free lookups are unsuitable or insufficient, and before OpenAI web search.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A targeted web search query, at most 50 words." },
        purpose: { type: "string", description: "What this search must establish that existing evidence does not." },
      },
      required: ["query", "purpose"],
      additionalProperties: false,
    },
  });
  if (openAiWebEnabled) tools.push({
    type: "function",
    name: "search_openai_web",
    description: "Request OpenAI's one-cent web search as the last resort when Wikipedia is unsuitable and lower-cost Brave results are unavailable or inadequate. A separate small model approves or rejects every request. Explain exactly what unresolved fact justifies the extra cost.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A targeted web search query, at most 50 words." },
        purpose: { type: "string", description: "What remains unresolved after cheaper research and why OpenAI search is necessary." },
      },
      required: ["query", "purpose"],
      additionalProperties: false,
    },
  });
  return tools;
}

function requiredDocumentText(options: ResearchOptions): string {
  if (options.documentText === null) {
    throw new Error("The assistant requested a document tool without a complete document reader.");
  }
  return options.documentText;
}

export function searchDocument(document: string, query: string): string {
  const normalizedQuery = query.trim().toLocaleLowerCase("en-US");
  if (!normalizedQuery) throw new Error("A document search query cannot be empty.");
  const normalizedDocument = document.toLocaleLowerCase("en-US");
  const needles = [
    normalizedQuery,
    ...normalizedQuery.match(/[\p{L}\p{N}']{3,}/gu) ?? [],
  ].filter((needle, index, all) => all.indexOf(needle) === index);
  const matches: Array<{ at: number; needle: string }> = [];
  for (const needle of needles) {
    let from = 0;
    while (matches.length < 8) {
      const at = normalizedDocument.indexOf(needle, from);
      if (at < 0) break;
      if (!matches.some((match) => Math.abs(match.at - at) < 300)) matches.push({ at, needle });
      from = at + Math.max(1, needle.length);
    }
    if (matches.length >= 8) break;
  }
  if (matches.length === 0) {
    return `No document matches found for ${JSON.stringify(query)}. The complete document has ${document.length.toLocaleString("en-US")} characters.`;
  }
  return [
    `Document search results for ${JSON.stringify(query)} (${document.length.toLocaleString("en-US")} total characters):`,
    ...matches.sort((left, right) => left.at - right.at).slice(0, 6).map((match, index) => {
      const from = Math.max(0, match.at - 450);
      const to = Math.min(document.length, match.at + match.needle.length + 650);
      return `\n[match ${index + 1}; characters ${from}–${to}]\n${document.slice(from, to)}`;
    }),
  ].join("\n");
}

export function readDocument(document: string, requestedFrom: number, requestedTo: number): string {
  if (!Number.isInteger(requestedFrom) || !Number.isInteger(requestedTo) || requestedFrom < 0 || requestedTo <= requestedFrom) {
    throw new Error("A document read range must contain valid integer offsets.");
  }
  if (requestedFrom >= document.length) {
    return `Document read rejected: the starting offset ${requestedFrom} is beyond the ${document.length.toLocaleString("en-US")}-character document.`;
  }
  const from = requestedFrom;
  const to = Math.min(document.length, requestedTo, from + 8_000);
  const shortened = to < requestedTo ? " The requested range was limited to 8,000 characters." : "";
  return `[document characters ${from}–${to} of ${document.length}]${shortened}\n${document.slice(from, to)}`;
}

const SEARCH_GATE_FORMAT = {
  type: "json_schema",
  name: "search_cost_gate",
  strict: true,
  schema: {
    type: "object",
    properties: {
      approved: { type: "boolean" },
      reason: { type: "string" },
    },
    required: ["approved", "reason"],
    additionalProperties: false,
  },
} as const;

const SEARCH_GATE_PROMPT = `You are a narrow cost gate for Human Penned's paid external search tools. Decide only whether the proposed search and provider are necessary. Never answer the writer's question and never write document prose.

Approve when the search addresses a distinct, material factual uncertainty; existing research does not already answer it; a free Wikipedia lookup is unsuitable or insufficient; and the result could change the assistant's feedback. Current, contested, precise, source-critical, and explicit fact-checking needs are strong reasons to approve. A document may contain many distinct facts, and each genuinely necessary query may be approved. Approve OpenAI web search only when a cheaper Brave search is unavailable or its prior results are inadequate.

Reject duplicate, overlapping, vague, speculative, merely interesting, prose-hunting, or low-value searches. When the remaining allowance is tight, approve only claims central to the writer's request. The reason must be one short sentence.`;
