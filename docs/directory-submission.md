# Human Penned directory submission

The shared OAuth connector is `https://humanpenned.com/mcp` over streamable HTTP. The ChatGPT package requests `draft:review` and `draft:review-all`. The writer may allow reading, searching, checking changes, and leaving private feedback on all open editable drafts, including future drafts, or choose one draft. Only the writer applies proposed edits.

## ChatGPT

The ZIP contains the OpenAI listing, the MCP configuration, and the existing square quill icon. Build it from the repository root after updating the submission fields.

```sh
mkdir -p dist
node --input-type=module <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';

writeFileSync('dist/human-penned-directory.zip', zipSync({
  'plugin.json': readFileSync('docs/directory-plugin/plugin.json'),
  'mcp.json': readFileSync('docs/directory-plugin/mcp.json'),
  'assets/quill.png': readFileSync('public/brand/favicon-512.png'),
}));
NODE
```

1. Verify Garrett Petersen as an individual in [OpenAI organization settings](https://platform.openai.com/settings/organization/general). Start a draft in the [plugin portal](https://platform.openai.com/plugins) and upload the ZIP.
2. Complete the domain challenge from the portal, connect the OAuth server, and scan its tools. Check that the scanner discovers the five OAuth tools and that their forms and responses contain no review credential.
3. Confirm the [support](https://humanpenned.com/support), [privacy](https://humanpenned.com/privacy), and [terms](https://humanpenned.com/terms) URLs in the portal metadata. They are declared in `directory-plugin/plugin.json`.
4. Provide the dedicated synthetic reviewer login and both private test draft URLs. Record a new walkthrough of both consent choices and run the eight test cases in ChatGPT before submitting.
5. Test **Connect → Allow feedback on all my drafts** including a follow-up and a review with no suggestions. Revoke access in Documents and confirm the same chat loses access. Reconnect and choose **Or allow review of one draft**. Verify the second draft is inaccessible.

See the [OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission).

## Claude

Submit the same server as an **MCP connector** in the [Claude developer portal](https://claude.ai/directory/manage) from a paid publisher account. Reuse the listing description, icon, documentation, policy, and synthetic drafts. Test each tool with a Claude custom connector before submission and confirm the install and follow-up flow with the actual listing link. Anthropic's [connector submission guide](https://claude.com/docs/connectors/building/submission) has the remaining listing fields.

| Listing field | Value |
| --- | --- |
| Name | Human Penned |
| Publisher | Garrett Petersen |
| Remote URL | `https://humanpenned.com/mcp` |
| Authentication | OAuth with dynamic client registration or published client identity |
| Icon | `public/brand/favicon-512.png` |
| Description | Review an approved Human Penned document or X thread. Find passages, flag issues, and post private inline notes or small corrections the writer can accept. |

Use the first three positive prompts from `directory-plugin/plugin.json` as the examples after supplying the synthetic draft URL from the review account. The public support page includes instructions and the support contact.

## Reviewer fixtures

Create an approved Markdown draft titled **The lighthouse** with these contents:

```markdown
# The lighthouse

I will tpye this draft myself.

## The approach

We waited for the spring tide before walking out to the lighthouse. The keeper put the chart next to the lamp. It had fallen the night before.
```

Create a separate draft titled **Unapproved notes** and give it no individual grant. Supply that draft for the single-draft and revocation cases. For the follow-up case, add a paragraph containing a fresh typo after the first pass. For the library revocation case, choose **Revoke library access** in **Documents** before sending the prompt in the same chat. Keep the demo account and fixtures available for later reviews.

`npm run test:review` exercises the OAuth consent, draft isolation, feedback, follow-ups, and revocation locally. It does not substitute for testing the install experience in ChatGPT and Claude.
