import { accessibleDocument } from "./documents";
import { HttpError, json, methodNotAllowed, readJson } from "./http";
import type { AppEnv } from "./types";

export type ReviewIdentity = { userId: string; connectionId: string };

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

export async function reviewAccess(request: Request, env: AppEnv, userId: string, documentId: string) {
  await reviewableDocument(env, userId, documentId);
  if (request.method === "PATCH") {
    if (request.headers.get("origin") !== new URL(request.url).origin) {
      throw new HttpError(403, "Change assistant access from Human Penned.");
    }
    const body = await readJson<{ connectionId?: unknown; allowed?: unknown } | null>(request);
    if (typeof body?.connectionId !== "string" || typeof body.allowed !== "boolean") {
      throw new HttpError(400, "Choose a connected assistant and an access setting.");
    }
    const owned = await env.DB.prepare("SELECT id FROM review_connections WHERE id = ? AND user_id = ?")
      .bind(body.connectionId, userId).first();
    if (!owned) throw new HttpError(404, "Assistant connection not found.");
    if (body.allowed) {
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
    review_grants.document_id IS NOT NULL AS allowed
    FROM review_connections LEFT JOIN review_grants ON review_grants.connection_id = review_connections.id
      AND review_grants.document_id = ?
    WHERE user_id = ? ORDER BY label, review_connections.id`).bind(documentId, userId)
    .all<{ id: string; label: string; client_label: string; allowed: number }>();
  return json({ connections: results.map(({ id, label, client_label, allowed }) =>
    ({ id, label, clientLabel: client_label, allowed: allowed === 1 })) });
}
