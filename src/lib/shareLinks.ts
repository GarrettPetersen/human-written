export function processViewUrl(readingUrl: string): string {
  const url = new URL(readingUrl);
  url.searchParams.set("provenance", "1");
  return url.toString();
}

export function isProcessView(search: string): boolean {
  return new URLSearchParams(search).get("provenance") === "1";
}
