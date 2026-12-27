import OAuthProvider, { AuthorizationError, insufficientScope, type OAuthHelpers, type OAuthResourceContext } from "@cloudflare/workers-oauth-provider";
import { currentUser } from "./auth";
import { HttpError, methodNotAllowed } from "./http";
import { activeReviewDocument, libraryReviewScope, reviewableDocument, reviewScope, type ReviewIdentity } from "./review-access";
import { serveReviewMcp } from "./review-mcp";
import { workspaceForBrowser, workspaceForReviewer } from "./reviewer-workspace";
import type { AppEnv } from "./types";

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
      fetch: (request, env, context) => {
        const { auth, props } = context as OAuthResourceContext<ReviewIdentity>;
        if (!auth.scope.includes(reviewScope)) return insufficientScope(auth, [reviewScope]);
        const { libraryGrantId, ...baseIdentity } = props;
        const identity = auth.scope.includes(libraryReviewScope) ? { ...baseIdentity, libraryGrantId } : baseIdentity;
        return serveReviewMcp(request, workspaceForReviewer(env, identity.userId), identity, context);
      },
    },
    defaultHandler: {
      fetch: (request, env) => authorize(request, env as OAuthEnv),
    },
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    clientIdMetadataDocumentEnabled: true,
    // The client rotates refresh tokens. Each request still checks the current access grant.
    refreshTokenTTL: undefined,
    scopesSupported: [reviewScope, libraryReviewScope],
    requiredScopes: [reviewScope],
    resourceMetadata: { resource: `${origin}/mcp`, resource_name: "Human Penned" },
  });
}

async function authorize(request: Request, env: OAuthEnv): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/authorize") throw new HttpError(404, "Review connection endpoint not found.");
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed(["GET", "POST"]);
  const helpers = env.OAUTH_PROVIDER;
  try {
    const workspace = workspaceForBrowser(request, env);
    const user = await currentUser(request, workspace);
    if (request.method === "POST") {
      if (!user) throw new HttpError(401, "Sign in to approve assistant access.");
      if (request.headers.get("origin") !== url.origin) throw new HttpError(403, "Approve access from Human Penned.");
      const fields = await request.formData();
      const handle = fields.get("handle");
      if (typeof handle !== "string") throw new HttpError(400, "Approval is missing. Restart the connection.");
      if (fields.get("cancel") === "1") {
        const denied = await helpers.denyConsent(request, handle);
        return new Response(null, { status: 303, headers: denied.headers });
      }
      const approved = await helpers.approveConsent(request, handle);
      const reviewsLibrary = fields.get("allow_library") === "1";
      const documentId = fields.get("document");
      let libraryGrantId: string | undefined;
      if (reviewsLibrary) {
        if (!approved.request.scope.includes(libraryReviewScope) || documentId !== null) {
          throw new HttpError(400, "This connection cannot approve feedback on all drafts.");
        }
        libraryGrantId = crypto.randomUUID();
      } else {
        if (typeof documentId !== "string" || !documentId || fields.has("allow_library")) {
          throw new HttpError(400, "Choose a draft before allowing access.");
        }
        await reviewableDocument(workspace, user.id, documentId);
      }
      const client = await helpers.describeConsent(approved.request);
      const label = client.clientName.slice(0, 100);
      // Replace previous grants atomically. Choosing one draft must not keep access to others.
      const upsert = workspace.DB.prepare(`INSERT INTO review_connections (id, user_id, client_id, label, library_grant_id)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, client_id) DO UPDATE SET label = excluded.label,
        library_grant_id = excluded.library_grant_id RETURNING id`)
        .bind(crypto.randomUUID(), user.id, client.clientId, label, libraryGrantId ?? null);
      const byClient = "SELECT id FROM review_connections WHERE user_id = ? AND client_id = ?";
      const statements = [upsert, workspace.DB.prepare(`DELETE FROM review_grants WHERE connection_id = (${byClient})`)
        .bind(user.id, client.clientId)];
      if (documentId !== null) {
        statements.push(workspace.DB.prepare(`INSERT INTO review_grants (connection_id, document_id)
          VALUES ((${byClient}), ?)`).bind(user.id, client.clientId, documentId));
      }
      const [saved] = await workspace.DB.batch<{ id: string }>(statements);
      const connection = saved.results[0];
      if (!connection) throw new Error("The assistant connection was not saved.");
      const result = await helpers.completeAuthorization({
        request: approved.request,
        userId: user.id,
        metadata: { label },
        scope: reviewsLibrary ? [reviewScope, libraryReviewScope] : [reviewScope],
        props: { userId: user.id, connectionId: connection.id, libraryGrantId } satisfies ReviewIdentity,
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
    const { handle, headers } = await helpers.beginConsent(parsed);
    const reviewsLibrary = parsed.scope.includes(libraryReviewScope);
    const drafts = await draftApproval(workspace, user.id);
    const approval = reviewsLibrary ? `<div class="library-approval">
        <p>This assistant can read your drafts and saved changes and leave private comments. Only you can apply its suggestions.</p>
        <p>This covers all current and future drafts you can edit, except archived drafts. You can revoke access in Documents.</p>
        <button class="allow" name="allow_library" value="1">Allow feedback on all my drafts</button>
      </div>
      <div class="single-draft"><h2>Or allow review of one draft</h2>${drafts || "<p>No open drafts yet.</p>"}</div>`
      : `<p>Allow this assistant to read one saved draft and leave suggestions until you disable access in Human Penned. You apply any changes yourself.</p>
      ${drafts ? `<h2>Choose a draft to allow review</h2>${drafts}` : "<p>Open or create a draft in Human Penned before connecting.</p>"}`;
    return consentPage(`<h1>Connect ${html(client.clientName)}</h1>
      <p>Signed in as ${html(user.email)}. The connection returns to ${html(client.redirectHost)}.${client.redirectIsLoopback ? " Only approve if you started this in a trusted app on this device." : ""}</p>
      <form method="post" action="/authorize">
        <input type="hidden" name="handle" value="${html(handle)}">
        ${approval}
        <button class="cancel" name="cancel" value="1">Cancel</button>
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

async function draftApproval(env: AppEnv, userId: string) {
  const { results } = await env.DB.prepare(`SELECT documents.id, documents.title FROM documents
    CROSS JOIN (SELECT ? AS user_id) AS review_connections WHERE ${activeReviewDocument}
    ORDER BY documents.updated_at DESC`).bind(userId).all<{ id: string; title: string }>();
  if (results.length === 0) return "";
  const drafts = results.map(({ id, title }) => {
    const label = html(title.trim() || "Untitled");
    return `<li><button class="draft" name="document" value="${html(id)}" aria-label="Allow review of ${label}">${label}</button></li>`;
  }).join("");
  return `<ul>${drafts}</ul>`;
}

function html(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function consentPage(content: string, headers: Headers, status = 200): Response {
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  // Keep the origin on native form POSTs without sending the authorization URL in Referer.
  headers.set("referrer-policy", "strict-origin");
  headers.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Connect to Human Penned</title><style>
    :root{color-scheme:light dark;font:1.1rem system-ui;line-height:1.55}
    body{margin:0}main{max-width:31rem;margin:clamp(2rem,12vh,7rem) auto;padding:0 1.5rem}
    h1{line-height:1.15;overflow-wrap:anywhere}h2{font-size:1rem;margin:2rem 0 .5rem}
    ul{list-style:none;margin:0 0 1.25rem;padding:0;border-top:1px solid color-mix(in srgb,CanvasText 15%,Canvas)}
    button{background:transparent;color:inherit;font:inherit;cursor:pointer}
    button:focus-visible{outline:2px solid CanvasText;outline-offset:2px}
    .draft{display:block;width:100%;min-height:44px;padding:.65rem .7rem;border:0;border-bottom:1px solid color-mix(in srgb,CanvasText 15%,Canvas);text-align:left;overflow-wrap:anywhere}
    .draft:hover{background:color-mix(in srgb,CanvasText 5%,Canvas)}
    .library-approval{margin-top:1.5rem}.allow{min-height:48px;padding:.65rem 1.1rem;border:1px solid CanvasText;border-radius:24px;background:CanvasText;color:Canvas}
    .single-draft .draft{font-size:.88rem}.single-draft>p{font-size:.88rem}
    .cancel{min-height:44px;padding:.35rem .7rem;border:0;text-decoration:underline;text-underline-offset:.16em}
    </style>
    <main>${content}</main></html>`, { status, headers });
}
