import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

const builtWorker = "dist/humanpenned";
const reviewerPassword = randomBytes(32).toString("base64url");
const digest = (value) => createHash("sha256").update(value).digest("base64url");
const wasmFiles = (await readdir(`${builtWorker}/assets`)).filter((file) => file.endsWith(".wasm"));
const worker = new Miniflare(convertV4MiniflareOptions({
  modules: [{ type: "ESModule", path: resolve(builtWorker, "index.js") },
    ...wasmFiles.map((file) => ({ type: "CompiledWasm", path: resolve(builtWorker, "assets", file) }))],
  modulesRoot: builtWorker,
  compatibilityDate: "2026-08-18",
  compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
  d1Databases: ["DB", "REVIEWER_DB"],
  bindings: { REVIEWER_PASSWORD_HASH: digest(reviewerPassword) },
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
const call = (path, init) => worker.dispatchFetch(`${origin}${path}`, init);
const jsonHeaders = { "content-type": "application/json" };

async function expectStatus(response, status) {
  if (response.status !== status) throw new Error(`Expected HTTP ${status}, got ${response.status}: ${await response.text()}`);
  return response;
}

try {
  const db = await worker.getD1Database("DB");
  const reviewDb = await worker.getD1Database("REVIEWER_DB");
  for (const file of (await readdir("migrations")).filter((name) => name.endsWith(".sql")).sort()) {
    const migration = await readFile(`migrations/${file}`, "utf8");
    const statements = migration.split(";").map((statement) => statement.trim()).filter(Boolean);
    await Promise.all([db, reviewDb].map((database) => database.batch(statements.map((statement) => database.prepare(statement)))));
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
  assert.ok(issuer.scopes_supported.includes("draft:review-all"));

  const redirect = "http://127.0.0.1:4141/callback";
  const register = async (name) => (await expectStatus(await call("/oauth/register", {
    method: "POST", headers: jsonHeaders, body: JSON.stringify({ client_name: name,
      redirect_uris: [redirect], response_types: ["code"], grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none" }),
  }), 201)).json();
  const client = await register("Review test client");
  function authorizationPath(verifier, oauthClient = client, scope = "draft:review") {
    const parameters = new URLSearchParams({ client_id: oauthClient.client_id, redirect_uri: redirect, response_type: "code",
      scope, state: "review-test", code_challenge: digest(verifier), code_challenge_method: "S256", resource: `${origin}/mcp` });
    return `/authorize?${parameters}`;
  }
  const signIn = await expectStatus(await call(authorizationPath(randomUUID() + randomUUID()), { redirect: "manual" }), 302);
  assert.match(signIn.headers.get("location"), /\/api\/auth\/google\/start\?return=/);
  async function startConsent(cookie, oauthClient = client, scope) {
    const verifier = randomUUID() + randomUUID();
    const consent = await expectStatus(await call(authorizationPath(verifier, oauthClient, scope), { headers: { cookie } }), 200);
    assert.equal(consent.headers.get("referrer-policy"), "strict-origin");
    const form = await consent.text();
    const handle = form.match(/name="handle" value="([^"]+)"/)[1];
    const consentCookies = [cookie, ...consent.headers.getSetCookie().map((value) => value.split(";")[0])].join("; ");
    const approve = (fields, source = origin) => call("/authorize", {
      method: "POST", redirect: "manual", headers: { origin: source, cookie: consentCookies },
      body: new URLSearchParams({ handle, ...fields }),
    });
    async function exchange(fields) {
      const approval = await expectStatus(await approve(fields), 303);
      const callback = new URL(approval.headers.get("location"));
      assert.equal(callback.searchParams.get("state"), "review-test");
      return (await expectStatus(await call("/oauth/token", {
        method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: callback.searchParams.get("code"),
          code_verifier: verifier, client_id: oauthClient.client_id, redirect_uri: redirect, resource: `${origin}/mcp` }),
      }), 200)).json();
    }
    return { form, approve, exchange };
  }
  async function authorizeDraft(cookie, document, allowedTitle, hiddenTitle) {
    const { form, approve, exchange } = await startConsent(cookie);
    assert.match(form, /Review test client/);
    assert.ok(form.includes(`name="document" value="${document}" aria-label="Allow review of ${allowedTitle}"`));
    assert.ok(!form.includes(`aria-label="Allow review of ${hiddenTitle}"`));
    await expectStatus(await approve({ document }, "null"), 403);
    return exchange({ document });
  }
  let token = await authorizeDraft(sessions.owner, draft, "Review test", "The lighthouse");

  await expectStatus(await call("/reviewer-demo"), 200);
  const demoLogin = (password) => call("/reviewer-demo", {
    method: "POST", redirect: "manual", headers: { origin },
    body: new URLSearchParams({ username: "openai-reviewer", password }),
  });
  await expectStatus(await demoLogin("invalid password"), 401);
  const demoSession = await expectStatus(await demoLogin(reviewerPassword), 303);
  const demoCookie = demoSession.headers.getSetCookie()[0].split(";")[0];
  const demoRequest = (path) => call(path, { headers: { cookie: demoCookie } });
  const demoAccount = await (await expectStatus(await demoRequest("/api/session"), 200)).json();
  assert.equal(demoAccount.user.isAdmin, false);
  const { documents: demoDocuments } = await (await expectStatus(await demoRequest("/api/documents"), 200)).json();
  assert.deepEqual(demoDocuments.map(({ title }) => title).sort(), ["The lighthouse", "Unapproved notes"]);
  const demoDraft = demoDocuments.find(({ title }) => title === "The lighthouse").id;
  await expectStatus(await demoRequest(`/api/documents/${draft}`), 404);
  await expectStatus(await call(`/api/documents/${demoDraft}`, { headers: { cookie: sessions.owner } }), 404);
  const demoToken = await authorizeDraft(demoCookie, demoDraft, "The lighthouse", "Review test");

  let id = 0;
  async function rpc(method, params, accessToken = token.access_token, endpoint = "/mcp", protocol = "2025-11-25") {
    const protocolHeaders = { "MCP-Protocol-Version": protocol };
    if (protocol === "2026-07-28") {
      protocolHeaders["Mcp-Method"] = method;
      params = { ...params, _meta: {
        "io.modelcontextprotocol/protocolVersion": protocol,
        "io.modelcontextprotocol/clientInfo": { name: "Review scanner test", version: "1.0.0" },
        "io.modelcontextprotocol/clientCapabilities": {},
      } };
    }
    const response = await expectStatus(await call(endpoint, {
      method: "POST", headers: { ...jsonHeaders, accept: "application/json, text/event-stream",
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}), ...protocolHeaders },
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
  const discover = await rpc("server/discover", {}, token.access_token, "/mcp", "2026-07-28");
  assert.ok(discover.supportedVersions.includes("2026-07-28"));
  assert.ok(discover.capabilities.tools);
  const modernCatalog = await rpc("tools/list", {}, token.access_token, "/mcp", "2026-07-28");
  assert.deepEqual(modernCatalog.tools, catalog.tools);
  for (const entry of catalog.tools) {
    assert.ok(entry.title);
    assert.deepEqual(entry._meta?.securitySchemes, [{ type: "oauth2", scopes: ["draft:review"] }]);
    assert.equal(typeof entry.annotations.readOnlyHint, "boolean");
    assert.equal(typeof entry.annotations.destructiveHint, "boolean");
    assert.equal(entry.annotations.openWorldHint, false);
  }
  assert.equal(catalog.tools.find(({ name }) => name === "read_document").inputSchema.properties.access_token, undefined);
  assert.equal(catalog.tools.find(({ name }) => name === "identify_reviewer").inputSchema.properties.display_name.pattern, undefined);
  const tool = (name, args = {}) => rpc("tools/call", { name, arguments: { document_url: documentUrl, ...args } });
  const demoUrl = `${origin}/documents/${demoDraft}`;
  const readAsDemo = (document_url) => rpc("tools/call", { name: "read_document", arguments: { document_url } }, demoToken.access_token);
  assert.match((await readAsDemo(demoUrl)).structuredContent.text, /tpye/);
  assert.ok((await readAsDemo(documentUrl)).isError);
  assert.ok((await readAsDemo(`${origin}/documents/${demoDocuments.find(({ title }) => title === "Unapproved notes").id}`)).isError);
  assert.ok((await tool("read_document", { document_url: demoUrl })).isError);
  const accessPath = `/api/documents/${draft}/review-access`;
  async function readAccess() {
    return (await (await expectStatus(await call(accessPath, { headers: { cookie: sessions.owner } }), 200)).json()).connections;
  }
  const [connection] = await readAccess();
  const authorConnectionId = connection.id;
  assert.deepEqual(connection, { id: authorConnectionId, label: "Review test client", clientLabel: "Review test client", allowed: true, oneClick: false, reviewsLibrary: false });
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

  assert.ok(token.refresh_token);
  const renewed = await (await expectStatus(await call("/oauth/token", {
    method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token,
      client_id: client.client_id, resource: `${origin}/mcp` }),
  }), 200)).json();
  assert.notEqual(renewed.access_token, token.access_token);
  token = renewed;
  assert.equal((await tool("read_document")).structuredContent.text, initialText);
  assert.ok((await tool("read_document", { document_url: `${origin}/documents/${another}` })).isError);

  const editorSocket = (await expectStatus(await call(`/api/documents/${draft}/live`, {
    headers: { cookie: sessions.owner, upgrade: "websocket" },
  }), 101)).webSocket;
  editorSocket.accept();
  const nextNotice = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Feedback did not reach the open editor.")), 3000);
    editorSocket.addEventListener("message", (event) => { clearTimeout(timer); resolve(JSON.parse(event.data)); }, { once: true });
  });
  const started = nextNotice();
  await tool("read_changes");
  const progress = await started;
  assert.equal(progress.type, "reviewing");
  assert.equal(progress.revision, 2);
  const live = nextNotice();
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
  assert.equal(feedback.activity.posted, 1);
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
  const emptyNotice = nextNotice();
  assert.equal((await tool("post_feedback", { revision: reread.structuredContent.revision, suggestions: [] })).structuredContent.posted, 0);
  assert.equal((await emptyNotice).type, "feedback");

  const completed = await (await call(feedbackPath, { headers: { cookie: sessions.owner } })).json();
  assert.equal(completed.activity.posted, 0);
  assert.equal(completed.activity.revision, reread.structuredContent.revision);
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

  const issue = (cookie = sessions.owner, callerOrigin = origin, document = draft) => call(`/api/documents/${document}/review-handoff`, {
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
  assert.deepEqual(claims.map(({ status }) => status).sort(), [200, 409]);
  const claimResponse = claims.find(({ status }) => status === 200);
  assert.equal(claimResponse.headers.get("cache-control"), "no-store");
  const grant = await claimResponse.json();
  assert.equal(grant.document_url, documentUrl);
  assert.equal(grant.mcp_url, `${origin}/mcp`);
  assert.match(grant.instructions, /reuse it for this draft on follow-ups/);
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
  assert.equal((await handoffTool("post_feedback", { revision: handoffDocument.structuredContent.revision, suggestions: [] })).structuredContent.posted, 0);
  await db.prepare("UPDATE review_handoffs SET expires_at = 0 WHERE code_hash = ?").bind(digest(code)).run();
  const repeatClaim = await expectStatus(await redeem(code), 409);
  const repeatError = await repeatClaim.json();
  assert.deepEqual(Object.keys(repeatError), ["error"]);
  assert.match(repeatError.error, /Reuse the original access_token/);
  const followUp = "\nWe checked the chart again.";
  const revisedText = handoffDocument.structuredContent.text + followUp;
  const revisedDraft = (await (await expectStatus(await call(`/api/documents/${draft}`, {
    method: "PATCH", headers: { ...jsonHeaders, cookie: sessions.owner }, body: JSON.stringify({
      revision: handoffDocument.structuredContent.revision,
      title: handoffDocument.structuredContent.title,
      content: revisedText,
      events: [{ id: randomUUID(), kind: "type", at: now, changes: [{
        from: handoffDocument.structuredContent.text.length, to: handoffDocument.structuredContent.text.length,
        inserted: followUp, removed: "",
      }] }],
    }),
  }), 200)).json()).document;
  assert.equal((await handoffTool("read_document")).structuredContent.text, revisedText);
  assert.match((await handoffTool("read_changes")).structuredContent.changes, /We checked the chart again/);
  const handoffFeedback = await handoffTool("post_feedback", { revision: revisedDraft.revision,
    suggestions: [{ category: "clarity", quote: "this draft", explanation: "Identify the specific draft." }] });
  assert.equal(handoffFeedback.structuredContent?.posted, 1, JSON.stringify(handoffFeedback));
  await setAccess(draft, false, handoffConnection.id);
  assert.match((await (await expectStatus(await redeem(code), 403)).json()).error, /disabled this review connection/);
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
  assert.ok(connectorTools.every(({ _meta }) => !_meta?.securitySchemes));
  assert.ok(connectorTools.some(({ name }) => name === "redeem_review_code"));
  for (const { inputSchema } of connectorTools.filter(({ name }) => name !== "redeem_review_code")) {
    assert.ok(inputSchema.required.includes("access_token"));
  }
  assert.ok((await connectorTool("read_document", { document_url: documentUrl })).isError);
  assert.ok((await connectorTool("redeem_review_code", { code })).isError);
  const connectorCode = (await (await expectStatus(await issue(), 200)).json()).code;
  const connectorCredentials = (await connectorTool("redeem_review_code", { code: connectorCode })).structuredContent;
  assert.equal(connectorCredentials.document_url, documentUrl);
  await expectStatus(await redeem(connectorCode), 409);
  const connectorDraft = { document_url: documentUrl, access_token: connectorCredentials.access_token };
  assert.ok((await connectorTool("read_document", { ...connectorDraft, document_url: otherUrl })).isError);
  const connectorRead = (await connectorTool("read_document", connectorDraft)).structuredContent;
  assert.equal(connectorRead.text, revisedText);
  assert.equal((await connectorTool("identify_reviewer", { ...connectorDraft, display_name: "Web connector" })).structuredContent.display_name, "Web connector");
  const connectorPost = await connectorTool("post_feedback", { ...connectorDraft, revision: connectorRead.revision,
    suggestions: [{ category: "clarity", quote: "myself", explanation: "Check whether this emphasis is needed." }] });
  assert.equal(connectorPost.structuredContent?.posted, 1, JSON.stringify(connectorPost));
  const webConnection = (await readAccess()).find(({ label }) => label === "Web connector");
  await setAccess(draft, false, webConnection.id);
  assert.ok((await connectorTool("read_document", connectorDraft)).isError);

  // Demo codes must stay in the isolated database even on calls without cookies.
  for (const viaConnector of [false, true]) {
    const { code: demoCode } = await (await expectStatus(await issue(demoCookie, origin, demoDraft), 200)).json();
    assert.match(demoCode, /^demo[.]/);
    await expectStatus(await redeem(demoCode.slice(5)), 403);
    const demoGrant = viaConnector
      ? (await connectorTool("redeem_review_code", { code: demoCode })).structuredContent
      : await (await expectStatus(await redeem(demoCode), 200)).json();
    assert.equal(demoGrant.document_url, demoUrl);
    await expectStatus(await redeem(demoCode), 409);
    const runDemoTool = (name, args = {}) => {
      const parameters = { document_url: demoUrl, ...args };
      return viaConnector
        ? connectorTool(name, { ...parameters, access_token: demoGrant.access_token })
        : rpc("tools/call", { name, arguments: parameters }, demoGrant.access_token);
    };
    assert.ok((await runDemoTool("read_document", { document_url: documentUrl })).isError);
    const sample = (await runDemoTool("read_document")).structuredContent;
    assert.match(sample.text, /tpye/);
    const display_name = viaConnector ? "Demo connector" : "Demo terminal";
    assert.equal((await runDemoTool("identify_reviewer", { display_name })).structuredContent.display_name, display_name);
    const result = await runDemoTool("post_feedback", { revision: sample.revision,
      suggestions: [{ category: "typo", quote: "tpye", explanation: "Check spelling.", replacement: "type" }] });
    assert.equal(result.structuredContent.posted, 1);
    assert.equal((await runDemoTool("read_changes")).structuredContent.first_review, false);
    const demoPath = `/api/documents/${demoDraft}`;
    const notes = await (await demoRequest(demoPath + "/feedback")).json();
    const note = notes.suggestions.find(n => n.reviewer === display_name);
    assert.ok(note?.connectionId);
    assert.equal(await db.prepare("SELECT id FROM review_connections WHERE id = ?").bind(note.connectionId).first(), null);
    await expectStatus(await call(demoPath + "/review-access", {
      method: "PATCH", headers: { ...jsonHeaders, cookie: demoCookie, origin },
      body: JSON.stringify({ connectionId: note.connectionId, allowed: false }),
    }), 200);
    assert.ok((await connectorTool("read_document", { document_url: demoUrl, access_token: demoGrant.access_token })).isError);
  }

  const libraryScopes = "draft:review draft:review-all";
  const libraryClient = await register("Library test client");
  const forgedApproval = await startConsent(sessions.owner, libraryClient);
  assert.doesNotMatch(forgedApproval.form, /Allow feedback on all my drafts/);
  await expectStatus(await forgedApproval.approve({ allow_library: "1" }), 400);

  const individualClient = await register("Individual test client");
  const individualConsent = await startConsent(sessions.owner, individualClient, libraryScopes);
  const broadOption = individualConsent.form.indexOf("Allow feedback on all my drafts");
  assert.ok(broadOption >= 0 && broadOption < individualConsent.form.indexOf("Allow review of Review test"));
  const individualToken = await individualConsent.exchange({ document: draft });
  assert.equal(individualToken.scope, "draft:review");
  const withToken = (accessToken, name, document, args = {}) => rpc("tools/call", {
    name, arguments: { document_url: `${origin}/documents/${document}`, ...args },
  }, accessToken);
  assert.equal((await withToken(individualToken.access_token, "read_document", draft)).structuredContent.text, revisedText);
  assert.ok((await withToken(individualToken.access_token, "read_document", another)).isError);

  const libraryConsent = await startConsent(sessions.owner, libraryClient, libraryScopes);
  const libraryToken = await libraryConsent.exchange({ allow_library: "1" });
  assert.deepEqual(libraryToken.scope.split(" ").sort(), ["draft:review", "draft:review-all"]);
  const libraryTool = (name, document, args = {}) => withToken(libraryToken.access_token, name, document, args);
  assert.equal((await libraryTool("read_document", draft)).structuredContent.text, revisedText);
  assert.equal((await libraryTool("search_document", another, { query: "tpye" })).structuredContent.matches.length, 1);
  assert.equal((await libraryTool("read_changes", another)).structuredContent.first_review, true);
  const activity = async () => (await (await call(`/api/documents/${another}/feedback`, { headers: { cookie: sessions.owner } })).json()).activity;
  assert.equal(await activity(), null);
  assert.equal((await libraryTool("post_feedback", another, { revision: 2, suggestions: [suggestion] })).structuredContent.posted, 1);
  assert.equal((await activity()).posted, 1);
  assert.equal((await libraryTool("read_changes", another)).structuredContent.first_review, false);
  assert.equal((await libraryTool("post_feedback", another, { revision: 2, suggestions: [] })).structuredContent.posted, 0);
  assert.equal((await activity()).posted, 0);
  assert.ok((await libraryTool("read_document", demoDraft)).isError);

  async function createDraft(cookie, title) {
    return (await expectStatus(await call("/api/documents", {
      method: "POST", headers: { ...jsonHeaders, cookie }, body: JSON.stringify({ kind: "document", title }),
    }), 201)).json();
  }
  const future = await createDraft(sessions.owner, "A draft created after consent");
  assert.equal((await libraryTool("read_document", future.id)).structuredContent.title, future.title);
  const shared = await createDraft(sessions.viewer, "A draft in another account");
  assert.ok((await libraryTool("read_document", shared.id)).isError);
  await db.prepare(`INSERT INTO document_members (document_id, user_id, role, invited_by, created_at, updated_at)
    VALUES (?, ?, 'viewer', ?, ?, ?)`).bind(shared.id, owner, viewer, now, now).run();
  assert.ok((await libraryTool("read_document", shared.id)).isError);
  await db.prepare("UPDATE document_members SET role = 'editor' WHERE document_id = ? AND user_id = ?").bind(shared.id, owner).run();
  assert.equal((await libraryTool("read_document", shared.id)).structuredContent.title, shared.title);
  await db.prepare("DELETE FROM document_members WHERE document_id = ? AND user_id = ?").bind(shared.id, owner).run();
  assert.ok((await libraryTool("read_document", shared.id)).isError);
  await expectStatus(await call(`/api/documents/${future.id}/archive`, {
    method: "POST", headers: { ...jsonHeaders, cookie: sessions.owner }, body: JSON.stringify({ archived: true }),
  }), 200);
  assert.ok((await libraryTool("read_document", future.id)).isError);

  const libraryAccessPath = "/api/review-library-access";
  await expectStatus(await call(libraryAccessPath), 401);
  const listing = await (await expectStatus(await call(libraryAccessPath, { headers: { cookie: sessions.owner } }), 200)).json();
  assert.equal(listing.connections.length, 1);
  const [libraryConnection] = listing.connections;
  assert.equal(libraryConnection.label, "Library test client");
  assert.equal((await readAccess()).find(({ id }) => id === libraryConnection.id).reviewsLibrary, true);
  assert.equal((await readAccess()).find(({ id }) => id === libraryConnection.id).allowed, true);
  assert.equal((await libraryTool("identify_reviewer", another, { display_name: "My reviewer" })).structuredContent.display_name, "My reviewer");
  await expectStatus(await call(accessPath, { method: "PATCH", headers: { ...jsonHeaders, cookie: sessions.owner, origin },
    body: JSON.stringify({ connectionId: libraryConnection.id, allowed: true }) }), 409);
  assert.equal((await libraryTool("post_feedback", another, { revision: 2, suggestions: [] })).structuredContent.posted, 0);
  const revokeLibrary = (cookie, source = origin) => call(libraryAccessPath, {
    method: "DELETE", headers: { ...jsonHeaders, cookie, origin: source }, body: JSON.stringify({ connectionId: libraryConnection.id }),
  });
  await expectStatus(await revokeLibrary(sessions.owner, "https://another.test"), 403);
  await expectStatus(await revokeLibrary(sessions.viewer), 200);
  assert.equal((await libraryTool("read_document", draft)).structuredContent.text, revisedText);
  const revoked = await (await expectStatus(await revokeLibrary(sessions.owner), 200)).json();
  assert.deepEqual(revoked.connections, []);
  assert.ok((await libraryTool("read_document", draft)).isError);
  assert.ok((await libraryTool("read_document", another)).isError);
  assert.ok((await libraryTool("post_feedback", another, { revision: 2, suggestions: [] })).isError);
  await setAccess(another, true, libraryConnection.id);
  assert.equal((await libraryTool("read_document", another)).structuredContent.title, "Other private draft");
  assert.ok((await libraryTool("read_document", draft)).isError);
  const replacementConsent = await startConsent(sessions.owner, libraryClient, libraryScopes);
  const replacementToken = await replacementConsent.exchange({ allow_library: "1" });
  await expectStatus(await call("/mcp", { method: "POST", headers: { ...jsonHeaders,
    authorization: `Bearer ${libraryToken.access_token}` } }), 401);
  assert.equal((await withToken(replacementToken.access_token, "read_document", another)).structuredContent.title, "Other private draft");

  const narrowConsent = await startConsent(sessions.owner, libraryClient, libraryScopes);
  const narrowToken = await narrowConsent.exchange({ document: draft });
  assert.ok((await withToken(narrowToken.access_token, "read_document", another)).isError);
  assert.equal((await withToken(narrowToken.access_token, "read_document", draft)).structuredContent.text, revisedText);

  editorSocket.close();
  console.log("Passed OAuth, review-code redemption, library review, document isolation, feedback, AI provenance, follow-ups and revocation checks.");
} finally {
  await worker.dispose();
}
