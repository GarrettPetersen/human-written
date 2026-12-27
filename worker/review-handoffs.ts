import { terminalReviewCredentialPath } from "../src/lib/reviewHandoff";
import { randomToken, sha256 } from "./crypto";
import { HttpError, json, methodNotAllowed, readJson } from "./http";
import { activeReviewDocument, reviewableDocument, requireReviewOrigin, type ReviewIdentity } from "./review-access";
import { isDirectoryReviewer, reviewerWorkspace } from "./reviewer-workspace";
import type { AppEnv } from "./types";

const codeLifetime = 15 * 60 * 1000;
const tokenPrefix = "hp_review_";
// Code redemption has no browser session. Include the workspace in the hashed
// credential so changing the marker cannot transfer a grant across databases.
const demoMarker = "demo.";
const secretPattern = /^[A-Za-z0-9_-]{43}$/u;
export const maxReviewCodeLength = demoMarker.length + 43;
export const maxReviewTokenLength = tokenPrefix.length + maxReviewCodeLength;

function handoffCredential(env: AppEnv, secret: unknown, prefix = "") {
  if (typeof secret !== "string" || !secret.startsWith(prefix)) return null;
  const value = secret.slice(prefix.length);
  const demo = value.startsWith(demoMarker);
  if (!secretPattern.test(demo ? value.slice(demoMarker.length) : value)) return null;
  return { secret, workspace: demo ? reviewerWorkspace(env) : env, marker: demo ? demoMarker : "" };
}

const credentialUsage = `Keep this access_token private and reuse it for this draft on follow-ups until the writer revokes access. If using a shell, save it at ${terminalReviewCredentialPath} with owner-only permissions before the command exits.`;

export async function issueReviewHandoff(request: Request, env: AppEnv, userId: string, documentId: string) {
  if (request.method !== "POST") return methodNotAllowed(["POST"]);
  requireReviewOrigin(request);
  await reviewableDocument(env, userId, documentId);
  const code = (isDirectoryReviewer(userId) ? demoMarker : "") + randomToken();
  const now = Date.now();
  const expiresAt = now + codeLifetime;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM review_handoffs WHERE connection_id IS NULL AND expires_at <= ?").bind(now),
    env.DB.prepare("INSERT INTO review_handoffs (code_hash, user_id, document_id, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256(code), userId, documentId, expiresAt),
  ]);
  return json({ code, validForMs: codeLifetime });
}

export async function redeemReviewHandoff(request: Request, env: AppEnv) {
  if (request.method !== "POST") return methodNotAllowed(["POST"]);
  const body = await readJson<{ code?: unknown } | null>(request, 1024);
  const credentials = await redeemReviewCode(env, body?.code, new URL(request.url).origin);
  return json({ ...credentials, token_type: "Bearer", mcp_url: new URL("/mcp", request.url).href });
}

export async function redeemReviewCode(root: AppEnv, code: unknown, origin: string) {
  const credential = handoffCredential(root, code);
  if (!credential) throw new HttpError(400, "A valid review code is required.");
  const { workspace: env, marker } = credential;
  const codeHash = await sha256(credential.secret);
  const token = tokenPrefix + marker + randomToken();
  const connectionId = crypto.randomUUID();
  const [, claim] = await env.DB.batch<{ document_id: string }>([
    env.DB.prepare(`INSERT INTO review_connections (id, user_id, client_id, label)
      SELECT ?, review_connections.user_id, ?, 'Assistant'
      FROM review_handoffs AS review_connections JOIN documents ON documents.id = review_connections.document_id
      WHERE code_hash = ? AND connection_id IS NULL AND expires_at > ? AND ${activeReviewDocument}`)
      .bind(connectionId, `handoff:${connectionId}`, codeHash, Date.now()),
    env.DB.prepare(`UPDATE review_handoffs SET connection_id = ?, token_hash = ?
      WHERE code_hash = ? AND EXISTS (SELECT 1 FROM review_connections WHERE id = ?) RETURNING document_id`)
      .bind(connectionId, await sha256(token), codeHash, connectionId),
    env.DB.prepare(`INSERT INTO review_grants (connection_id, document_id)
      SELECT connection_id, document_id FROM review_handoffs WHERE code_hash = ? AND connection_id = ?`)
      .bind(codeHash, connectionId),
  ]);
  const claimed = claim.results[0];
  if (!claimed) {
    const redeemed = await env.DB.prepare(`SELECT g.connection_id IS NOT NULL AS allowed
      FROM review_handoffs h LEFT JOIN review_grants g ON g.connection_id = h.connection_id AND g.document_id = h.document_id
      WHERE h.code_hash = ? AND h.connection_id IS NOT NULL`).bind(codeHash).first<{ allowed: number }>();
    if (redeemed?.allowed) {
      throw new HttpError(409, `This review code was already redeemed. Reuse the original access_token from ${terminalReviewCredentialPath} or the prior tool result. Ask for a new review request only if you no longer have that token.`);
    }
    if (redeemed) throw new HttpError(403, "The writer disabled this review connection.");
    throw new HttpError(403, "This review code is invalid, expired, or has lost draft access. Open a new review request in Human Penned.");
  }
  return {
    access_token: token,
    document_url: new URL(`/documents/${encodeURIComponent(claimed.document_id)}`, origin).href,
    instructions: credentialUsage,
  };
}

export async function reviewHandoffIdentity(request: Request, env: AppEnv): Promise<ReviewIdentity | null> {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith(`Bearer ${tokenPrefix}`)) return null;
  return identityForReviewToken(env, authorization.slice(7));
}

export async function identityForReviewToken(root: AppEnv, token: unknown): Promise<ReviewIdentity> {
  const credential = handoffCredential(root, token, tokenPrefix);
  if (!credential) {
    throw new HttpError(401, "Use the access token returned by redeem_review_code.");
  }
  const grant = await credential.workspace.DB.prepare(`SELECT h.user_id, h.document_id, h.connection_id
    FROM review_handoffs h JOIN review_grants g ON g.connection_id = h.connection_id AND g.document_id = h.document_id
    WHERE h.token_hash = ?`).bind(await sha256(credential.secret))
    .first<{ user_id: string; connection_id: string; document_id: string }>();
  if (!grant) throw new HttpError(401, "This review credential has no active draft access.");
  return { userId: grant.user_id, connectionId: grant.connection_id, documentId: grant.document_id };
}
