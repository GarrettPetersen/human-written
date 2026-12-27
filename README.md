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
```

Pushes to `main` run [Deploy Human Penned](.github/workflows/deploy.yml). GitHub Actions runs the checks and deploys the built Worker to Cloudflare. The `production` environment allows deployments from `main` and supplies `CLOUDFLARE_API_TOKEN` as a secret and `CLOUDFLARE_ACCOUNT_ID` as a variable. Worker runtime secrets are managed in Cloudflare.

The production Worker, D1 database, static assets, and custom domain are configured in `wrangler.jsonc`. For a release that needs new D1 migrations, apply them with `npm run db:migrate:remote` before pushing the dependent code. `npm run deploy` is available for a manual deployment.

## Share cards

Ordinary app routes use the generic 1200×630 product card at `/share-card.png`. A public document page points crawlers to `/shared/:token/card/:revision.png`, which renders the current title, writer, plain-text excerpt, and Human Penned wordmark on demand. Images are not stored; the route checks that link sharing is still enabled and permits a short five-minute cache. Copied links open the live document. The image URL includes the saved revision and a design version. The sharing dialog displays that image.

## Crash telemetry

Crash reporting is off until a signed-in writer explicitly opts in from the document library. Reports contain only an error class, sanitized same-app code locations, a normalized route, build filename, viewport bucket, and coarse browser/operating-system labels. They never include document text, prompts, selections, keystrokes, full URLs, query strings, or IP addresses in the application database.

The browser permits at most one report per minute, five per hour, and one copy of the same fault every ten minutes. The Worker independently caps each account at ten reports per hour and deduplicates matching faults for ten minutes. Reports expire after 30 days; the administrator dashboard presents aggregate health and recurring issue groups below the business ledger.

## Evidence model

Editor transactions are recorded as typed, pasted, cut, deleted, title, or thread-structure events. The server sequences those events and links them with SHA-256 hashes. An evidence ZIP contains the current writing, its canonical provenance snapshot, a manifest, and the event chain.

Creating an export also stores a content-free historical attestation: an opaque verification ID, the package digest, document metadata, and the final event hash. Anyone can drop the ZIP onto `/verify` without signing in. The ZIP is parsed and hashed locally; the public API receives only the opaque ID and returns the original attestation. This lets an old export remain verifiable after the live document changes or is deleted.

The verifier reports the final text as typed, externally pasted inside quotations, other external paste, AI-assisted edits, or spellcheck edits. Markdown block quotes and paired straight or curly double quotation marks are recognized as likely quotations. The result is useful process and tamper evidence, not absolute proof of authorship.

## Review with your own assistant

Choose **Get feedback…** in the feather menu. Choose ChatGPT or, on desktop, Codex. Claude is under **Other assistants**. When connecting ChatGPT or Claude, approve one draft or, when offered, all current and future open drafts you can edit. Return to Human Penned and open the assistant. Send the prepared request in chat. If ChatGPT misses the plugin, type `@` and select **Human Penned** in the composer. The next time, choose **Review with ChatGPT** or your preferred assistant directly in the feather menu.

The editor remembers the preferred app on this device. It checks your saved Human Penned permissions when you return. An OAuth client’s registered name helps match the launcher, but only an explicit grant can authorize access. The editor cannot check which tools are enabled inside a particular chat. Review requests include the draft title and private URL.

**Manage access** controls individual drafts. **Documents → Revoke library access** removes a library grant. Reconnecting the same OAuth client replaces its previous selection. The published ChatGPT plugin must request `draft:review-all` for the all-drafts option to appear. Old clients requesting only `draft:review` keep single-draft consent.

Codex and Grok Bot requests include a one-use code for assistants with terminal network access. **Advanced setup** contains Grok Bot (opens the primary bot’s chat), the MCP server address for Muse Code and other clients, and **Copy one-time review request** for terminal assistants. For an existing connected chat, use **Copy review request**.

The assistant can read and search the saved draft, review changes since its last pass, and leave inline comments or small proposed corrections. Select an assistant’s name on an inline comment to see its access settings for the draft. Only the writer can accept a correction. The save records its AI-assisted provenance and updates the suggestion together. See [the review tool contract](docs/assistant-boundary.md).

`npm run test:review` exercises the built Worker using an isolated D1 database, KV, and Durable Object. It needs no real Google login, model credits, or production resources. Apply pending D1 migrations before deploying. Wrangler provisions the `OAUTH_KV` binding on the first deploy.
