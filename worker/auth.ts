import { randomToken, sha256 } from "./crypto";
import { HttpError, json } from "./http";
import type { AppEnv, UserRow } from "./types";

const SESSION_COOKIE = "hp_session";
const STATE_COOKIE = "hp_oauth_state";
const SESSION_DAYS = 30;

type GoogleUserInfo = {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
};

function requiredGoogleConfig(env: AppEnv): {
  clientId: string;
  clientSecret: string;
} {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new HttpError(
      503,
      "Google sign-in is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as Worker secrets.",
    );
  }
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
}

function cookieValue(request: Request, name: string): string | null {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");
    if (separator === -1) continue;
    if (cookie.slice(0, separator).trim() === name) {
      return decodeURIComponent(cookie.slice(separator + 1).trim());
    }
  }
  return null;
}

function cookie(
  name: string,
  value: string,
  request: Request,
  maxAgeSeconds: number,
): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export async function beginGoogleAuth(request: Request, env: AppEnv): Promise<Response> {
  const { clientId } = requiredGoogleConfig(env);
  const state = randomToken();
  const verifier = randomToken(48);
  const challenge = await sha256(verifier);
  const requestUrl = new URL(request.url);
  const { origin } = requestUrl;
  const returnPath = requestUrl.searchParams.get("return");
  if (returnPath !== null && (!returnPath.startsWith("/authorize?") || /[\r\n]/u.test(returnPath) || returnPath.length > 8192)) {
    throw new HttpError(400, "The sign-in destination is invalid.");
  }
  const redirectUri = `${origin}/api/auth/google/callback`;
  const now = new Date();
  const expires = new Date(now.getTime() + 10 * 60 * 1000);

  await env.DB.prepare(
    "INSERT INTO oauth_states (state, verifier, redirect_uri, expires_at, created_at, return_path) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(state, verifier, redirectUri, expires.toISOString(), now.toISOString(), returnPath)
    .run();

  const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorization.searchParams.set("client_id", clientId);
  authorization.searchParams.set("redirect_uri", redirectUri);
  authorization.searchParams.set("response_type", "code");
  authorization.searchParams.set("scope", "openid email profile");
  authorization.searchParams.set("state", state);
  authorization.searchParams.set("code_challenge", challenge);
  authorization.searchParams.set("code_challenge_method", "S256");
  authorization.searchParams.set("access_type", "online");
  authorization.searchParams.set("prompt", "select_account");

  return new Response(null, {
    status: 302,
    headers: {
      location: authorization.toString(),
      "set-cookie": cookie(STATE_COOKIE, state, request, 10 * 60),
      "cache-control": "no-store",
    },
  });
}

export async function finishGoogleAuth(request: Request, env: AppEnv): Promise<Response> {
  const { clientId, clientSecret } = requiredGoogleConfig(env);
  const url = new URL(request.url);
  const params =
    request.method === "POST"
      ? new URLSearchParams(await request.text())
      : url.searchParams;
  const state = params.get("state");
  const code = params.get("code");
  const stateCookie = cookieValue(request, STATE_COOKIE);

  if (!state || !code || !stateCookie || state !== stateCookie) {
    throw new HttpError(400, "The Google sign-in state is missing or invalid.");
  }

  const stored = await env.DB.prepare(
    "SELECT verifier, redirect_uri, expires_at, return_path FROM oauth_states WHERE state = ?",
  )
    .bind(state)
    .first<{ verifier: string; redirect_uri: string; expires_at: string; return_path: string | null }>();

  if (!stored || stored.expires_at <= new Date().toISOString()) {
    throw new HttpError(400, "The Google sign-in attempt has expired.");
  }

  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run();

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: stored.verifier,
      grant_type: "authorization_code",
      redirect_uri: stored.redirect_uri,
    }),
  });
  if (!tokenResponse.ok) {
    console.error("Google token exchange failed", tokenResponse.status);
    throw new HttpError(502, "Google could not complete sign-in.");
  }

  const token = (await tokenResponse.json()) as { access_token?: string };
  if (!token.access_token) throw new HttpError(502, "Google did not return an access token.");

  const userInfoResponse = await fetch(
    "https://openidconnect.googleapis.com/v1/userinfo",
    { headers: { authorization: `Bearer ${token.access_token}` } },
  );
  if (!userInfoResponse.ok) {
    console.error("Google userinfo request failed", userInfoResponse.status);
    throw new HttpError(502, "Google could not provide the signed-in profile.");
  }
  const profile = (await userInfoResponse.json()) as GoogleUserInfo;
  if (!profile.sub || !profile.email || profile.email_verified === false) {
    throw new HttpError(403, "A verified Google email address is required.");
  }

  const now = new Date();
  const existing = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?")
    .bind(profile.sub)
    .first<{ id: string }>();
  const userId = existing?.id ?? crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, name, avatar_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(google_sub) DO UPDATE SET
       email = excluded.email,
       name = excluded.name,
       avatar_url = excluded.avatar_url,
       updated_at = excluded.updated_at`,
  )
    .bind(
      userId,
      profile.sub,
      profile.email,
      profile.name || profile.email.split("@")[0],
      profile.picture ?? null,
      now.toISOString(),
      now.toISOString(),
    )
    .run();

  const normalizedEmail = profile.email.trim().toLowerCase();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO document_members (
         document_id, user_id, role, invited_by, created_at, updated_at
       )
       SELECT document_id, ?, role, invited_by, created_at, ?
       FROM document_invitations
       WHERE email = ? COLLATE NOCASE
       ON CONFLICT(document_id, user_id) DO UPDATE SET
         role = excluded.role,
         invited_by = excluded.invited_by,
         updated_at = excluded.updated_at`,
    ).bind(userId, now.toISOString(), normalizedEmail),
    env.DB.prepare(
      "DELETE FROM document_invitations WHERE email = ? COLLATE NOCASE",
    ).bind(normalizedEmail),
  ]);

  const headers = await issueSession(request, env, userId, `${url.origin}${stored.return_path ?? "/documents"}`);
  headers.append("set-cookie", cookie(STATE_COOKIE, "", request, 0));
  return new Response(null, { status: 302, headers });
}

export async function issueSession(request: Request, env: AppEnv, userId: string, location: string, sessionToken = randomToken()): Promise<Headers> {
  const now = new Date();
  const sessionHash = await sha256(sessionToken);
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    ).bind(sessionHash, userId, expires.toISOString(), now.toISOString()),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now.toISOString()),
    env.DB.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(now.toISOString()),
  ]);

  const headers = new Headers({
    location,
    "cache-control": "no-store",
  });
  headers.append(
    "set-cookie",
    cookie(SESSION_COOKIE, sessionToken, request, SESSION_DAYS * 24 * 60 * 60),
  );
  return headers;
}

export function readSessionToken(request: Request): string | null {
  return cookieValue(request, SESSION_COOKIE);
}

export async function currentUser(request: Request, env: AppEnv): Promise<UserRow | null> {
  const token = readSessionToken(request);
  if (!token) return null;
  const tokenHash = await sha256(token);
  return env.DB.prepare(
    `SELECT users.id, users.google_sub, users.email, users.name, users.avatar_url, users.is_admin,
            users.crash_telemetry_enabled
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
  )
    .bind(tokenHash, new Date().toISOString())
    .first<UserRow>();
}

export async function requireUser(request: Request, env: AppEnv): Promise<UserRow> {
  const user = await currentUser(request, env);
  if (!user) throw new HttpError(401, "Sign in to continue.");
  return user;
}

export async function sessionResponse(request: Request, env: AppEnv): Promise<Response> {
  const user = await currentUser(request, env);
  return json({
    user: user ? {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar_url: user.avatar_url,
      isAdmin: user.is_admin === 1,
      crashTelemetryEnabled: user.crash_telemetry_enabled === 1,
      crashTelemetryDecided: user.crash_telemetry_enabled !== null,
    } : null,
  });
}

export async function logout(request: Request, env: AppEnv): Promise<Response> {
  const token = readSessionToken(request);
  if (token) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
      .bind(await sha256(token))
      .run();
  }
  return json(
    { ok: true },
    { headers: { "set-cookie": cookie(SESSION_COOKIE, "", request, 0) } },
  );
}

export function authConfigured(env: AppEnv): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}
