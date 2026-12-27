import { timingSafeEqual } from "node:crypto";
import { issueSession, readSessionToken } from "./auth";
import { randomToken, sha256 } from "./crypto";
import { HttpError, methodNotAllowed } from "./http";
import type { AppEnv } from "./types";

const reviewerId = "003e03cc-2139-4ee2-be7c-c9d165a046a1";
const reviewerName = "openai-reviewer";
const reviewerTokenPrefix = "reviewer.";
const encoder = new TextEncoder();
const hashPattern = /^[A-Za-z0-9_-]{43}$/u;
const fixtures = [
  {
    id: "bb4661d2-6b9f-449a-a6f9-6b8e2a6ef33f",
    title: "The lighthouse",
    content: "# The lighthouse\n\nI will tpye this draft myself.\n\n## The approach\n\nWe waited for the spring tide before walking out to the lighthouse. The keeper put the chart next to the lamp. It had fallen the night before.",
  },
  {
    id: "96e572c7-c946-490e-a008-09c94f12bc08",
    title: "Unapproved notes",
    content: "# Unapproved notes\n\nThe pier closes when the fog rolls in.",
  },
];

export function reviewerWorkspace(env: AppEnv): AppEnv {
  if (!env.REVIEWER_DB || !hashPattern.test(env.REVIEWER_PASSWORD_HASH ?? "")) {
    throw new HttpError(404, "Reviewer workspace is unavailable.");
  }
  return { ...env, DB: env.REVIEWER_DB };
}

export function workspaceForBrowser(request: Request, env: AppEnv): AppEnv {
  return readSessionToken(request)?.startsWith(reviewerTokenPrefix) ? reviewerWorkspace(env) : env;
}

export function isDirectoryReviewer(userId: string) {
  return userId === reviewerId;
}

export function workspaceForReviewer(env: AppEnv, userId: string): AppEnv {
  return isDirectoryReviewer(userId) ? reviewerWorkspace(env) : env;
}

export async function reviewerLogin(request: Request, env: AppEnv): Promise<Response> {
  const workspace = reviewerWorkspace(env);
  if (request.method === "GET") return loginPage();
  if (request.method !== "POST") return methodNotAllowed(["GET", "POST"]);
  const { origin } = new URL(request.url);
  if (request.headers.get("origin") !== origin) throw new HttpError(403, "Sign in from Human Penned.");
  if ((request.headers.get("content-type") ?? "").split(";", 1)[0] !== "application/x-www-form-urlencoded") {
    throw new HttpError(415, "Expected a sign-in form.");
  }
  if (!request.body) return loginPage("Enter your reviewer username and password.", 401);
  let size = 0;
  const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > 1024) throw new HttpError(413, "Sign-in form is too large.");
      controller.enqueue(chunk);
    },
  }));
  const fields = new URLSearchParams(await new Response(bounded).text());
  const password = fields.get("password") ?? "";
  const submittedHash = encoder.encode(await sha256(password));
  const expectedHash = encoder.encode(workspace.REVIEWER_PASSWORD_HASH);
  if (!timingSafeEqual(submittedHash, expectedHash) || fields.get("username") !== reviewerName) {
    return loginPage("That reviewer username or password did not match.", 401);
  }

  const now = new Date().toISOString();
  await workspace.DB.batch([
    workspace.DB.prepare(`INSERT INTO users (id, google_sub, email, name, created_at, updated_at, crash_telemetry_enabled)
      VALUES (?, 'directory-reviewer', 'reviewer@humanpenned.invalid', 'Directory reviewer', ?, ?, 0)
      ON CONFLICT(id) DO NOTHING`).bind(reviewerId, now, now),
    ...fixtures.map(({ id, title, content }) => workspace.DB.prepare(`INSERT INTO documents
      (id, user_id, title, kind, content, provenance_version, created_at, updated_at)
      VALUES (?, ?, ?, 'document', ?, 2, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(id, reviewerId, title, content, now, now)),
  ]);
  const headers = await issueSession(request, workspace, reviewerId, `${origin}/documents`, `${reviewerTokenPrefix}${randomToken()}`);
  return new Response(null, { status: 303, headers });
}

function loginPage(error?: string, status = 200): Response {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Reviewer sign-in | Human Penned</title><link rel="icon" href="/brand/favicon.svg">
  <style>:root{color-scheme:light dark;font:1rem/1.5 system-ui}main{max-width:25rem;margin:clamp(2rem,12vh,7rem) auto;padding:0 1.5rem}h1{line-height:1.15}label{display:block;margin:0 0 .9rem}input{display:block;box-sizing:border-box;width:100%;margin-top:.25rem}input,button{font:inherit;min-height:44px;padding:.4rem .65rem}button{cursor:pointer}</style>
  <main><h1>Reviewer sign-in</h1><p>Sign in to test Human Penned with sample drafts.</p>
    ${error ? `<p role="alert">${error}</p>` : ""}
    <form action="/reviewer-demo" method="post">
      <label>Username<input name="username" autocomplete="username" maxlength="100" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" maxlength="120" required></label>
      <button>Sign in</button>
    </form>
  </main></html>`, { status, headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "strict-origin",
    "x-robots-tag": "noindex, nofollow",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  } });
}
