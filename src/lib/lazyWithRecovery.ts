import { lazy, type ComponentType, type LazyExoticComponent } from "react";

const RECOVERY_KEY = "humanpenned-chunk-recovery";

export function lazyWithRecovery<T extends ComponentType<any>>(
  chunkName: string,
  load: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const loaded = await load();
      if (sessionStorage.getItem(RECOVERY_KEY)?.startsWith(`${chunkName}:`)) {
        sessionStorage.removeItem(RECOVERY_KEY);
      }
      return loaded;
    } catch (error) {
      const entry = currentEntryScript();
      const recovery = `${chunkName}:${entry}`;
      if (
        isRecoverableChunkError(error) &&
        navigator.onLine !== false &&
        sessionStorage.getItem(RECOVERY_KEY) !== recovery
      ) {
        sessionStorage.setItem(RECOVERY_KEY, recovery);
        window.location.reload();
        return new Promise<never>(() => undefined);
      }
      throw error;
    }
  });
}

export function isRecoverableChunkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /chunkloaderror|loading chunk|dynamically imported module|module script failed|error loading dynamically imported module/i.test(
    error.message,
  );
}

function currentEntryScript(): string {
  return document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? "unknown-entry";
}
