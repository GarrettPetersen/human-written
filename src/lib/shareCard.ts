import type { DocumentKind } from "../types";
import { sharedPlainText } from "./sharedMeta";

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;
export const SHARE_CARD_DESIGN_VERSION = 4;

export function documentCardUrl(link: string, revision: number) {
  return `${link}/card/${revision}.png?v=${SHARE_CARD_DESIGN_VERSION}`;
}

type DocumentCard = {
  title: string;
  ownerName: string;
  kind: DocumentKind;
  content: string;
};

type TextLine = {
  text: string;
  x: number;
  y: number;
};

export function documentShareCardSvg(card: DocumentCard, wordmarkDataUrl: string): string {
  const title = normalize(card.title) || "Untitled";
  const owner = normalize(card.ownerName);
  const { fontSize, lines } = fitTitle(title);
  const leading = Math.round(fontSize * 1.06);
  const top = lines.length === 1 ? 178 : 138;
  const titleText = lines.map((text, i) => ({ text, x: 86, y: top + i * leading }));
  const bottom = top + (lines.length - 1) * leading;
  const heading = card.kind === "document" && card.content.match(/^\s*#{1,6}\s+([^\n]+)(?:\n|$)/u);
  const content = heading && normalize(heading[1]) === title ? card.content.slice(heading[0].length) : card.content;
  const body = sharedPlainText(card.kind, content);
  const excerptLines = wrapLines(body, 980, 33, Math.min(3, Math.floor((518 - bottom - 75) / 44) + 1));
  const byline = wrapLines(owner ? `By ${owner}` : "", 715, 25, 1);
  const thread = card.kind === "thread";
  return svgDocument([
    '<rect width="1200" height="630" fill="#fff"/>',
    textElement(titleText, fontSize, 400, "#272725", -1.6),
    textElement(excerptLines.map((text, i) => ({ text, x: 90, y: bottom + 75 + i * 44 })), 33, 400, "#565650"),
    thread ? doubleStruckX(90, 551, 21, "#565650") : "",
    textElement(byline.map(text => ({ text, x: thread ? 126 : 90, y: 572 })), 25, 400, "#565650"),
    brandWordmark(wordmarkDataUrl, 921, 538, 190, 47),
  ]);
}

function doubleStruckX(x: number, y: number, size: number, stroke: string): string {
  const scale = size / 18;
  // U+1D54F outlined from the OFL-licensed STIX Two Math font so PNG cards do not depend on a math-font fallback.
  return `<g aria-label="𝕏" transform="translate(${x} ${y}) scale(${scale})" fill="${stroke}"><path d="M18.139 18L10.768 7.67L17.509 0L15.974 0L10.083 6.711L5.37 0L.137 0L7.151 9.999L.137 18L1.617 18L7.836 10.931L12.796 18Z"/><path d="M15.892 16.849L13.453 16.849L2.329 1.149L4.74 1.149" fill="none" stroke="${stroke}" stroke-width=".8"/></g>`;
}

export function productShareCardSvg(wordmarkDataUrl: string): string {
  return svgDocument([
    '<rect width="1200" height="630" fill="#ffffff"/>',
    brandWordmark(wordmarkDataUrl, 87, 68, 269, 67),
    textElement([
      { text: "The final wording", x: 80, y: 302 },
      { text: "is always yours.", x: 80, y: 411 },
    ], 114, 400, "#272725", -4),
    textElement([{ text: "Write in Markdown with AI comments in the margins.", x: 89, y: 535 }], 35, 400, "#565650"),
  ]);
}

function brandWordmark(dataUrl: string, x: number, y: number, width: number, height: number): string {
  if (!dataUrl.startsWith("data:image/svg+xml;base64,")) {
    throw new Error("The share-card wordmark must be an embedded SVG data URL.");
  }
  return `<image href="${escapeXml(dataUrl)}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMinYMid meet"/>`;
}

function fitTitle(title: string): { fontSize: number; lines: string[] } {
  for (const fontSize of [84, 76, 68, 60]) {
    const lines = wrapLines(title, 1016, fontSize);
    if (lines.length <= 3 && !lines.some(line => line.endsWith("…"))) return { fontSize, lines };
  }
  return { fontSize: 54, lines: wrapLines(title, 1016, 54, 3) };
}

function wrapLines(value: string, maximumWidth: number, fontSize: number, maximumLines = Infinity): string[] {
  const words = normalize(value).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (estimatedWidth(candidate, fontSize) <= maximumWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (lines.length === maximumLines) break;
  }
  if (line && lines.length < maximumLines) lines.push(line);
  const truncated = lines.join(" ") !== words.join(" ");
  return lines.map((text, index) =>
    (truncated && index === lines.length - 1) || estimatedWidth(text, fontSize) > maximumWidth
      ? ellipsize(text, maximumWidth, fontSize) : text);
}

function ellipsize(value: string, maximumWidth: number, fontSize: number): string {
  let result = "";
  for (const ch of value) {
    if (estimatedWidth(result + ch + "…", fontSize) > maximumWidth) break;
    result += ch;
  }
  return `${result.trimEnd()}…`;
}

function estimatedWidth(value: string, fontSize: number): number {
  let units = 0;
  for (const character of value) {
    if (/\s/u.test(character)) units += .28;
    else if (/[ilI1.,'`:;!|]/u.test(character)) units += .27;
    else if (/[MW@%&#mw]/u.test(character)) units += .95;
    else if (/[A-Z0-9]/u.test(character)) units += .68;
    else units += .51;
  }
  return units * fontSize;
}

function textElement(
  lines: TextLine[],
  fontSize: number,
  fontWeight: 400 | 700,
  fill: string,
  letterSpacing = 0,
  anchor: "start" | "end" = "start",
): string {
  return lines.map((line) => (
    `<text x="${line.x}" y="${line.y}" font-family="Atkinson Hyperlegible" font-size="${fontSize}" font-weight="${fontWeight}" fill="${fill}" letter-spacing="${letterSpacing}" text-anchor="${anchor}">${escapeXml(line.text)}</text>`
  )).join("");
}

function svgDocument(parts: string[]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}" viewBox="0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}">${parts.join("")}</svg>`;
}

function normalize(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim();
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  })[character] ?? character);
}
