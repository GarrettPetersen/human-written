import {
  authConfigured,
  beginGoogleAuth,
  finishGoogleAuth,
  logout,
  requireUser,
  sessionResponse,
} from "./auth";
import {
  createDocument,
  documentLive,
  documentSharing,
  documentEvents,
  evidencePackage,
  getDocument,
  listDocuments,
  publicSharedDocument,
  publicSharedCard,
  publicSharedPage,
  publicSharedLive,
  publicEvidenceAttestation,
  saveDocument,
  setArchived,
} from "./documents";
import { isReviewProtocolPath, reviewOAuth } from "./review-oauth";
import { libraryReviewAccess, reviewAccess } from "./review-access";
import { issueReviewHandoff, redeemReviewHandoff, reviewHandoffIdentity } from "./review-handoffs";
import { serveReviewCodeMcp, serveReviewMcp } from "./review-mcp";
import { listSuggestions, updateSuggestion } from "./review-suggestions";
import { dashboard } from "./dashboard";
import { HttpError, json, methodNotAllowed } from "./http";
import type { AppEnv } from "./types";
import { productShareCard } from "./share-card";
import { recordCrashReport, updateCrashTelemetryPreference } from "./telemetry";
import { publicInformation } from "./public-information";
import { reviewerLogin, workspaceForBrowser } from "./reviewer-workspace";

export { DocumentRoom } from "./document-room";

async function api(request: Request, env: AppEnv, context: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const information = publicInformation(request, pathname);
  if (information) return information;

  if (pathname === "/share-card.png") {
    return request.method === "GET" || request.method === "HEAD"
      ? productShareCard(request, env)
      : methodNotAllowed(["GET", "HEAD"]);
  }

  const sharedCardMatch = pathname.match(/^\/shared\/([^/]+)\/card\/(\d+)\.png$/);
  if (sharedCardMatch) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return methodNotAllowed(["GET", "HEAD"]);
    }
    return publicSharedCard(
      request,
      env,
      decodeURIComponent(sharedCardMatch[1]),
      Number(sharedCardMatch[2]),
    );
  }

  const sharedPageMatch = pathname.match(/^\/shared\/([^/]+)$/);
  if (sharedPageMatch) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return methodNotAllowed(["GET", "HEAD"]);
    }
    return publicSharedPage(request, env, decodeURIComponent(sharedPageMatch[1]));
  }

  if (!pathname.startsWith("/api/")) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return methodNotAllowed(["GET", "HEAD"]);
    }
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    if (headers.get("content-type")?.startsWith("text/html")) {
      headers.set("cache-control", "no-store");
    }
    return new Response(request.method === "HEAD" ? null : asset.body, {
      status: asset.status,
      statusText: asset.statusText,
      headers,
    });
  }

  if (pathname === "/api/health") return json({ ok: true });
  if (pathname === "/api/config") {
    return json({
      googleAuthConfigured: authConfigured(env),
      googleRedirectUri: `${url.origin}/api/auth/google/callback`,
    });
  }
  if (pathname === "/api/session") {
    return request.method === "GET" ? sessionResponse(request, env) : methodNotAllowed(["GET"]);
  }
  if (pathname === "/api/auth/google/start") {
    return request.method === "GET" ? beginGoogleAuth(request, env) : methodNotAllowed(["GET"]);
  }
  if (pathname === "/api/auth/google/callback") {
    return request.method === "GET" || request.method === "POST"
      ? finishGoogleAuth(request, env)
      : methodNotAllowed(["GET", "POST"]);
  }
  if (pathname === "/api/auth/logout") {
    return request.method === "POST" ? logout(request, env) : methodNotAllowed(["POST"]);
  }

  const sharedMatch = pathname.match(/^\/api\/shared\/([^/]+)(?:\/(live))?$/);
  if (sharedMatch) {
    const token = decodeURIComponent(sharedMatch[1]);
    if (sharedMatch[2] === "live") {
      return request.method === "GET"
        ? publicSharedLive(request, env, token)
        : methodNotAllowed(["GET"]);
    }
    return request.method === "GET"
      ? publicSharedDocument(request, env, token)
      : methodNotAllowed(["GET"]);
  }

  const evidenceAttestationMatch = pathname.match(/^\/api\/evidence\/attestations\/([^/]+)$/);
  if (evidenceAttestationMatch) {
    return request.method === "GET"
      ? publicEvidenceAttestation(env, decodeURIComponent(evidenceAttestationMatch[1]))
      : methodNotAllowed(["GET"]);
  }

  if (pathname === "/api/review/redeem") return redeemReviewHandoff(request, env);

  const user = await requireUser(request, env);
  if (pathname === "/api/telemetry/preference") {
    return request.method === "PATCH"
      ? updateCrashTelemetryPreference(request, env, user)
      : methodNotAllowed(["PATCH"]);
  }
  if (pathname === "/api/telemetry/crashes") {
    return request.method === "POST"
      ? recordCrashReport(request, env, user)
      : methodNotAllowed(["POST"]);
  }
  if (pathname === "/api/dashboard") {
    return request.method === "GET" ? dashboard(env, user) : methodNotAllowed(["GET"]);
  }
  if (pathname === "/api/documents") {
    if (request.method === "GET") return listDocuments(request, env, user);
    if (request.method === "POST") return createDocument(request, env, user);
    return methodNotAllowed(["GET", "POST"]);
  }
  if (pathname === "/api/review-library-access") return libraryReviewAccess(request, env, user.id);

  const suggestionMatch = pathname.match(/^\/api\/documents\/([^/]+)\/feedback(?:\/([^/]+))?$/);
  if (suggestionMatch) {
    const documentId = decodeURIComponent(suggestionMatch[1]);
    if (suggestionMatch[2] === undefined) return request.method === "GET"
      ? listSuggestions(env, user.id, documentId) : methodNotAllowed(["GET"]);
    return request.method === "PATCH" ? updateSuggestion(request, env, user.id, documentId,
      decodeURIComponent(suggestionMatch[2])) : methodNotAllowed(["PATCH"]);
  }

  const reviewAccessMatch = pathname.match(/^\/api\/documents\/([^/]+)\/review-access$/);
  if (reviewAccessMatch) return reviewAccess(request, env, user.id, decodeURIComponent(reviewAccessMatch[1]));
  const reviewHandoffMatch = pathname.match(/^\/api\/documents\/([^/]+)\/review-handoff$/);
  if (reviewHandoffMatch) return issueReviewHandoff(request, env, user.id, decodeURIComponent(reviewHandoffMatch[1]));

  const match = pathname.match(/^\/api\/documents\/([^/]+)(?:\/(archive|events|evidence|sharing|live))?$/);
  if (!match) throw new HttpError(404, "API route not found.");
  const documentId = decodeURIComponent(match[1]);
  const action = match[2];
  if (!action) {
    if (request.method === "GET") return getDocument(env, user, documentId);
    if (request.method === "PATCH") return saveDocument(request, env, user, documentId, context);
    return methodNotAllowed(["GET", "PATCH"]);
  }
  if (action === "archive") {
    return request.method === "POST"
      ? setArchived(request, env, user, documentId)
      : methodNotAllowed(["POST"]);
  }
  if (action === "events") {
    return request.method === "GET"
      ? documentEvents(env, user, documentId)
      : methodNotAllowed(["GET"]);
  }
  if (action === "sharing") {
    return documentSharing(request, env, user, documentId);
  }
  if (action === "live") {
    return request.method === "GET"
      ? documentLive(request, env, user, documentId)
      : methodNotAllowed(["GET"]);
  }
  return request.method === "POST"
    ? evidencePackage(request, env, user, documentId)
    : methodNotAllowed(["POST"]);
}

export default {
  async fetch(request: Request, env: AppEnv, context: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/reviewer-demo") return await reviewerLogin(request, env);
      if (url.pathname === "/mcp/review") return await serveReviewCodeMcp(request, env, context);
      if (url.pathname === "/mcp") {
        const identity = await reviewHandoffIdentity(request, env);
        if (identity) return await serveReviewMcp(request, env, identity, context);
      }
      if (isReviewProtocolPath(url.pathname)) return await reviewOAuth(url.origin).fetch(request, env, context);
      const usesBrowserSession = url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/auth/google/") && url.pathname !== "/api/review/redeem";
      return await api(request, usesBrowserSession ? workspaceForBrowser(request, env) : env, context);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, { status: error.status });
      console.error("Unhandled request error", error);
      return json({ error: "An unexpected server error occurred." }, { status: 500 });
    }
  },
} satisfies ExportedHandler<AppEnv>;
