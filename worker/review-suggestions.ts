import type { AssistantSuggestion, ReviewActivity } from "../src/types";
import { accessibleDocument } from "./documents";
import { HttpError, json, readJson } from "./http";
import type { AppEnv } from "./types";

type SuggestionRow = {
  id: string;
  category: AssistantSuggestion["category"];
  quote: string;
  occurrence: number;
  from_offset: number;
  to_offset: number;
  block_id: string | null;
  context_before: string | null;
  context_after: string | null;
  explanation: string;
  replacement: string | null;
  reviewer: string;
  connection_id: string | null;
  source_url: string | null;
  status: AssistantSuggestion["status"];
  position_x: number | null;
  position_y: number | null;
  collapsed: number;
  created_at: string;
  updated_at: string;
};

export async function listSuggestions(env: AppEnv, userId: string, documentId: string) {
  await requireReviewer(env, userId, documentId);
  const { results } = await env.DB.prepare(`SELECT id, category, quote, occurrence, from_offset, to_offset,
    block_id, context_before, context_after, explanation, replacement, reviewer, connection_id, source_url, status,
    position_x, position_y, collapsed, created_at, updated_at
    FROM review_suggestions WHERE document_id = ? AND user_id = ? AND status = 'open'
    ORDER BY created_at ASC, id ASC`).bind(documentId, userId).all<SuggestionRow>();
  const activity = await env.DB.prepare(`SELECT revision, updated_at AS updatedAt, posted
    FROM review_activity a JOIN review_connections c ON a.connection_id = c.id
    WHERE a.document_id = ? AND c.user_id = ? AND a.updated_at IS NOT NULL
    ORDER BY a.updated_at DESC LIMIT 1`).bind(documentId, userId).first<ReviewActivity>();
  return json({ activity, suggestions: results.map((row): AssistantSuggestion => ({
    id: row.id, category: row.category, quote: row.quote, occurrence: row.occurrence,
    from: row.from_offset, to: row.to_offset, blockId: row.block_id,
    anchor: row.context_before === null || row.context_after === null
      ? null : { before: row.context_before, after: row.context_after },
    explanation: row.explanation, replacement: row.replacement, reviewer: row.reviewer, connectionId: row.connection_id,
    sourceUrl: row.source_url,
    status: row.status, position: row.position_x === null || row.position_y === null
      ? null : { x: row.position_x, y: row.position_y },
    collapsed: row.collapsed === 1, createdAt: row.created_at, updatedAt: row.updated_at,
  })) });
}

export async function updateSuggestion(request: Request, env: AppEnv, userId: string, documentId: string, id: string) {
  await requireReviewer(env, userId, documentId);
  const body = await readJson<{ status?: unknown; collapsed?: unknown; positionX?: unknown; positionY?: unknown } | null>(request);
  if (!body) throw new HttpError(400, "No suggestion changes were supplied.");
  const fields: string[] = [];
  const values: unknown[] = [];
  if (body.status !== undefined) {
    if (body.status !== "dismissed") throw new HttpError(400, "Use the document editor to accept a suggestion.");
    fields.push("status = ?");
    values.push(body.status);
  }
  if (body.collapsed !== undefined) {
    if (typeof body.collapsed !== "boolean") throw new HttpError(400, "Suggestion collapsed state is invalid.");
    fields.push("collapsed = ?");
    values.push(Number(body.collapsed));
  }
  if (body.positionX !== undefined || body.positionY !== undefined) {
    if (!Number.isFinite(body.positionX) || !Number.isFinite(body.positionY)) throw new HttpError(400, "Suggestion position is invalid.");
    fields.push("position_x = ?", "position_y = ?");
    values.push(body.positionX, body.positionY);
  }
  if (!fields.length) throw new HttpError(400, "No suggestion changes were supplied.");
  const result = await env.DB.prepare(`UPDATE review_suggestions SET ${fields.join(", ")}, updated_at = ?
    WHERE id = ? AND document_id = ? AND user_id = ? AND status = 'open'`)
    .bind(...values, new Date().toISOString(), id, documentId, userId).run();
  if (result.meta.changes !== 1) throw new HttpError(409, "This suggestion can no longer be updated.");
  return json({ ok: true });
}

async function requireReviewer(env: AppEnv, userId: string, documentId: string) {
  const document = await accessibleDocument(env, userId, documentId);
  if (document.access_role === "viewer") throw new HttpError(403, "View-only collaborators cannot see draft feedback.");
}
