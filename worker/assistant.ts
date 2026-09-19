import { accessibleDocument } from "./documents";
import {
  assistantFormat,
  ASSISTANT_SYSTEM_PROMPT,
  parseOpenAIResponse,
  type SuggestionCategory,
} from "./assistant-contract";
import { HttpError, json, readJson } from "./http";
import { billingUser, planFor, usageMonth, type Plan } from "./plans";
import {
  estimateAssistantCallUnits,
  runAssistantWithResearch,
  type ResearchAttempt,
  type ResearchUsage,
} from "./research";
import { analyzeEditingEvents, suggestionLimitForInsertedCharacters } from "./assistant-diff";
import { anchorSuggestions } from "./suggestion-anchors";
import { parseStoredThread, storedThreadText } from "./thread-content";
import type { AppEnv, DocumentKind, UserRow } from "./types";

type AssistantBody = {
  prompt?: unknown;
  openAiSearch?: unknown;
  activeContext?: unknown;
};

type ActiveContext = {
  from: number;
  to: number;
  blockId?: string;
};

type MessageRow = {
  id: string;
  role: "user" | "assistant";
  content: string;
  prompt_kind: "prompt" | "editing_pass" | null;
  web_requested: number;
  web_used: number;
  sources: string;
  created_at: string;
};

type SuggestionRow = {
  id: string;
  message_id: string;
  category: SuggestionCategory;
  quote: string;
  occurrence: number;
  from_offset: number;
  to_offset: number;
  explanation: string;
  replacement: string | null;
  status: "open" | "accepted" | "dismissed";
  position_x: number | null;
  position_y: number | null;
  collapsed: number;
  created_at: string;
  updated_at: string;
};

type UsageRow = {
  requests: number;
  web_requests: number;
  used_units: number;
};

const MAX_PROMPT_CHARACTERS = 10_000;
const MAX_CONVERSATION_MESSAGES = 12;
const DEFAULT_SUGGESTION_LIMIT = 6;

export async function assistantState(
  env: AppEnv,
  user: UserRow,
  documentId: string,
): Promise<Response> {
  await accessibleDocument(env, user.id, documentId);
  const [messages, suggestions, account, usage] = await Promise.all([
    env.DB.prepare(
      `SELECT id, role, content, prompt_kind, web_requested, web_used, sources, created_at
       FROM ai_messages WHERE document_id = ? AND user_id = ?
       ORDER BY created_at ASC LIMIT 200`,
    ).bind(documentId, user.id).all<MessageRow>(),
    env.DB.prepare(
      `SELECT id, message_id, category, quote, occurrence, from_offset, to_offset,
              explanation, replacement, status, position_x, position_y, collapsed,
              created_at, updated_at
       FROM ai_suggestions WHERE document_id = ? AND user_id = ?
       ORDER BY created_at ASC`,
    ).bind(documentId, user.id).all<SuggestionRow>(),
    billingUser(env, user.id),
    env.DB.prepare(
      "SELECT requests, web_requests, used_units FROM ai_usage_monthly WHERE user_id = ? AND month = ?",
    ).bind(user.id, usageMonth()).first<UsageRow>(),
  ]);
  const plan = planFor(account);
  return json({
    messages: messages.results.map(publicMessage),
    suggestions: suggestions.results.map(publicSuggestion),
    entitlement: entitlement(plan, usage),
  });
}

export async function askAssistant(
  request: Request,
  env: AppEnv,
  user: UserRow,
  documentId: string,
): Promise<Response> {
  if (!env.OPENAI_API_KEY) {
    throw new HttpError(503, "AI assistance is not configured: OPENAI_API_KEY is missing.");
  }
  const body = await readJson<AssistantBody>(request);
  const prompt = cleanPrompt(body.prompt);
  const openAiSearchRequested = body.openAiSearch === true;
  const activeContext = cleanActiveContext(body.activeContext);
  const document = await accessibleDocument(env, user.id, documentId);
  if (document.access_role === "viewer") {
    throw new HttpError(403, "View-only collaborators cannot run assistant passes.");
  }
  const account = await billingUser(env, user.id);
  const plan = planFor(account);
  let reservedUnits = 0;
  let usageReserved = false;
  const incurredUsage: ResearchUsage = {
    inputTokens: 0,
    outputTokens: 0,
    usedUnits: 0,
    webSearchCalls: 0,
    researchAttempts: [],
  };
  try {
    const previousMessages = await recentMessages(env, user.id, documentId);
    const pass = prompt.length === 0;
    const diff = pass ? await editingDiff(env, user.id, documentId, document.last_event_sequence) : null;
    const suggestionLimit = pass
      ? suggestionLimitForInsertedCharacters(diff?.insertedCharacters ?? 0)
      : DEFAULT_SUGGESTION_LIMIT;
    const documentContext = buildDocumentContext(
      document.kind,
      document.content,
      document.title,
      activeContext,
      prompt || diff?.summary || "",
      plan.maxContextCharacters,
    );
    const conversation = previousMessages.map((message) => ({
      role: message.role,
      content: message.role === "user" && message.prompt_kind === "editing_pass"
        ? "Review my latest changes."
        : message.content,
    }));
    const task = pass ? diff?.summary ?? "Review the saved changes since the previous editing pass." : prompt;
    const researchInput = [
      ...conversation,
      { role: "user", content: `${documentContext.prompt}\n\nWRITER'S REQUEST:\n${task}` },
    ];
    reservedUnits = estimateAssistantCallUnits(
      plan,
      ASSISTANT_SYSTEM_PROMPT,
      researchInput,
      plan.maxOutputTokens,
      plan.assistantTokenUnitScale,
    );
    const reservation = await reserveUsage(
      env,
      user.id,
      plan,
      reservedUnits,
      openAiSearchRequested,
    );
    reservedUnits = reservation.units;
    usageReserved = true;
    const research = await runAssistantWithResearch({
      env,
      plan,
      userId: user.id,
      instructions: ASSISTANT_SYSTEM_PROMPT,
      input: researchInput,
      textFormat: assistantFormat(suggestionLimit),
      writerTask: task,
      reservationUnits: reservation.units,
      openAiWebEnabled: openAiSearchRequested,
      documentText: documentContext.documentText,
      usage: incurredUsage,
    });
    const parsed = parseOpenAIResponse(research.response, suggestionLimit);
    const usedUnits = research.usage.usedUnits;
    const selectedSources = selectSources(parsed.output.sourceUrls, research.sources);
    const now = new Date().toISOString();
    const userMessageId = crypto.randomUUID();
    const assistantMessageId = crypto.randomUUID();
    const anchored = anchorSuggestions(document.kind, document.content, parsed.output.suggestions);
    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO ai_messages (
           id, document_id, user_id, role, content, prompt_kind,
           web_requested, web_used, sources, created_at
         ) VALUES (?, ?, ?, 'user', ?, ?, ?, 0, '[]', ?)`,
      ).bind(
        userMessageId,
        documentId,
        user.id,
        prompt,
        pass ? "editing_pass" : "prompt",
        openAiSearchRequested ? 1 : 0,
        now,
      ),
      env.DB.prepare(
        `INSERT INTO ai_messages (
           id, document_id, user_id, role, content,
           web_requested, web_used, sources, model, response_id,
           input_tokens, output_tokens, created_at
         ) VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        assistantMessageId,
        documentId,
        user.id,
        parsed.output.answer,
        openAiSearchRequested ? 1 : 0,
        researchWasUsed(research.usage) ? 1 : 0,
        JSON.stringify(selectedSources),
        plan.model,
        research.response.id ?? null,
        research.usage.inputTokens,
        research.usage.outputTokens,
        now,
      ),
      env.DB.prepare(
        `UPDATE ai_usage_monthly SET
           input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
           used_units = used_units + ?, reserved_units = MAX(0, reserved_units - ?),
           web_requests = web_requests + ?, updated_at = ?
         WHERE user_id = ? AND month = ?`,
      ).bind(
        research.usage.inputTokens,
        research.usage.outputTokens,
        usedUnits,
        reservedUnits,
        research.usage.webSearchCalls,
        now,
        user.id,
        usageMonth(),
      ),
      ...researchUsageStatements(env, user.id, usageMonth(), research.usage.researchAttempts),
    ];
    for (const suggestion of anchored) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO ai_suggestions (
             id, message_id, document_id, user_id, category, quote, occurrence,
             from_offset, to_offset, explanation, replacement, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          suggestion.id,
          assistantMessageId,
          documentId,
          user.id,
          suggestion.category,
          suggestion.quote,
          suggestion.occurrence,
          suggestion.from,
          suggestion.to,
          suggestion.explanation,
          suggestion.replacement,
          now,
          now,
        ),
      );
    }
    if (pass) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO document_ai_state (document_id, user_id, last_reviewed_sequence, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(document_id, user_id) DO UPDATE SET
             last_reviewed_sequence = excluded.last_reviewed_sequence,
             updated_at = excluded.updated_at`,
        ).bind(documentId, user.id, document.last_event_sequence, now),
      );
    }
    await env.DB.batch(statements);

    const usage = await env.DB.prepare(
      "SELECT requests, web_requests, used_units FROM ai_usage_monthly WHERE user_id = ? AND month = ?",
    ).bind(user.id, usageMonth()).first<UsageRow>();
    return json({
      userMessage: publicMessage({
        id: userMessageId,
        role: "user",
        content: prompt,
        prompt_kind: pass ? "editing_pass" : "prompt",
        web_requested: openAiSearchRequested ? 1 : 0,
        web_used: 0,
        sources: "[]",
        created_at: now,
      }),
      assistantMessage: publicMessage({
        id: assistantMessageId,
        role: "assistant",
        content: parsed.output.answer,
        prompt_kind: null,
        web_requested: openAiSearchRequested ? 1 : 0,
        web_used: researchWasUsed(research.usage) ? 1 : 0,
        sources: JSON.stringify(selectedSources),
        created_at: now,
      }),
      suggestions: anchored.map((suggestion) => publicSuggestion({
        id: suggestion.id,
        message_id: assistantMessageId,
        category: suggestion.category,
        quote: suggestion.quote,
        occurrence: suggestion.occurrence,
        from_offset: suggestion.from,
        to_offset: suggestion.to,
        explanation: suggestion.explanation,
        replacement: suggestion.replacement,
        status: "open",
        position_x: null,
        position_y: null,
        collapsed: 0,
        created_at: now,
        updated_at: now,
      })),
      entitlement: entitlement(plan, usage),
    }, { status: 201 });
  } catch (error) {
    if (usageReserved) {
      if (incurredUsage.usedUnits > 0 || incurredUsage.researchAttempts.length > 0) {
        await settleFailedUsage(env, user.id, reservedUnits, incurredUsage);
      } else {
        await releaseUsage(env, user.id, reservedUnits);
      }
    }
    throw error;
  }
}

export async function updateSuggestion(
  request: Request,
  env: AppEnv,
  user: UserRow,
  documentId: string,
  suggestionId: string,
): Promise<Response> {
  await accessibleDocument(env, user.id, documentId);
  const body = await readJson<{
    status?: unknown;
    positionX?: unknown;
    positionY?: unknown;
    collapsed?: unknown;
  }>(request);
  const fields: string[] = [];
  const values: unknown[] = [];
  if (body.status !== undefined) {
    if (body.status !== "open" && body.status !== "accepted" && body.status !== "dismissed") {
      throw new HttpError(400, "Suggestion status is invalid.");
    }
    fields.push("status = ?");
    values.push(body.status);
  }
  if (body.positionX !== undefined || body.positionY !== undefined) {
    if (!Number.isFinite(body.positionX) || !Number.isFinite(body.positionY)) {
      throw new HttpError(400, "Suggestion position is invalid.");
    }
    fields.push("position_x = ?", "position_y = ?");
    values.push(body.positionX, body.positionY);
  }
  if (body.collapsed !== undefined) {
    if (typeof body.collapsed !== "boolean") {
      throw new HttpError(400, "Suggestion collapsed state is invalid.");
    }
    fields.push("collapsed = ?");
    values.push(body.collapsed ? 1 : 0);
  }
  if (fields.length === 0) throw new HttpError(400, "No suggestion changes were supplied.");
  fields.push("updated_at = ?");
  values.push(new Date().toISOString(), suggestionId, documentId, user.id);
  const result = await env.DB.prepare(
    `UPDATE ai_suggestions SET ${fields.join(", ")}
     WHERE id = ? AND document_id = ? AND user_id = ?`,
  ).bind(...values).run();
  if (result.meta.changes !== 1) throw new HttpError(404, "Suggestion not found.");
  return json({ ok: true });
}

async function reserveUsage(
  env: AppEnv,
  userId: string,
  plan: Plan,
  baseUnits: number,
  openAiSearchRequested: boolean,
): Promise<{ units: number }> {
  const now = new Date().toISOString();
  const month = usageMonth();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO ai_usage_monthly
       (user_id, month, requests, web_requests, input_tokens, output_tokens,
        used_units, reserved_units, updated_at)
     VALUES (?, ?, 0, 0, 0, 0, 0, 0, ?)`,
  ).bind(userId, month, now).run();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const usage = await env.DB.prepare(
      `SELECT requests, web_requests, used_units, reserved_units
       FROM ai_usage_monthly WHERE user_id = ? AND month = ?`,
    ).bind(userId, month).first<UsageRow & { reserved_units: number }>();
    if (!usage) throw new Error("The monthly AI usage row could not be created.");
    const available = Math.max(0, plan.monthlyAiUnits - usage.used_units - usage.reserved_units);
    if (openAiSearchRequested && available < baseUnits + plan.webSearchUnits) {
      throw new HttpError(402, "There is not enough AI allowance left for deep web research. Turn off Deep search or upgrade.");
    }
    // A research turn temporarily reserves the complete remaining allowance. This is a
    // concurrency lock, not a charge: unused units are released after the response.
    // It lets the necessity gate approve as many distinct searches as the real budget supports.
    const reservedUnits = available;
    const result = await env.DB.prepare(
      `UPDATE ai_usage_monthly SET
         requests = requests + 1,
         reserved_units = reserved_units + ?,
         updated_at = ?
       WHERE user_id = ? AND month = ?
         AND used_units + reserved_units + ? <= ?`,
    ).bind(
      reservedUnits,
      now,
      userId,
      month,
      reservedUnits,
      plan.monthlyAiUnits,
    ).run();
    if (result.meta.changes === 1) return { units: reservedUnits };
  }
  throw new HttpError(402, "This month's AI allowance has been used.");
}

async function releaseUsage(env: AppEnv, userId: string, reservedUnits: number): Promise<void> {
  await env.DB.prepare(
    `UPDATE ai_usage_monthly SET
       requests = MAX(0, requests - 1),
       reserved_units = MAX(0, reserved_units - ?),
       updated_at = ?
     WHERE user_id = ? AND month = ?`,
  ).bind(reservedUnits, new Date().toISOString(), userId, usageMonth()).run();
}

async function settleFailedUsage(
  env: AppEnv,
  userId: string,
  reservedUnits: number,
  usage: ResearchUsage,
): Promise<void> {
  const now = new Date().toISOString();
  const month = usageMonth();
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE ai_usage_monthly SET
       input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
       used_units = used_units + ?, reserved_units = MAX(0, reserved_units - ?),
       web_requests = web_requests + ?, updated_at = ?
     WHERE user_id = ? AND month = ?`,
  ).bind(
    usage.inputTokens,
    usage.outputTokens,
    usage.usedUnits,
    reservedUnits,
    usage.webSearchCalls,
    now,
    userId,
    month,
  ), ...researchUsageStatements(env, userId, month, usage.researchAttempts)];
  await env.DB.batch(statements);
}

function researchWasUsed(usage: ResearchUsage): boolean {
  return usage.researchAttempts.some((attempt) => attempt.status === "success");
}

function researchUsageStatements(
  env: AppEnv,
  userId: string,
  month: string,
  attempts: ResearchAttempt[],
): D1PreparedStatement[] {
  const providers = new Map<ResearchAttempt["provider"], ResearchAttempt[]>();
  for (const attempt of attempts) {
    const existing = providers.get(attempt.provider) ?? [];
    existing.push(attempt);
    providers.set(attempt.provider, existing);
  }
  return [...providers.entries()].map(([provider, providerAttempts]) => {
    const successful = providerAttempts.filter((attempt) => attempt.status === "success");
    const failed = providerAttempts.filter((attempt) => attempt.status === "failure");
    const lastSuccessAt = successful.at(-1)?.occurredAt ?? null;
    const lastFailureAt = failed.at(-1)?.occurredAt ?? null;
    const totalLatencyMs = providerAttempts.reduce((sum, attempt) => sum + attempt.latencyMs, 0);
    return env.DB.prepare(
      `INSERT INTO ai_research_usage_monthly (
         user_id, month, provider, calls, successes, failures,
         total_latency_ms, last_success_at, last_failure_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, month, provider) DO UPDATE SET
         calls = calls + excluded.calls,
         successes = successes + excluded.successes,
         failures = failures + excluded.failures,
         total_latency_ms = total_latency_ms + excluded.total_latency_ms,
         last_success_at = COALESCE(excluded.last_success_at, last_success_at),
         last_failure_at = COALESCE(excluded.last_failure_at, last_failure_at)`,
    ).bind(
      userId,
      month,
      provider,
      providerAttempts.length,
      successful.length,
      failed.length,
      totalLatencyMs,
      lastSuccessAt,
      lastFailureAt,
    );
  });
}

async function recentMessages(env: AppEnv, userId: string, documentId: string): Promise<MessageRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, role, content, prompt_kind, web_requested, web_used, sources, created_at
     FROM ai_messages WHERE document_id = ? AND user_id = ?
     ORDER BY created_at DESC LIMIT ?`,
  ).bind(documentId, userId, MAX_CONVERSATION_MESSAGES).all<MessageRow>();
  return result.results.reverse();
}

async function editingDiff(
  env: AppEnv,
  userId: string,
  documentId: string,
  currentSequence: number,
): Promise<{ summary: string; insertedCharacters: number }> {
  const state = await env.DB.prepare(
    "SELECT last_reviewed_sequence FROM document_ai_state WHERE document_id = ? AND user_id = ?",
  ).bind(documentId, userId).first<{ last_reviewed_sequence: number }>();
  const fromSequence = state?.last_reviewed_sequence ?? 0;
  const events = await env.DB.prepare(
    `SELECT sequence, kind, payload FROM document_events
     WHERE document_id = ? AND sequence > ? AND sequence <= ?
     ORDER BY sequence ASC LIMIT 500`,
  ).bind(documentId, fromSequence, currentSequence).all<{
    sequence: number;
    kind: string;
    payload: string;
  }>();
  return analyzeEditingEvents(events.results);
}

function buildDocumentContext(
  kind: DocumentKind,
  content: string,
  title: string,
  active: ActiveContext | null,
  query: string,
  limit: number,
): { prompt: string; documentText: string | null } {
  const plain = kind === "thread" ? storedThreadText(content) : content;
  if (plain.length <= limit) {
    return {
      prompt: `DOCUMENT TITLE: ${title}\nDOCUMENT KIND: ${kind}\nFULL DOCUMENT:\n<document>\n${plain}\n</document>`,
      documentText: null,
    };
  }
  const activeText = active
    ? kind === "document"
      ? content.slice(Math.max(0, active.from - 4_000), Math.min(content.length, active.to + 4_000))
      : activeThreadText(content, active)
    : plain.slice(0, 8_000);
  const excerpts = relevantExcerpts(plain, query, Math.max(4_000, limit - activeText.length - 1_500));
  return {
    prompt: [
    `DOCUMENT TITLE: ${title}`,
    `DOCUMENT KIND: ${kind}`,
    `The document is ${plain.length.toLocaleString()} characters, so context is selected rather than complete. Use search_document and read_document whenever text outside these excerpts could change your conclusion.`,
    "ACTIVE WRITING AREA:",
    `<active>\n${activeText}\n</active>`,
    "GREP-LIKE RELEVANT EXCERPTS:",
    `<excerpts>\n${excerpts}\n</excerpts>`,
    ].join("\n"),
    documentText: plain,
  };
}

function cleanPrompt(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new HttpError(400, "Assistant prompt must be text.");
  if (value.length > MAX_PROMPT_CHARACTERS) {
    throw new HttpError(413, `Assistant prompts may contain at most ${MAX_PROMPT_CHARACTERS.toLocaleString()} characters.`);
  }
  return value.trim();
}

function cleanActiveContext(value: unknown): ActiveContext | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object") throw new HttpError(400, "Active document context is malformed.");
  const candidate = value as Partial<ActiveContext>;
  if (!Number.isInteger(candidate.from) || !Number.isInteger(candidate.to) || candidate.from! < 0 || candidate.to! < candidate.from!) {
    throw new HttpError(400, "Active document context is malformed.");
  }
  if (candidate.blockId !== undefined && typeof candidate.blockId !== "string") {
    throw new HttpError(400, "Active document block is malformed.");
  }
  return { from: candidate.from!, to: candidate.to!, blockId: candidate.blockId };
}

function selectSources(
  selectedUrls: string[],
  available: Array<{ url: string; title: string }>,
): Array<{ url: string; title: string }> {
  const byUrl = new Map(available.map((source) => [source.url, source]));
  const selected: Array<{ url: string; title: string }> = [];
  for (const url of [...new Set(selectedUrls)]) {
    const source = byUrl.get(url);
    if (!source) {
      throw new HttpError(502, "The writing assistant cited a source it did not retrieve.");
    }
    selected.push(source);
  }
  return selected;
}

function publicMessage(row: MessageRow) {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    promptKind: row.prompt_kind,
    webRequested: row.web_requested === 1,
    webUsed: row.web_used === 1,
    sources: JSON.parse(row.sources) as unknown,
    createdAt: row.created_at,
  };
}

function publicSuggestion(row: SuggestionRow) {
  return {
    id: row.id,
    messageId: row.message_id,
    category: row.category,
    quote: row.quote,
    occurrence: row.occurrence,
    from: row.from_offset,
    to: row.to_offset,
    explanation: row.explanation,
    replacement: row.replacement,
    status: row.status,
    position: row.position_x === null || row.position_y === null
      ? null
      : { x: row.position_x, y: row.position_y },
    collapsed: row.collapsed === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function entitlement(plan: Plan, usage: UsageRow | null) {
  return {
    plan: plan.id,
    planName: plan.name,
    usage: {
      usedAiUnits: usage?.used_units ?? 0,
    },
    limits: {
      monthlyAiUnits: plan.monthlyAiUnits,
    },
  };
}

function activeThreadText(content: string, active: ActiveContext): string {
  const blocks = parseStoredThread(content);
  const activeIndex = active.blockId
    ? blocks.findIndex((block) => block.id === active.blockId)
    : -1;
  if (activeIndex < 0) return storedThreadText(content).slice(0, 8_000);
  const block = blocks[activeIndex]!;
  const excerpt = block.text.slice(
    Math.max(0, active.from - 4_000),
    Math.min(block.text.length, active.to + 4_000),
  );
  return `POST ${activeIndex + 1}\n${excerpt}`;
}

function relevantExcerpts(content: string, query: string, limit: number): string {
  const terms = [...new Set(
    query.toLowerCase().match(/[a-z0-9']{4,}/g)?.filter((term) => !STOP_WORDS.has(term)) ?? [],
  )].slice(0, 20);
  const paragraphs = content.split(/\n{2,}/).map((text, index) => ({ text, index }));
  const scored = paragraphs.map((paragraph) => ({
    ...paragraph,
    score: terms.reduce((score, term) => score + occurrences(paragraph.text.toLowerCase(), term), 0),
  })).sort((a, b) => b.score - a.score || a.index - b.index);
  const selected = scored.filter((item) => item.score > 0).slice(0, 12);
  if (selected.length === 0) selected.push(...paragraphs.slice(0, 6).map((item) => ({ ...item, score: 0 })));
  let result = "";
  for (const item of selected.sort((a, b) => a.index - b.index)) {
    const next = `[excerpt ${item.index + 1}]\n${item.text}\n\n`;
    if (result.length + next.length > limit) break;
    result += next;
  }
  return result.trim();
}

function occurrences(content: string, term: string): number {
  let count = 0;
  let from = 0;
  while ((from = content.indexOf(term, from)) >= 0) {
    count += 1;
    from += term.length;
  }
  return count;
}

const STOP_WORDS = new Set([
  "about", "after", "again", "also", "because", "before", "being", "between",
  "could", "document", "from", "have", "into", "latest", "might", "please", "review",
  "should", "since", "their", "there", "these", "they", "this", "those", "through",
  "what", "when", "where", "which", "while", "with", "would", "writer", "writing",
]);
