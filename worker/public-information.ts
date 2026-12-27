import { methodNotAllowed } from "./http";

const email = "garrett.m.petersen@gmail.com";
const contact = `<a href="mailto:${email}">${email}</a>`;

const pages = new Map([
  ["/support", {
    title: "Support",
    content: `<p>Human Penned is operated by Garrett Petersen. Email ${contact} for help, privacy requests, or security reports.</p>
      <h2>Review a draft with an assistant</h2>
      <ol>
        <li>Open the feather menu in your draft and choose <strong>Get feedback</strong>.</li>
        <li>Choose ChatGPT or, on desktop, Codex. For Claude, open <strong>Other assistants</strong>. If asked to connect, choose one draft or all current and future drafts you can edit.</li>
        <li>After connecting, return to the draft and open your assistant. Send the request in chat. If ChatGPT misses the plugin, type <strong>@</strong> and select <strong>Human Penned</strong>.</li>
      </ol>
      <p>For an existing connected chat, choose <strong>Copy review request</strong>. Open <strong>Advanced setup</strong> for Grok Bot, the server address for Muse Code, or a one-time request for a terminal assistant.</p>
      <p>Next time, choose your assistant directly from the feather menu. Choose <strong>View first</strong> to jump to the first suggestion. Only you can apply corrections.</p>
      <p>For one draft, choose <strong>Manage access</strong> in the review dialog. For all drafts, open <strong>Documents</strong> and choose <strong>Revoke library access</strong>.</p>
      <p>When reporting a problem, include the assistant and the error message. Keep sign-in credentials and draft contents private.</p>`,
  }],
  ["/privacy", {
    title: "Privacy policy",
    content: `<p>Effective December 2, 2026. Garrett Petersen operates Human Penned and handles privacy requests at ${contact}.</p>
      <h2>What we collect and why</h2>
      <p>When you sign in with Google, we receive an account identifier, your email address, your display name, and your profile image URL, when available. We use them to manage sign-in, identify your account, and enable collaboration. A session cookie keeps you signed in. Your browser stores preferences such as your theme, menu position, preferred assistant, and spelling dictionary.</p>
      <p>We store your documents, document titles, writing history, and sharing settings to save and sync your work. Writing history includes edits, when they occurred, and how text was entered, such as typing, pasting, or accepting a correction. We store assistant connection details, draft permissions, and feedback so you can review and manage suggestions.</p>
      <h2>When data is shared</h2>
      <p>Cloudflare hosts Human Penned and processes requests to operate and protect the service. Google handles sign-in. Collaborators can see the content their permissions allow. If you enable a public link, anyone who has it can view the shared draft, and services that render link previews can retrieve its preview.</p>
      <p>Opening a review request sends the draft title and private link to the assistant you choose. With your permission, the provider can read the draft and saved changes and post private feedback. If you approve all drafts, this applies to every open draft you can edit, including future drafts. The provider’s settings and privacy policy govern its copy of that data.</p>
      <p>Evidence packages contain your writing history. You choose whether to send the exported file to someone. Human Penned keeps a verification record with hashes and document metadata, including its title. Anyone with the verification ID can retrieve that record.</p>
      <h2>Retention and controls</h2>
      <p>Human Penned sign-in sessions expire after 30 days. Saved drafts, archived drafts, writing history, and review feedback do not expire automatically. Evidence verification records remain available for historical exports. If you opt into crash reporting, reports are eligible for deletion after 30 days and are cleaned up when new reports are processed. Crash reports contain diagnostic details such as code locations and coarse browser information, without draft text.</p>
      <p>You can turn off public sharing, remove collaborators, revoke assistant access, and turn off crash reporting. For access, correction, deletion, or other privacy requests, email ${contact}. We may ask for information to verify the request. For copies previously shared with an assistant or other recipient, use that recipient’s controls.</p>`,
  }],
  ["/terms", {
    title: "Terms of service",
    content: `<p>Effective December 2, 2026. These terms apply to Human Penned, a writing editor and review service operated by Garrett Petersen.</p>
      <h2>Your drafts and account</h2>
      <p>You retain ownership of your writing. By saving it, you allow Human Penned to store and process it to provide the service. When you share a document or connect an assistant, you authorize us to send the relevant information to the recipients you select. Only upload or share material you have permission to use.</p>
      <p>Use the service lawfully, protect your account, and respect other people’s rights. Use an assistant integration only if you meet the assistant provider’s age and account requirements. Keep passwords, payment card information, and other sensitive records out of drafts you send for assistant review.</p>
      <h2>Feedback and evidence</h2>
      <p>You decide which suggestions to apply and are responsible for the final writing. AI feedback can contain errors. Evidence exports record activity in the editor and can be checked against Human Penned’s verification record. Use them as a record of the editing process.</p>
      <h2>Support</h2>
      <p>Email ${contact} for help with your account or these terms. See the <a href="/privacy">privacy policy</a> for details about your data and sharing controls.</p>`,
  }],
]);

export function publicInformation(request: Request, pathname: string): Response | null {
  const page = pages.get(pathname);
  if (!page) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed(["GET", "HEAD"]);

  const markup = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${page.title} | Human Penned</title><link rel="icon" href="/brand/favicon.svg">
  <style>
    :root{color-scheme:light dark;--ink:#272725;--paper:#fff;--muted:#5b5b56}
    @media(prefers-color-scheme:dark){:root{--ink:#f7f7f3;--paper:#151513;--muted:#c4c4ba}}
    body{margin:0;color:var(--ink);background:var(--paper);font:1.0625rem/1.65 system-ui,sans-serif}
    main{width:min(42rem,calc(100% - 3rem));margin:clamp(2rem,8vh,5rem) auto}
    h1{font-size:clamp(2.15rem,8vw,3.5rem);line-height:1.12;letter-spacing:-.035em;margin:2.25rem 0 1rem}
    h2{font-size:1.15rem;line-height:1.35;margin:2rem 0 .45rem}
    p{margin:.65rem 0 1rem}li+li{margin-top:.4rem}a{color:inherit;text-underline-offset:.18em;overflow-wrap:anywhere}
    img{display:block;width:10rem;height:auto}footer{display:flex;flex-wrap:wrap;gap:.55rem 1rem;margin-top:3rem;color:var(--muted);font-size:.9rem}
  </style>
  <main>
    <a href="/" aria-label="Human Penned home"><picture><source media="(prefers-color-scheme: dark)" srcset="/brand/human-penned-wordmark-inverse.svg"><img src="/brand/human-penned-wordmark.svg" alt="Human Penned"></picture></a>
    <h1>${page.title}</h1>${page.content}
    <footer><a href="/support">Support</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></footer>
  </main></html>`;
  return new Response(request.method === "HEAD" ? null : markup, { headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  } });
}
