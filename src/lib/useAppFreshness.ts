import { useEffect } from "react";

const BACKGROUND_CHECK_AFTER_MS = 60_000;
const UPDATE_EVENT = "humanpenned:update-available";

export function useAppFreshness(): void {
  useEffect(() => {
    let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
    let checking: Promise<void> | null = null;

    function checkCurrentEntry() {
      if (checking || document.visibilityState !== "visible") return;
      checking = compareEntryScript().then((changed) => {
        if (!changed) return;
        if (document.documentElement.dataset.humanpennedUnsaved === "true") {
          document.documentElement.dataset.humanpennedUpdateReady = "true";
          window.dispatchEvent(new Event(UPDATE_EVENT));
          return;
        }
        window.location.reload();
      }).catch((error: unknown) => {
        console.error("Human Penned version check failed", error);
      }).finally(() => {
        checking = null;
      });
    }

    function visibilityChanged() {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt !== null && Date.now() - hiddenAt >= BACKGROUND_CHECK_AFTER_MS) {
        checkCurrentEntry();
      }
      hiddenAt = null;
    }

    function pageShown(event: PageTransitionEvent) {
      if (event.persisted) checkCurrentEntry();
    }

    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("pageshow", pageShown);
    window.addEventListener("online", checkCurrentEntry);
    return () => {
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("pageshow", pageShown);
      window.removeEventListener("online", checkCurrentEntry);
    };
  }, []);
}

export function onAppUpdateAvailable(listener: () => void): () => void {
  window.addEventListener(UPDATE_EVENT, listener);
  return () => window.removeEventListener(UPDATE_EVENT, listener);
}

async function compareEntryScript(): Promise<boolean> {
  const response = await fetch(`/?humanpenned-version=${Date.now()}`, {
    cache: "no-store",
    headers: { accept: "text/html" },
  });
  if (!response.ok) {
    throw new Error(`Version check failed with status ${response.status}.`);
  }
  const html = await response.text();
  const freshDocument = new DOMParser().parseFromString(html, "text/html");
  const fresh = freshDocument.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
  const current = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
  if (!fresh || !current) {
    throw new Error("Version check could not find the application entry script.");
  }
  return new URL(fresh, window.location.origin).pathname !== new URL(current, window.location.origin).pathname;
}
