import OAuthProvider, { AuthorizationError, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { currentUser } from "./auth";
import { HttpError, methodNotAllowed } from "./http";
import { activeReviewDocument, reviewableDocument, type ReviewIdentity } from "./review-access";
import { serveReviewMcp } from "./review-mcp";
import type { AppEnv } from "./types";

const scope = "draft:review";
type OAuthEnv = AppEnv & { OAUTH_PROVIDER: OAuthHelpers };

export function isReviewProtocolPath(pathname: string): boolean {
  return pathname === "/mcp" || pathname === "/authorize" || pathname.startsWith("/oauth/") ||
    pathname === "/.well-known/oauth-protected-resource" || pathname === "/.well-known/oauth-protected-resource/mcp" ||
    pathname === "/.well-known/oauth-authorization-server" || pathname === "/.well-known/openid-configuration";
}

export function reviewOAuth(origin: string) {
  return new OAuthProvider<AppEnv>({
    apiRoute: "/mcp",
    apiHandler: {
      fetch: (request, env, context) => serveReviewMcp(request, env, (context as ExecutionContext<ReviewIdentity>).props, context),
    },
    defaultHandler: {
      fetch: (request, env) => authorize(request, env as OAuthEnv),
    },
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [scope],
    requiredScopes: [scope],
    resourceMetadata: { resource: `${origin}/mcp`, resource_name: "Human Penned" },
  });
}

async function authorize(request: Request, env: OAuthEnv): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/authorize") throw new HttpError(404, "Review connection endpoint not found.");
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed(["GET", "POST"]);
  const helpers = env.OAUTH_PROVIDER;
  try {
    const user = await currentUser(request, env);
    if (request.method === "POST") {
      if (!user) throw new HttpError(401, "Sign in to approve assistant access.");
      if (request.headers.get("origin") !== url.origin) throw new HttpError(403, "Approve access from Human Penned.");
      const fields = await request.formData();
      const handle = fields.get("handle");
      if (typeof handle !== "string") throw new HttpError(400, "Approval is missing. Restart the connection.");
      if (fields.get("decision") === "deny") {
        const denied = await helpers.denyConsent(request, handle);
        return new Response(null, { status: 303, headers: denied.headers });
      }
      const documentId = fields.get("document");
      if (fields.get("decision") !== "allow" || typeof documentId !== "string" || !documentId) {
        throw new HttpError(400, "Choose a draft before allowing access.");
      }
      await reviewableDocument(env, user.id, documentId);
      const approved = await helpers.approveConsent(request, handle, { scope: [scope] });
      const client = await helpers.describeConsent(approved.request);
      const label = client.clientName.slice(0, 100);
      const connection = await env.DB.prepare(`INSERT INTO review_connections (id, user_id, client_id, label)
        VALUES (?, ?, ?, ?) ON CONFLICT (user_id, client_id) DO UPDATE SET label = excluded.label RETURNING id`)
        .bind(crypto.randomUUID(), user.id, client.clientId, label).first<{ id: string }>();
      if (!connection) throw new Error("The assistant connection was not saved.");
      await env.DB.prepare(`INSERT INTO review_grants (connection_id, document_id) VALUES (?, ?)
        ON CONFLICT DO NOTHING`).bind(connection.id, documentId).run();
      const result = await helpers.completeAuthorization({
        request: approved.request,
        userId: user.id,
        metadata: { label },
        scope: [scope],
        props: { userId: user.id, connectionId: connection.id } satisfies ReviewIdentity,
      });
      approved.headers.set("location", result.redirectTo);
      return new Response(null, { status: 303, headers: approved.headers });
    }

    const parsed = await helpers.parseAuthRequest(request);
    if (!user) {
      const signIn = new URL("/api/auth/google/start", url);
      signIn.searchParams.set("return", `${url.pathname}${url.search}`);
      return Response.redirect(signIn, 302);
    }
    const client = await helpers.describeConsent(parsed);
    const documents = await env.DB.prepare(`SELECT documents.id, documents.title FROM documents
      CROSS JOIN (SELECT ? AS user_id) AS review_connections WHERE ${activeReviewDocument}
      ORDER BY documents.updated_at DESC`).bind(user.id).all<{ id: string; title: string }>();
    const { handle, headers } = await helpers.beginConsent(parsed);
    const options = documents.results.map(({ id, title }) =>
      `<option value="${html(id)}">${html(title)}</option>`).join("");
    return consentPage(`<h1>Connect ${html(client.clientName)}</h1>
      <p>Allow this assistant to read one saved draft and leave suggestions until you disable access in Human Penned. You apply any changes yourself.</p>
      <p>Signed in as ${html(user.email)}. The connection returns to ${html(client.redirectHost)}.${client.redirectIsLoopback ? " Only approve if you started this in a trusted app on this device." : ""}</p>
      <form method="post" action="/authorize">
        <input type="hidden" name="handle" value="${html(handle)}">
        ${options ? `<label>Draft<select name="document"><option value="">Choose a draft</option>${options}</select></label>` : "<p>Open or create a draft in Human Penned before connecting.</p>"}
        <div><button name="decision" value="deny">Cancel</button>${options ? '<button name="decision" value="allow">Allow review</button>' : ""}</div>
      </form>`, headers);
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError || error instanceof HttpError) {
      const status = error instanceof HttpError ? error.status : 400;
      return consentPage(`<h1>Couldn’t connect</h1><p>${html(error.message)}</p><p>Restart the connection from your assistant.</p>`, new Headers(), status);
    }
    throw error;
  }
}

function html(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function consentPage(content: string, headers: Headers, status = 200): Response {
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("referrer-policy", "no-referrer");
  headers.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Connect to Human Penned</title><style>
    :root{color-scheme:light dark;font:1.1rem system-ui;line-height:1.55}body{margin:0}main{max-width:31rem;margin:12vh auto;padding:0 1.5rem}h1{line-height:1.15}label,select{display:block}select{width:100%;margin:.4rem 0 1.25rem}button,select{font:inherit;padding:.35rem .6rem}form div{display:flex;gap:.5rem}</style>
    <main>${content}</main></html>`, { status, headers });
}
