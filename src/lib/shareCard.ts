import type { DocumentKind } from "../types";
import { sharedPlainText } from "./sharedMeta";

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;
export const SHARE_CARD_DESIGN_VERSION = 3;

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
  const ownerName = normalize(card.ownerName) || "A Human Penned writer";
  const { fontSize, lines: titleLines } = fitTitle(title);
  const titleLineHeight = Math.round(fontSize * 1.04);
  const titleStartY = 154;
  const titleText = titleLines.map((line, index) => ({
    text: line,
    x: 92,
    y: titleStartY + index * titleLineHeight,
  }));
  const titleBottom = titleStartY + (titleLines.length - 1) * titleLineHeight;
  const excerptStart = Math.max(352, titleBottom + 54);
  const availableExcerptLines = Math.max(0, Math.min(3, Math.floor((490 - excerptStart) / 36) + 1));
  const excerpt = sharedPlainText(card.kind, card.content);
  const excerptLines = availableExcerptLines === 0 || !excerpt
    ? []
    : wrapLines(excerpt, 980, 26, availableExcerptLines).map((line, index) => ({
        text: line,
        x: 92,
        y: excerptStart + index * 36,
      }));

  return svgDocument([
    '<rect width="1200" height="630" fill="#ffffff"/>',
    '<rect x="92" y="64" width="26" height="1" fill="#c8c7c1"/>',
    cardCategory(card.kind, ownerName),
    textElement(titleText, fontSize, 700, "#292927"),
    excerptLines.length ? textElement(excerptLines, 26, 400, "#696862") : "",
    '<rect x="92" y="548" width="1016" height="1" fill="#ebeae6"/>',
    textElement([{ text: `By ${ownerName}`, x: 92, y: 588 }], 20, 400, "#77766f"),
    brandWordmark(wordmarkDataUrl, 918, 552, 190, 47),
  ]);
}

function cardCategory(kind: DocumentKind, ownerName: string): string {
  const owner = ownerName.toLocaleUpperCase("en-US");
  if (kind === "document") {
    return textElement([{ text: `DOCUMENT  ·  ${owner}`, x: 132, y: 71 }], 18, 400, "#77766f", 1.5);
  }
  return [
    doubleStruckX(132, 53, 18, "#77766f"),
    textElement([{ text: `THREAD  ·  ${owner}`, x: 158, y: 71 }], 18, 400, "#77766f", 1.5),
  ].join("");
}

function doubleStruckX(x: number, y: number, size: number, stroke: string): string {
  const scale = size / 18;
  // U+1D54F outlined from the OFL-licensed STIX Two Math font so PNG cards do not depend on a math-font fallback.
  return `<g aria-label="𝕏" transform="translate(${x} ${y}) scale(${scale})" fill="${stroke}"><path d="M18.139 18L10.768 7.67L17.509 0L15.974 0L10.083 6.711L5.37 0L.137 0L7.151 9.999L.137 18L1.617 18L7.836 10.931L12.796 18Z"/><path d="M15.892 16.849L13.453 16.849L2.329 1.149L4.74 1.149" fill="none" stroke="${stroke}" stroke-width=".8"/></g>`;
}

export function productShareCardSvg(wordmarkDataUrl: string): string {
  return svgDocument([
    '<rect width="1200" height="630" fill="#ffffff"/>',
    brandWordmark(wordmarkDataUrl, 92, 43, 260, 64),
    textElement([
      { text: "Writing assistance", x: 92, y: 215 },
      { text: "without writing", x: 92, y: 293 },
      { text: "replacement.", x: 92, y: 371 },
    ], 72, 700, "#292927"),
    textElement([
      { text: "The final wording is always yours.", x: 92, y: 445 },
    ], 29, 400, "#696862"),
    '<rect x="92" y="548" width="1016" height="1" fill="#ebeae6"/>',
    textElement([{ text: "humanpenned.com", x: 92, y: 588 }], 20, 400, "#77766f"),
  ]);
}

function brandWordmark(dataUrl: string, x: number, y: number, width: number, height: number): string {
  if (!dataUrl.startsWith("data:image/svg+xml;base64,")) {
    throw new Error("The share-card wordmark must be an embedded SVG data URL.");
  }
  return `<image href="${escapeXml(dataUrl)}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMinYMid meet"/>`;
}

function fitTitle(title: string): { fontSize: number; lines: string[] } {
  for (const fontSize of [76, 70, 64, 58]) {
    const lines = wrapLines(title, 1016, fontSize);
    if (lines.length <= 3) return { fontSize, lines };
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
  const allTextIncluded = lines.join(" ") === words.join(" ");
  if (!allTextIncluded && lines.length > 0) {
    lines[lines.length - 1] = ellipsize(lines[lines.length - 1], maximumWidth, fontSize);
  } else if (lines.length > 0 && estimatedWidth(lines[lines.length - 1], fontSize) > maximumWidth) {
    lines[lines.length - 1] = ellipsize(lines[lines.length - 1], maximumWidth, fontSize);
  }
  return lines;
}

function ellipsize(value: string, maximumWidth: number, fontSize: number): string {
  let result = value;
  while (result && estimatedWidth(`${result}…`, fontSize) > maximumWidth) result = result.slice(0, -1);
  return `${result.trimEnd()}…`;
}

function estimatedWidth(value: string, fontSize: number): number {
  let units = 0;
  for (const character of value) {
    if (/\s/u.test(character)) units += .28;
    else if (/[ilI1.,'`:;!|]/u.test(character)) units += .27;
    else if (/[MW@%&#]/u.test(character)) units += .86;
    else if (/[A-Z0-9]/u.test(character)) units += .61;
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
