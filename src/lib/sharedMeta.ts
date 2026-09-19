import { parseThread } from "./thread";
import type { DocumentKind } from "../types";

type SharedMetadata = {
  title: string;
  description: string;
  canonicalUrl: string;
  imageUrl: string;
  imageAlt: string;
};

const SOCIAL_METADATA = /<!-- social-card:start -->[\s\S]*?<!-- social-card:end -->/u;

export function sharedDescription(kind: DocumentKind, content: string, ownerName: string): string {
  const prefix = `${kind === "thread" ? "An 𝕏 thread" : "A document"} by ${ownerName}.`;
  const text = sharedPlainText(kind, content);
  const excerpt = truncate(text, Math.max(0, 190 - prefix.length - 1));
  return excerpt ? `${prefix} ${excerpt}` : `${prefix} Shared from Human Penned.`;
}

export function injectSharedMetadata(html: string, metadata: SharedMetadata): string {
  if (!/<title>[\s\S]*?<\/title>/iu.test(html)) {
    throw new Error("The app shell is missing its title element.");
  }
  if (!/<meta\s+name="description"[\s\S]*?>/iu.test(html)) {
    throw new Error("The app shell is missing its description metadata.");
  }
  if (!/<\/head>/iu.test(html)) {
    throw new Error("The app shell is missing its closing head element.");
  }
  if (!SOCIAL_METADATA.test(html)) {
    throw new Error("The app shell is missing its social metadata block.");
  }

  const title = `${metadata.title.trim() || "Untitled"} — Human Penned`;
  const tags = [
    "<!-- social-card:start -->",
    '<meta name="robots" content="noindex" />',
    `<link rel="canonical" href="${escapeHtml(metadata.canonicalUrl)}" />`,
    '<meta property="og:type" content="article" />',
    '<meta property="og:site_name" content="Human Penned" />',
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(metadata.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(metadata.canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(metadata.imageUrl)}" />`,
    `<meta property="og:image:secure_url" content="${escapeHtml(metadata.imageUrl)}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    `<meta property="og:image:alt" content="${escapeHtml(metadata.imageAlt)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(metadata.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(metadata.imageUrl)}" />`,
    `<meta name="twitter:image:alt" content="${escapeHtml(metadata.imageAlt)}" />`,
    "<!-- social-card:end -->",
  ].join("\n    ");

  return html
    .replace(/<title>[\s\S]*?<\/title>/iu, `<title>${escapeHtml(title)}</title>`)
    .replace(
      /<meta\s+name="description"[\s\S]*?>/iu,
      `<meta name="description" content="${escapeHtml(metadata.description)}" />`,
    )
    .replace(SOCIAL_METADATA, tags);
}

export function sharedPlainText(kind: DocumentKind, content: string): string {
  if (kind === "thread") {
    return parseThread(content).map((block) => block.text).join(" ").replace(/\s+/gu, " ").trim();
  }
  return content
    .replace(/```(?:[^\n]*)\n?([\s\S]*?)```/gu, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gmu, "")
    .replace(/^\s{0,3}(?:>|[-+*]|\d+[.)])\s+/gmu, "")
    .replace(/[*_~`]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function truncate(value: string, maximum: number): string {
  const normalized = value.replace(/\s+/gu, " ").trim();
  if (normalized.length <= maximum) return normalized;
  const clipped = normalized.slice(0, Math.max(0, maximum - 1));
  const wordBoundary = clipped.lastIndexOf(" ");
  return `${(wordBoundary > maximum * .65 ? clipped.slice(0, wordBoundary) : clipped).trimEnd()}…`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}
