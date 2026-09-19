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
import { askAssistant, assistantState, updateSuggestion } from "./assistant";
import { billingStatus, createCheckout, createPortal, stripeWebhook } from "./billing";
import { dashboard } from "./dashboard";
import { HttpError, json, methodNotAllowed } from "./http";
import type { AppEnv } from "./types";
import { productShareCard } from "./share-card";
import { recordCrashReport, updateCrashTelemetryPreference } from "./telemetry";

export { DocumentRoom } from "./document-room";

async function api(request: Request, env: AppEnv, context: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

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
  if (pathname === "/api/stripe/webhook") {
    return request.method === "POST" ? stripeWebhook(request, env) : methodNotAllowed(["POST"]);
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
  if (pathname === "/api/billing") {
    return request.method === "GET" ? billingStatus(env, user) : methodNotAllowed(["GET"]);
  }
  if (pathname === "/api/billing/checkout") {
    return request.method === "POST" ? createCheckout(request, env, user) : methodNotAllowed(["POST"]);
  }
  if (pathname === "/api/billing/portal") {
    return request.method === "POST" ? createPortal(request, env, user) : methodNotAllowed(["POST"]);
  }
  if (pathname === "/api/documents") {
    if (request.method === "GET") return listDocuments(request, env, user);
    if (request.method === "POST") return createDocument(request, env, user);
    return methodNotAllowed(["GET", "POST"]);
  }

  const suggestionMatch = pathname.match(/^\/api\/documents\/([^/]+)\/assistant\/suggestions\/([^/]+)$/);
  if (suggestionMatch) {
    return request.method === "PATCH"
      ? updateSuggestion(
          request,
          env,
          user,
          decodeURIComponent(suggestionMatch[1]),
          decodeURIComponent(suggestionMatch[2]),
        )
      : methodNotAllowed(["PATCH"]);
  }

  const assistantMatch = pathname.match(/^\/api\/documents\/([^/]+)\/assistant$/);
  if (assistantMatch) {
    const documentId = decodeURIComponent(assistantMatch[1]);
    if (request.method === "GET") return assistantState(env, user, documentId);
    if (request.method === "POST") return askAssistant(request, env, user, documentId);
    return methodNotAllowed(["GET", "POST"]);
  }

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
      return await api(request, env, context);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, { status: error.status });
      console.error("Unhandled request error", error);
      return json({ error: "An unexpected server error occurred." }, { status: 500 });
    }
  },
} satisfies ExportedHandler<AppEnv>;
