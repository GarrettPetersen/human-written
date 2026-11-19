# External review tools

Connect Human Penned with the writer’s own MCP client. Authentication uses OAuth with the writer’s existing Human Penned account. The writer explicitly grants a connected client access per draft and can revoke it in the feather menu. Clients can read and leave private feedback for the signed-in writer. Public links, view-only collaborators, and archived drafts do not grant MCP access.

- `identify_reviewer` records the assistant’s user-visible name for its own authorized connection. The feather menu also shows the registered connector name when it differs. New comments use the display name, and previous comments retain their original attribution.
- `read_document` returns the saved revision and pages of Markdown or X post text. Offsets are UTF-16. Follow the pagination fields when present.
- `search_document` finds exact passages across the saved draft, with offsets and X post IDs.
- `read_changes` reports saved changes since that connection’s last completed review. The first review starts with the full saved draft. Treat an excerpt as a locator and read the draft for context.
- `post_feedback` posts a batch of actionable notes against the exact saved revision. Send an empty batch when nothing warrants a comment. Provide the original quote, an offset if it is repeated, and the post ID for X threads. Correct facts and praise need no notes. Use the client’s own research tools and include a source only when it was consulted.

The writer’s voice is the default. Suggest exact wording only for a localized edit of at most three words on either side. For full sentences, structural changes, and ambiguous passages, leave a comment the writer can act on. The server validates anchors and correction size. The editor applies corrections with a human click; acceptance and the associated AI-assisted provenance are saved together. Historical built-in assistant comments migrate into the same feedback UI.
