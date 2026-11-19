# Human Penned

A quiet Markdown writing room that records how text entered the page without forbidding paste. Human Penned includes document history, a tamper-evident evidence export, a 𝕏 thread composer with 𝕏's official weighted character rules, archives, dark mode, and Google sign-in.

Spellcheck runs locally in a browser Web Worker with Hunspell-compatible US, Canadian, and UK English dictionaries. Only the dictionary matching the browser's English locale is loaded. Accepted corrections are recorded as spellcheck provenance; document text is never sent to a spelling service.

## Local development

```sh
npm install
npm run db:migrate:local
npm run dev
```

The Worker and React app run together through Cloudflare's Vite integration. D1 state is stored locally under `.wrangler/`.

## Google sign-in

Create a Google OAuth 2.0 Web application and register these authorized redirect URIs:

- Production: `https://humanpenned.com/api/auth/google/callback`
- Local: `http://localhost:5173/api/auth/google/callback`

For local development, copy the entries from `.env.example` into the ignored `.env` file and add the values. For production, add both Worker secrets:

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

If either value is absent, the auth endpoint returns a configuration error and the landing page shows the exact missing setup. There is intentionally no silent guest-auth fallback.

## Verification and deployment

```sh
npm run check
npm test
npm run test:review
npm run db:migrate:remote
npm run deploy
```

The production Worker, D1 database, static assets, and custom domain are configured in `wrangler.jsonc`.

## Share cards

Ordinary app routes use the generic 1200×630 product card at `/share-card.png`. A public document page points crawlers to `/shared/:token/card/:revision.png`, which renders the current title, writer, plain-text excerpt, and Human Penned wordmark on demand. Images are not stored; the route checks that link sharing is still enabled and permits a short five-minute cache. Copied share links carry the document revision so social platforms revisit changed documents, while the card-design query version invalidates old image renders.

## Crash telemetry

Crash reporting is off until a signed-in writer explicitly opts in from the document library. Reports contain only an error class, sanitized same-app code locations, a normalized route, build filename, viewport bucket, and coarse browser/operating-system labels. They never include document text, prompts, selections, keystrokes, full URLs, query strings, or IP addresses in the application database.

The browser permits at most one report per minute, five per hour, and one copy of the same fault every ten minutes. The Worker independently caps each account at ten reports per hour and deduplicates matching faults for ten minutes. Reports expire after 30 days; the administrator dashboard presents aggregate health and recurring issue groups below the business ledger.

## Evidence model

Editor transactions are recorded as typed, pasted, cut, deleted, title, or thread-structure events. The server sequences those events and links them with SHA-256 hashes. An evidence ZIP contains the current writing, its canonical provenance snapshot, a manifest, and the event chain.

Creating an export also stores a content-free historical attestation: an opaque verification ID, the package digest, document metadata, and the final event hash. Anyone can drop the ZIP onto `/verify` without signing in. The ZIP is parsed and hashed locally; the public API receives only the opaque ID and returns the original attestation. This lets an old export remain verifiable after the live document changes or is deleted.

The verifier reports the final text as typed, externally pasted inside quotations, other external paste, AI-assisted edits, or spellcheck edits. Markdown block quotes and paired straight or curly double quotation marks are recognized as likely quotations. The result is useful process and tamper evidence, not absolute proof of authorship.

## Review with your own assistant

In the feather menu, choose **Review with…**. The assistant links pass the review request to the selected app. On phones and tablets, **ChatGPT** and **Claude** use app links that can open the installed app or continue in the browser. **Grok Bot** opens your primary Bot’s existing chat and prefills an empty message box. For a separate Grok Bot conversation, use **Copy review request** and paste it into the new Bot’s chat. You can also paste the request into Muse Code.

The request includes a one-use review code and a private document link. Assistants with HTTP or terminal tools can redeem the code and use MCP directly. They can read the saved draft and post feedback on follow-ups until you choose **Disable access**. Assistants that require a configured connector can use **Manual connector setup** in the feather menu.

In ChatGPT Web, add `https://humanpenned.com/mcp/review` as a custom MCP server named Human Penned and choose **No authentication**. Select the plugin with `@` in the chat. It uses the review code from the prompt to grant draft access.

The assistant can read and search the saved draft, review changes since its last pass, and leave inline comments or small proposed corrections. Select an assistant’s name on an inline comment to see its access settings for the draft. Only the writer can accept a correction. The save records its AI-assisted provenance and updates the suggestion together. See [the review tool contract](docs/assistant-boundary.md).

`npm run test:review` exercises the built Worker using an isolated D1 database, KV, and Durable Object. It needs no real Google login, model credits, or production resources. Apply pending D1 migrations before deploying. Wrangler provisions the `OAUTH_KV` binding on the first deploy.
