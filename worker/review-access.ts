import { accessibleDocument } from "./documents";
import { HttpError, json, methodNotAllowed, readJson } from "./http";
import type { AppEnv } from "./types";

export type ReviewIdentity = { userId: string; connectionId: string; documentId?: string };
export const reviewScope = "draft:review";

export const activeReviewDocument = `documents.archived_at IS NULL AND (
  documents.user_id = review_connections.user_id OR EXISTS (
    SELECT 1 FROM document_members WHERE document_members.document_id = documents.id
      AND document_members.user_id = review_connections.user_id AND document_members.role = 'editor'
  )
)`;

export const reviewDisplayName = "COALESCE(review_connections.reviewer_name, review_connections.label)";

export const grantedDocument = `FROM review_grants
  JOIN review_connections ON review_connections.id = review_grants.connection_id
  JOIN documents ON documents.id = review_grants.document_id
  WHERE review_grants.connection_id = ? AND review_connections.user_id = ? AND documents.id = ?
    AND ${activeReviewDocument}`;

export async function reviewableDocument(env: AppEnv, userId: string, documentId: string) {
  const document = await accessibleDocument(env, userId, documentId);
  if (document.access_role === "viewer" || document.archived_at !== null) {
    throw new HttpError(403, "Only editors of an open draft can grant assistant access.");
  }
  return document;
}

export function requireReviewOrigin(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    throw new HttpError(403, "Change assistant access from Human Penned.");
  }
}

export async function reviewAccess(request: Request, env: AppEnv, userId: string, documentId: string) {
  await reviewableDocument(env, userId, documentId);
  if (request.method === "PATCH") {
    requireReviewOrigin(request);
    const body = await readJson<{ connectionId?: unknown; allowed?: unknown } | null>(request);
    if (typeof body?.connectionId !== "string" || typeof body.allowed !== "boolean") {
      throw new HttpError(400, "Choose a connected assistant and an access setting.");
    }
    const owned = await env.DB.prepare(`SELECT c.id, h.connection_id IS NOT NULL AS one_click
      FROM review_connections c LEFT JOIN review_handoffs h ON h.connection_id = c.id
      WHERE c.id = ? AND c.user_id = ? AND (h.document_id IS NULL OR h.document_id = ?)`)
      .bind(body.connectionId, userId, documentId).first<{ id: string; one_click: number }>();
    if (!owned) throw new HttpError(404, "Assistant connection not found.");
    if (body.allowed) {
      if (owned.one_click === 1) throw new HttpError(409, "Open a new review request to grant this assistant access again.");
      await env.DB.prepare(`INSERT INTO review_grants (connection_id, document_id)
        SELECT review_connections.id, documents.id FROM review_connections CROSS JOIN documents
        WHERE review_connections.id = ? AND review_connections.user_id = ? AND documents.id = ?
          AND ${activeReviewDocument} ON CONFLICT DO NOTHING`)
        .bind(body.connectionId, userId, documentId).run();
    } else {
      await env.DB.prepare("DELETE FROM review_grants WHERE connection_id = ? AND document_id = ?")
        .bind(body.connectionId, documentId).run();
    }
  } else if (request.method !== "GET") {
    return methodNotAllowed(["GET", "PATCH"]);
  }

  const { results } = await env.DB.prepare(`SELECT review_connections.id, ${reviewDisplayName} AS label,
    review_connections.label AS client_label,
    review_handoffs.connection_id IS NOT NULL AS one_click,
    review_grants.document_id IS NOT NULL AS allowed
    FROM review_connections LEFT JOIN review_grants ON review_grants.connection_id = review_connections.id
      AND review_grants.document_id = ?
    LEFT JOIN review_handoffs ON review_handoffs.connection_id = review_connections.id
    WHERE review_connections.user_id = ? AND (review_handoffs.document_id IS NULL OR review_handoffs.document_id = ?)
    ORDER BY label, review_connections.id`).bind(documentId, userId, documentId)
    .all<{ id: string; label: string; client_label: string; allowed: number; one_click: number }>();
  return json({ connections: results.map(({ id, label, client_label, allowed, one_click }) =>
    ({ id, label, clientLabel: client_label, allowed: allowed === 1, oneClick: one_click === 1 })) });
}
