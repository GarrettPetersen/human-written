export function versionedShareUrl(readingUrl: string, revision: number): string {
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error("A shared-document revision must be a non-negative integer.");
  }
  const url = new URL(readingUrl);
  url.searchParams.set("v", String(revision));
  return url.toString();
}

export function processViewUrl(readingUrl: string): string {
  const url = new URL(readingUrl);
  url.searchParams.set("provenance", "1");
  return url.toString();
}

export function isProcessView(search: string): boolean {
  return new URLSearchParams(search).get("provenance") === "1";
}
