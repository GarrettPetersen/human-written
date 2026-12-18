# External review tools

ChatGPT and Claude use the OAuth connector at `/mcp`. Their review requests carry the private draft URL and the review instructions. Use the URL as an MCP locator. The server verifies that the signed-in connection can access that draft. Ask the writer to enable Human Penned or allow the draft if access fails.

Direct requests for assistants such as Grok Bot and Codex may include a code valid for 15 minutes. An assistant with HTTP or terminal tools can send `POST /api/review/redeem` with `Content-Type: application/json` and a JSON object with the `code` field. It uses the returned `access_token` as a Bearer token on `mcp_url`. The code works once. The token is scoped to `document_url` and remains usable for follow-ups until the writer disables access in the feather menu. When using a shell, save the token at `~/.human-penned/reviews/<SHA-256(code)>` with owner-only permissions before the command exits. A repeated exchange returns HTTP 409 while the connection is active. Reuse the saved token for follow-ups, and request a fresh handoff if the token is lost. If MCP access fails, report the blocker and stop. Leave the writer’s browser session alone.

For connector clients without outbound HTTP or terminal tools, add `/mcp/review` as a custom MCP server with no connector-level authentication. Discovering its tools is public. `redeem_review_code` exchanges the same one-use code for draft access, and all other tools require the returned `access_token` argument. Keep that token within tool calls.

Assistants that require OAuth can use `/mcp`. The writer grants those connections access per draft. Clients can read and leave private feedback for the signed-in writer. Public links, view-only collaborators, and archived drafts do not grant MCP access.

- `identify_reviewer` records the assistant’s user-visible name for its own authorized connection. The feather menu also shows the registered connector name when it differs. New comments use the display name, and previous comments retain their original attribution.
- `read_document` returns the saved revision and pages of Markdown or X post text. Offsets are UTF-16. Follow the pagination fields when present.
- `search_document` finds exact passages across the saved draft, with offsets and X post IDs.
- `read_changes` reports saved changes since that connection’s last completed review. The first review starts with the full saved draft. Treat an excerpt as a locator and read the draft for context.
- `post_feedback` posts a batch of actionable notes against the exact saved revision. Send an empty batch when nothing warrants a comment. Provide the original quote, an offset if it is repeated, and the post ID for X threads. Correct facts and praise need no notes. Use the client’s own research tools and include a source only when it was consulted.

The writer’s voice is the default. Suggest exact wording only for a localized edit of at most three words on either side. For full sentences, structural changes, and ambiguous passages, leave a comment the writer can act on. The server validates anchors and correction size. The editor applies corrections with a human click; acceptance and the associated AI-assisted provenance are saved together. Historical built-in assistant comments migrate into the same feedback UI.
