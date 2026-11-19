import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

const builtWorker = "dist/humanpenned";
const wasmFiles = (await readdir(`${builtWorker}/assets`)).filter((file) => file.endsWith(".wasm"));
const worker = new Miniflare(convertV4MiniflareOptions({
  modules: [{ type: "ESModule", path: resolve(builtWorker, "index.js") },
    ...wasmFiles.map((file) => ({ type: "CompiledWasm", path: resolve(builtWorker, "assets", file) }))],
  modulesRoot: builtWorker,
  compatibilityDate: "2026-08-18",
  compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
  d1Databases: ["DB"],
  kvNamespaces: ["OAUTH_KV"],
  durableObjects: { DOCUMENT_ROOMS: { className: "DocumentRoom", useSQLite: true } },
}));
const origin = "https://humanpenned.test";
const draft = randomUUID();
const another = randomUUID();
const owner = randomUUID();
const viewer = randomUUID();
const session = randomUUID();
const viewerSession = randomUUID();
const initialText = "I will tpye this draft myself.";
const documentUrl = `${origin}/documents/${draft}`;
const now = new Date().toISOString();
const sessions = { owner: `hp_session=${session}`, viewer: `hp_session=${viewerSession}` };
const digest = (value) => createHash("sha256").update(value).digest("base64url");
const call = (path, init) => worker.dispatchFetch(`${origin}${path}`, init);
const jsonHeaders = { "content-type": "application/json" };

async function expectStatus(response, status) {
  if (response.status !== status) throw new Error(`Expected HTTP ${status}, got ${response.status}: ${await response.text()}`);
  return response;
}

try {
  const db = await worker.getD1Database("DB");
  for (const file of (await readdir("migrations")).filter((name) => name.endsWith(".sql")).sort()) {
    const migration = await readFile(`migrations/${file}`, "utf8");
    await db.batch(migration.split(";").map((statement) => statement.trim()).filter(Boolean).map((statement) => db.prepare(statement)));
  }
  for (const [user, cookie] of [[owner, session], [viewer, viewerSession]]) {
    await db.prepare("INSERT INTO users (id, google_sub, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(user, user, `${user}@example.test`, "Test writer", now, now).run();
    await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
      .bind(digest(cookie), user, "2099-01-01T00:00:00.000Z", now).run();
  }
  for (const [index, id] of [draft, another].entries()) {
    await db.prepare(`INSERT INTO documents (id, user_id, kind, title, content, revision, provenance_version, created_at, updated_at)
      VALUES (?, ?, 'document', ?, ?, 2, 2, ?, ?)`)
      .bind(id, owner, index ? "Other private draft" : "Review test", initialText, now, now).run();
  }
  await db.prepare("INSERT INTO document_members (document_id, user_id, role, invited_by, created_at, updated_at) VALUES (?, ?, 'viewer', ?, ?, ?)")
    .bind(draft, viewer, owner, now, now).run();

  const denied = await expectStatus(await call("/mcp", { method: "POST", headers: jsonHeaders }), 401);
  assert.match(denied.headers.get("www-authenticate"), /resource_metadata/);
  const metadataUrl = denied.headers.get("www-authenticate").match(/resource_metadata="([^"]+)"/)[1];
  const metadata = await (await expectStatus(await call(new URL(metadataUrl).pathname), 200)).json();
  assert.equal(metadata.resource, `${origin}/mcp`);
  const issuer = await (await expectStatus(await call("/.well-known/oauth-authorization-server"), 200)).json();
  assert.equal(issuer.client_id_metadata_document_supported, true);

  const redirect = "http://127.0.0.1:4141/callback";
  const client = await (await expectStatus(await call("/oauth/register", {
    method: "POST", headers: jsonHeaders, body: JSON.stringify({ client_name: "Review test client",
      redirect_uris: [redirect], response_types: ["code"], grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none" }),
  }), 201)).json();
  const verifier = randomUUID() + randomUUID();
  const authorization = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, response_type: "code",
    scope: "draft:review", state: "review-test", code_challenge: digest(verifier), code_challenge_method: "S256", resource: `${origin}/mcp` });
  const signIn = await expectStatus(await call(`/authorize?${authorization}`, { redirect: "manual" }), 302);
  assert.match(signIn.headers.get("location"), /\/api\/auth\/google\/start\?return=/);
  const consent = await expectStatus(await call(`/authorize?${authorization}`, { headers: { cookie: sessions.owner } }), 200);
  const form = await consent.text();
  assert.match(form, /Review test client/);
  assert.match(form, new RegExp(draft));
  const handle = form.match(/name="handle" value="([^"]+)"/)[1];
  const approval = await expectStatus(await call("/authorize", {
    method: "POST", redirect: "manual", headers: { origin, cookie: [sessions.owner,
      ...consent.headers.getSetCookie().map((value) => value.split(";")[0])].join("; ") },
    body: new URLSearchParams({ handle, document: draft, decision: "allow" }),
  }), 303);
  const callback = new URL(approval.headers.get("location"));
  assert.equal(callback.searchParams.get("state"), "review-test");
  const token = await (await expectStatus(await call("/oauth/token", {
    method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: callback.searchParams.get("code"),
      code_verifier: verifier, client_id: client.client_id, redirect_uri: redirect, resource: `${origin}/mcp` }),
  }), 200)).json();

  let id = 0;
  async function rpc(method, params, accessToken = token.access_token, endpoint = "/mcp") {
    const response = await expectStatus(await call(endpoint, {
      method: "POST", headers: { ...jsonHeaders, accept: "application/json, text/event-stream",
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}), "MCP-Protocol-Version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    }), 200);
    const envelope = response.headers.get("content-type").includes("text/event-stream")
      ? JSON.parse((await response.text()).match(/^data: (.+)$/m)[1]) : await response.json();
    assert.ok(envelope.result, JSON.stringify(envelope.error));
    return envelope.result;
  }
  const initialization = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Smoke test", version: "1" } });
  assert.match(initialization.instructions, /revise in their own voice/);
  assert.match(initialization.instructions, /identify_reviewer/);
  const catalog = await rpc("tools/list", {});
  assert.deepEqual(catalog.tools.map(({ name }) => name).sort(), ["identify_reviewer", "post_feedback", "read_changes", "read_document", "search_document"]);
  assert.equal(catalog.tools.find(({ name }) => name === "read_document").inputSchema.properties.access_token, undefined);
  const tool = (name, args = {}) => rpc("tools/call", { name, arguments: { document_url: documentUrl, ...args } });
  const accessPath = `/api/documents/${draft}/review-access`;
  async function readAccess() {
    return (await (await expectStatus(await call(accessPath, { headers: { cookie: sessions.owner } }), 200)).json()).connections;
  }
  const [connection] = await readAccess();
  const authorConnectionId = connection.id;
  assert.deepEqual(connection, { id: authorConnectionId, label: "Review test client", clientLabel: "Review test client", allowed: true, oneClick: false });
  assert.ok((await tool("identify_reviewer", { document_url: `${origin}/documents/${another}`, display_name: "Other bot" })).isError);
  assert.ok((await tool("identify_reviewer", { display_name: " \n " })).isError);
  assert.ok((await tool("identify_reviewer", { display_name: "Review\nBot" })).isError);
  const displayName = "Test bot — 編集";
  const identified = await tool("identify_reviewer", { display_name: `  ${displayName}  ` });
  assert.deepEqual(identified.structuredContent, { display_name: displayName, connector_name: "Review test client" });
  assert.deepEqual(await readAccess(), [{ ...connection, label: displayName }]);
  const read = await tool("read_document");
  assert.equal(read.structuredContent.text, initialText);
  assert.ok((await tool("read_document", { document_url: `${origin}/documents/${another}` })).isError);
  assert.ok((await tool("read_document", { document_url: `https://another.test/documents/${draft}` })).isError);
  assert.equal((await tool("search_document", { query: "tpye" })).structuredContent.matches[0].from, 7);
  assert.equal((await tool("read_changes")).structuredContent.first_review, true);

  const editorSocket = (await expectStatus(await call(`/api/documents/${draft}/live`, {
    headers: { cookie: sessions.owner, upgrade: "websocket" },
  }), 101)).webSocket;
  editorSocket.accept();
  const live = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Feedback did not reach the open editor.")), 3000);
    editorSocket.addEventListener("message", (event) => { clearTimeout(timer); resolve(JSON.parse(event.data)); }, { once: true });
  });
  const suggestion = { category: "typo", quote: "tpye", from: 7, explanation: "Correct the transposed letters.", replacement: "type" };
  assert.ok((await tool("post_feedback", { revision: 1, suggestions: [suggestion] })).isError);
  assert.ok((await tool("post_feedback", { revision: 2, suggestions: [{ ...suggestion, replacement: "write the entire thing" }] })).isError);
  const posted = await tool("post_feedback", { revision: 2, suggestions: [suggestion] });
  assert.equal(posted.structuredContent?.posted, 1, JSON.stringify(posted));
  assert.equal((await live).type, "feedback");
  assert.equal((await tool("post_feedback", { revision: 2, suggestions: [suggestion] })).structuredContent.already_posted, true);
  const newName = "Test bot renamed";
  assert.equal((await tool("identify_reviewer", { display_name: newName })).structuredContent.display_name, newName);
  const feedbackPath = `/api/documents/${draft}/feedback`;
  const feedback = await (await expectStatus(await call(feedbackPath, { headers: { cookie: sessions.owner } }), 200)).json();
  assert.equal(feedback.suggestions.length, 1);
  assert.equal(feedback.suggestions[0].replacement, "type");
  assert.equal(feedback.suggestions[0].reviewer, displayName);
  assert.equal(feedback.suggestions[0].connectionId, authorConnectionId);
  await expectStatus(await call(feedbackPath, { headers: { cookie: sessions.viewer } }), 403);
  assert.equal((await tool("read_document")).structuredContent.text, initialText);

  const acceptance = { id: randomUUID(), kind: "ai", at: now, changes: [{ from: 7, to: 11, inserted: "type", removed: "tpye" }],
    detail: { operation: "accepted-suggestion", suggestionId: feedback.suggestions[0].id } };
  const save = await (await expectStatus(await call(`/api/documents/${draft}`, {
    method: "PATCH", headers: { ...jsonHeaders, cookie: sessions.owner }, body: JSON.stringify({ revision: 2,
      title: "Review test", content: initialText.replace("tpye", "type"), events: [acceptance] }),
  }), 200)).json();
  assert.equal(save.document.pastedRanges[0].sourceKind, "ai");
  assert.equal((await db.prepare("SELECT status FROM review_suggestions").first()).status, "accepted");
  assert.match((await tool("read_changes")).structuredContent.changes, /inserted 4 characters "type"/);
  const reread = await tool("read_document");
  assert.equal(reread.structuredContent.text, initialText.replace("tpye", "type"));
  assert.equal((await tool("post_feedback", { revision: reread.structuredContent.revision, suggestions: [] })).structuredContent.posted, 0);

  const duplicateLabelId = randomUUID();
  await db.prepare("INSERT INTO review_connections (id, user_id, client_id, label, reviewer_name) VALUES (?, ?, ?, ?, ?)")
    .bind(duplicateLabelId, owner, randomUUID(), "Review test client", newName).run();
  const connections = await readAccess();
  assert.deepEqual(connections.find(({ id }) => id === authorConnectionId), { ...connection, label: newName });
  assert.equal(connections.find(({ id }) => id === duplicateLabelId).allowed, false);
  async function setAccess(id, allowed, connectionId = authorConnectionId) {
    const response = await expectStatus(await call(`/api/documents/${id}/review-access`, {
      method: "PATCH", headers: { ...jsonHeaders, cookie: sessions.owner, origin },
      body: JSON.stringify({ connectionId, allowed }),
    }), 200);
    const { connections } = await response.json();
    assert.equal(connections.find(({ id }) => id === connectionId).allowed, allowed);
    return connections;
  }
  await setAccess(draft, true, duplicateLabelId);
  await setAccess(another, true);
  const otherUrl = `${origin}/documents/${another}`;
  assert.equal((await tool("read_document", { document_url: otherUrl })).structuredContent.title, "Other private draft");
  const afterDisable = await setAccess(draft, false);
  assert.equal(afterDisable.find(({ id }) => id === duplicateLabelId).allowed, true);
  assert.ok((await tool("identify_reviewer", { display_name: "Revoked bot" })).isError);
  assert.ok((await tool("read_document")).isError);
  assert.ok((await tool("post_feedback", { revision: reread.structuredContent.revision, suggestions: [] })).isError);
  assert.equal((await tool("read_document", { document_url: otherUrl })).structuredContent.title, "Other private draft");

  const issue = (cookie = sessions.owner, callerOrigin = origin) => call(`/api/documents/${draft}/review-handoff`, {
    method: "POST", headers: { cookie, origin: callerOrigin },
  });
  const redeem = (code) => call("/api/review/redeem", {
    method: "POST", headers: jsonHeaders, body: JSON.stringify({ code }),
  });
  await expectStatus(await issue(""), 401);
  await expectStatus(await issue(sessions.viewer), 403);
  await expectStatus(await issue(sessions.owner, "https://another.test"), 403);
  await expectStatus(await redeem("a".repeat(1024)), 413);
  const expired = await (await expectStatus(await issue(), 200)).json();
  await db.prepare("UPDATE review_handoffs SET expires_at = 0 WHERE code_hash = ?").bind(digest(expired.code)).run();
  await expectStatus(await redeem(expired.code), 403);
  const active = await expectStatus(await issue(), 200);
  assert.equal(active.headers.get("cache-control"), "no-store");
  const { code } = await active.json();
  assert.equal((await readAccess()).length, 2);
  const claims = await Promise.all([redeem(code), redeem(code)]);
  assert.deepEqual(claims.map(({ status }) => status).sort(), [200, 403]);
  const claimResponse = claims.find(({ status }) => status === 200);
  assert.equal(claimResponse.headers.get("cache-control"), "no-store");
  const grant = await claimResponse.json();
  assert.equal(grant.document_url, documentUrl);
  assert.equal(grant.mcp_url, `${origin}/mcp`);
  const handoffTool = (name, args = {}) => rpc("tools/call", { name, arguments: { document_url: documentUrl, ...args } }, grant.access_token);
  const handoffDocument = await handoffTool("read_document");
  assert.equal(handoffDocument.structuredContent.text, initialText.replace("tpye", "type"));
  assert.ok((await handoffTool("read_document", { document_url: otherUrl })).isError);
  const name = "My writing Bot";
  assert.equal((await handoffTool("identify_reviewer", { display_name: name })).structuredContent.display_name, name);
  const handoffConnection = (await readAccess()).find(({ label }) => label === name);
  assert.equal(handoffConnection.allowed, true);
  assert.equal(handoffConnection.oneClick, true);
  await expectStatus(await call(`/api/documents/${another}/review-access`, {
    method: "PATCH", headers: { ...jsonHeaders, cookie: sessions.owner, origin },
    body: JSON.stringify({ connectionId: handoffConnection.id, allowed: true }),
  }), 404);
  await db.prepare("UPDATE review_handoffs SET expires_at = 0 WHERE code_hash = ?").bind(digest(code)).run();
  const handoffFeedback = await handoffTool("post_feedback", { revision: handoffDocument.structuredContent.revision,
    suggestions: [{ category: "clarity", quote: "this draft", explanation: "Identify the specific draft." }] });
  assert.equal(handoffFeedback.structuredContent?.posted, 1, JSON.stringify(handoffFeedback));
  await setAccess(draft, false, handoffConnection.id);
  await expectStatus(await call(accessPath, {
    method: "PATCH", headers: { ...jsonHeaders, cookie: sessions.owner, origin },
    body: JSON.stringify({ connectionId: handoffConnection.id, allowed: true }),
  }), 409);
  await expectStatus(await call("/mcp", {
    method: "POST", headers: { ...jsonHeaders, authorization: `Bearer ${grant.access_token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  }), 401);

  const connector = (method, params) => rpc(method, params, null, "/mcp/review");
  const connectorTool = (name, args) => connector("tools/call", { name, arguments: args });
  const connectorInit = await connector("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Connector test", version: "1" } });
  assert.match(connectorInit.instructions, /redeem_review_code/);
  const connectorTools = (await connector("tools/list", {})).tools;
  assert.ok(connectorTools.some(({ name }) => name === "redeem_review_code"));
  for (const { inputSchema } of connectorTools.filter(({ name }) => name !== "redeem_review_code")) {
    assert.ok(inputSchema.required.includes("access_token"));
  }
  assert.ok((await connectorTool("read_document", { document_url: documentUrl })).isError);
  assert.ok((await connectorTool("redeem_review_code", { code })).isError);
  const connectorCode = (await (await expectStatus(await issue(), 200)).json()).code;
  const connectorCredentials = (await connectorTool("redeem_review_code", { code: connectorCode })).structuredContent;
  assert.equal(connectorCredentials.document_url, documentUrl);
  await expectStatus(await redeem(connectorCode), 403);
  const connectorDraft = { document_url: documentUrl, access_token: connectorCredentials.access_token };
  assert.ok((await connectorTool("read_document", { ...connectorDraft, document_url: otherUrl })).isError);
  const connectorRead = (await connectorTool("read_document", connectorDraft)).structuredContent;
  assert.equal(connectorRead.text, initialText.replace("tpye", "type"));
  assert.equal((await connectorTool("identify_reviewer", { ...connectorDraft, display_name: "Web connector" })).structuredContent.display_name, "Web connector");
  const connectorPost = await connectorTool("post_feedback", { ...connectorDraft, revision: connectorRead.revision,
    suggestions: [{ category: "clarity", quote: "myself", explanation: "Check whether this emphasis is needed." }] });
  assert.equal(connectorPost.structuredContent?.posted, 1, JSON.stringify(connectorPost));
  const webConnection = (await readAccess()).find(({ label }) => label === "Web connector");
  await setAccess(draft, false, webConnection.id);
  assert.ok((await connectorTool("read_document", connectorDraft)).isError);
  editorSocket.close();
  console.log("Passed OAuth, HTTP and connector review-code redemption, draft isolation, feedback, AI provenance, follow-ups and revocation checks.");
} finally {
  await worker.dispose();
}
