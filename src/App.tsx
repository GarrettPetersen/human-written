import { Suspense, useEffect, useState } from "react";
import { api } from "./api";
import { Landing } from "./components/Landing";
import { Library } from "./components/Library";
import { BrandWordmark } from "./components/Brand";
import { SharedPage } from "./components/SharedPage";
import { lazyWithRecovery } from "./lib/lazyWithRecovery";
import { useAppFreshness } from "./lib/useAppFreshness";
import type { User } from "./types";
import { setCrashTelemetryConsent } from "./lib/crashTelemetry";

const EditorPage = lazyWithRecovery("editor-page", () =>
  import("./components/EditorPage").then((module) => ({ default: module.EditorPage })),
);
const Dashboard = lazyWithRecovery("dashboard", () =>
  import("./components/Dashboard").then((module) => ({ default: module.Dashboard })),
);
const EvidenceVerifier = lazyWithRecovery("evidence-verifier", () =>
  import("./components/EvidenceVerifier").then((module) => ({ default: module.EvidenceVerifier })),
);

type Config = { googleAuthConfigured: boolean; googleRedirectUri: string };

export default function App() {
  useAppFreshness();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [config, setConfig] = useState<Config | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [path, setPath] = useState(window.location.pathname);
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem("humanpenned-theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("humanpenned-theme", dark ? "dark" : "light");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#151513" : "#ffffff");
  }, [dark]);

  useEffect(() => {
    function pop() { setPath(window.location.pathname); }
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);

  useEffect(() => {
    if (user) {
      setCrashTelemetryConsent(user.crashTelemetryEnabled);
    } else if (user === null && path !== "/verify" && !/^\/shared\/[^/]+$/.test(path)) {
      setCrashTelemetryConsent(false);
    }
  }, [path, user]);

  useEffect(() => {
    if (window.location.pathname === "/verify" || /^\/shared\/[^/]+$/.test(window.location.pathname)) {
      setUser(null);
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth_error");
    if (authError) setBootError(authError);
    Promise.all([api.config(), api.session()]).then(
      ([loadedConfig, session]) => {
        setConfig(loadedConfig);
        setUser(session.user);
      },
      (error: unknown) => {
        setBootError(error instanceof Error ? error.message : "Human Penned could not start.");
        setUser(null);
      },
    );
  }, []);

  function navigate(next: string, replace = false) {
    window.history[replace ? "replaceState" : "pushState"]({}, "", next);
    setPath(next);
    window.scrollTo({ top: 0 });
  }

  async function logout() {
    await api.logout();
    setCrashTelemetryConsent(false);
    setUser(null);
    navigate("/", true);
  }

  const sharedMatch = path.match(/^\/shared\/([^/]+)$/);
  if (sharedMatch) {
    return (
      <SharedPage
        token={decodeURIComponent(sharedMatch[1])}
        dark={dark}
        onToggleTheme={() => setDark((value) => !value)}
      />
    );
  }

  if (path === "/verify") {
    return (
      <Suspense fallback={<main className="load-state">Opening the evidence checker…</main>}>
        <EvidenceVerifier dark={dark} onToggleTheme={() => setDark((value) => !value)} />
      </Suspense>
    );
  }

  if (user === undefined) return <main className="boot" aria-label="Human Penned is loading"><BrandWordmark /></main>;
  if (!user) {
    return (
      <Landing
        authConfigured={config?.googleAuthConfigured ?? false}
        redirectUri={config?.googleRedirectUri}
        error={bootError}
      />
    );
  }

  const documentMatch = path.match(/^\/documents\/([^/]+)$/);
  if (documentMatch) {
    return (
      <Suspense fallback={<main className="load-state">Opening the writing room…</main>}>
        <EditorPage
          id={decodeURIComponent(documentMatch[1])}
          dark={dark}
          onToggleTheme={() => setDark((value) => !value)}
          onBack={() => navigate("/documents")}
        />
      </Suspense>
    );
  }

  if (path === "/dashboard") {
    return (
      <Suspense fallback={<main className="load-state">Counting the pages…</main>}>
        <Dashboard
          dark={dark}
          onToggleTheme={() => setDark((value) => !value)}
          onBack={() => navigate("/documents")}
        />
      </Suspense>
    );
  }

  return (
    <Library
      user={user}
      dark={dark}
      onToggleTheme={() => setDark((value) => !value)}
      onOpen={(id) => navigate(`/documents/${id}`)}
      onDashboard={() => navigate("/dashboard")}
      onCrashTelemetryChange={(enabled) => {
        setUser((current) => current ? {
          ...current,
          crashTelemetryEnabled: enabled,
          crashTelemetryDecided: true,
        } : current);
      }}
      onLogout={logout}
    />
  );
}
