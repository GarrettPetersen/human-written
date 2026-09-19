import { ArrowRight } from "lucide-react";
import { BrandWordmark } from "./Brand";

type Props = {
  authConfigured: boolean;
  redirectUri?: string;
  error?: string | null;
};

export function Landing({ authConfigured, redirectUri, error }: Props) {
  return (
    <main className="landing">
      <header className="landing__header">
        <a className="brand-link" href="/" aria-label="Human Penned home">
          <BrandWordmark />
        </a>
        <span className="landing__note">Writing assistance without writing replacement</span>
      </header>

      <section className="landing__hero">
        <div className="landing__eyebrow">Write confidently in your own human voice</div>
        <h1>The final wording is always yours</h1>
        <p className="landing__lede">
          Human Penned is a platform for writers who want AI help without turning their writing
          into AI slop. It uses AI as an editor and fact checker while keeping the final wording
          and voice distinctly yours.
        </p>
        {error && <p className="notice notice--error">{error}</p>}
        {authConfigured ? (
          <a className="google-button" href="/api/auth/google/start">
            <GoogleMark />
            Continue with Google
            <ArrowRight size={17} strokeWidth={1.7} />
          </a>
        ) : (
          <div className="auth-setup" role="status">
            <strong>Google sign-in needs its two Worker secrets.</strong>
            <span>
              Add the client ID and secret, then register <code>{redirectUri ?? "the callback URL"}</code>.
            </span>
          </div>
        )}
      </section>

      <section className="landing__principles" aria-label="What Human Penned does">
        <article>
          <span>01</span>
          <h2>Clean writing interface</h2>
          <p>Human Penned is designed for a clean, ultra-minimalist writing experience. Let your words breathe without UI clutter.</p>
        </article>
        <article>
          <span>02</span>
          <h2>Saved evidence of typed vs pasted text</h2>
          <p>Human Penned records when you type yourself and when you cut and paste from an external source. It can export an evidence package if you need it for school or work.</p>
        </article>
        <article>
          <span>03</span>
          <h2>AI assistance that doesn’t suggest exact wordings</h2>
          <p>The Human Penned AI assistant can offer document feedback on typos, wording, and fact-checking, but it is forbidden from offering full sentences of its own. Use AI as the powerful tool it is, but don’t let it replace your unique human voice.</p>
        </article>
      </section>

      <footer className="landing__footer">
        <a href="/verify">Verify an evidence package</a>
        <span>Preserve your unique human voice.</span>
      </footer>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 18 18" width="18" height="18">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.91-2.26c-.8.54-1.84.86-3.05.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.69 9c0-.6.1-1.17.28-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.05l3.01-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .96 4.95l3.01 2.33c.71-2.12 2.69-3.7 5.03-3.7Z" />
    </svg>
  );
}
