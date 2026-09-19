import { parseThread, threadAsText } from "./thread";
import type {
  DocumentKind,
  EvidenceAttestation,
  EvidenceDocument,
  EvidenceManifest,
  EvidenceManifestCore,
  EvidencePackage,
  PasteRange,
  ProvenanceEvent,
} from "../types";

export type EvidenceComposition = {
  totalCharacters: number;
  typedCharacters: number;
  quotedPasteCharacters: number;
  otherPasteCharacters: number;
  aiCharacters: number;
  spellcheckedCharacters: number;
  pastedPassages: Array<{
    text: string;
    quotedCharacters: number;
    totalCharacters: number;
    blockId?: string;
  }>;
};

export type LocalEvidenceChecks = {
  payloadMatches: boolean;
  contentMatches: boolean;
  writingMatches: boolean;
  eventChainMatches: boolean;
};

const encoder = new TextEncoder();

export function evidenceWriting(document: EvidenceDocument): string {
  return document.kind === "thread" ? threadAsText(document.content) : document.content;
}

export function evidencePayload(
  manifest: EvidenceManifestCore,
  document: EvidenceDocument,
  events: readonly ProvenanceEvent[],
): string {
  return canonicalJson({ manifest, document, events });
}

export async function evidencePayloadSha256(
  manifest: EvidenceManifestCore,
  document: EvidenceDocument,
  events: readonly ProvenanceEvent[],
): Promise<string> {
  return sha256Base64Url(evidencePayload(manifest, document, events));
}

export async function verifyEvidenceLocally(
  evidence: EvidencePackage,
  writing: string,
): Promise<LocalEvidenceChecks> {
  const core = manifestCore(evidence.manifest);
  const [payloadSha256, contentSha256, writingSha256, eventChainMatches] = await Promise.all([
    evidencePayloadSha256(core, evidence.document, evidence.events),
    sha256Base64Url(evidence.document.content),
    sha256Base64Url(writing),
    verifyEventChain(core, evidence.events),
  ]);
  return {
    payloadMatches: payloadSha256 === evidence.manifest.attestation.payloadSha256,
    contentMatches: contentSha256 === core.contentSha256,
    writingMatches: writingSha256 === core.writingSha256,
    eventChainMatches,
  };
}

export function attestationMatches(
  evidence: EvidencePackage,
  attestation: EvidenceAttestation,
): boolean {
  const manifest = evidence.manifest;
  return attestation.id === manifest.attestation.id &&
    attestation.payloadSha256 === manifest.attestation.payloadSha256 &&
    attestation.documentTitle === manifest.title &&
    attestation.documentKind === manifest.kind &&
    attestation.documentRevision === manifest.revision &&
    attestation.documentUpdatedAt === manifest.updatedAt &&
    attestation.generatedAt === manifest.generatedAt &&
    attestation.contentSha256 === manifest.contentSha256 &&
    attestation.finalEventHash === manifest.finalEventHash &&
    attestation.eventCount === manifest.eventCount;
}

export function analyzeEvidenceComposition(document: EvidenceDocument): EvidenceComposition {
  const sources = document.kind === "thread"
    ? parseThread(document.content).map((block) => ({ id: block.id, text: block.text }))
    : [{ id: undefined, text: document.content }];
  const rangesByBlock = new Map<string | undefined, PasteRange[]>();
  for (const range of document.pastedRanges) {
    const list = rangesByBlock.get(range.blockId) ?? [];
    list.push(range);
    rangesByBlock.set(range.blockId, list);
  }

  const result: EvidenceComposition = {
    totalCharacters: 0,
    typedCharacters: 0,
    quotedPasteCharacters: 0,
    otherPasteCharacters: 0,
    aiCharacters: 0,
    spellcheckedCharacters: 0,
    pastedPassages: [],
  };

  for (const source of sources) {
    const ranges = [...(rangesByBlock.get(source.id) ?? [])].sort((left, right) => left.from - right.from);
    validateCurrentRanges(source.text, ranges);
    const quoteMask = quotationMask(source.text);
    let trackedCharacters = 0;
    for (const range of ranges) {
      const length = range.to - range.from;
      trackedCharacters += length;
      if (range.sourceKind === "ai") {
        result.aiCharacters += length;
      } else if (range.sourceKind === "spellcheck") {
        result.spellcheckedCharacters += length;
      } else {
        let quotedCharacters = 0;
        for (let index = range.from; index < range.to; index += 1) {
          if (quoteMask[index]) quotedCharacters += 1;
        }
        result.quotedPasteCharacters += quotedCharacters;
        result.otherPasteCharacters += length - quotedCharacters;
        result.pastedPassages.push({
          text: source.text.slice(range.from, range.to),
          quotedCharacters,
          totalCharacters: length,
          blockId: source.id,
        });
      }
    }
    result.totalCharacters += source.text.length;
    result.typedCharacters += source.text.length - trackedCharacters;
  }
  return result;
}

export function parseEvidencePackage(
  manifestText: string,
  documentText: string,
  eventsText: string,
): EvidencePackage {
  const manifest = parseJson(manifestText, "manifest.json");
  const document = parseJson(documentText, "document.json");
  const events = parseJson(eventsText, "events.json");
  assertManifest(manifest);
  assertDocument(document);
  if (!Array.isArray(events)) throw new Error("events.json must contain an array.");
  assertEvents(events);
  if (manifest.kind !== document.kind || manifest.title !== document.title) {
    throw new Error("The document and manifest describe different writing.");
  }
  return { manifest, document, events };
}

export function manifestCore(manifest: EvidenceManifest): EvidenceManifestCore {
  const { attestation: _attestation, ...core } = manifest;
  return core;
}

export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return base64Url(new Uint8Array(digest));
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Evidence data contains a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  throw new Error("Evidence data contains a value that cannot be serialized.");
}

async function verifyEventChain(
  manifest: EvidenceManifestCore,
  events: readonly ProvenanceEvent[],
): Promise<boolean> {
  if (events.length !== manifest.eventCount) return false;
  let previousHash = "GENESIS";
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (
      event.sequence !== index + 1 ||
      event.previousHash !== previousHash ||
      typeof event.eventHash !== "string" ||
      typeof event.hashPayload !== "string"
    ) return false;
    const calculated = await sha256Base64Url(
      `${previousHash}\n${manifest.documentId}\n${event.sequence}\n${event.kind}\n${event.at}\n${event.hashPayload}`,
    );
    if (calculated !== event.eventHash) return false;
    previousHash = event.eventHash;
  }
  return previousHash === manifest.finalEventHash;
}

function quotationMask(text: string): Uint8Array {
  const mask = new Uint8Array(text.length);
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    if (/^\s{0,3}>/.test(text.slice(lineStart, lineEnd))) {
      mask.fill(1, lineStart, lineEnd);
    }
    if (newline === -1) break;
    lineStart = newline + 1;
  }

  markQuotePairs(text, mask, "“", "”");
  let straightStart: number | null = null;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '"' || isEscaped(text, index)) continue;
    if (straightStart === null) straightStart = index;
    else {
      mask.fill(1, straightStart, index + 1);
      straightStart = null;
    }
  }
  return mask;
}

function markQuotePairs(text: string, mask: Uint8Array, opening: string, closing: string) {
  let start: number | null = null;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === opening) start = index;
    if (text[index] === closing && start !== null) {
      mask.fill(1, start, index + 1);
      start = null;
    }
  }
}

function isEscaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) slashes += 1;
  return slashes % 2 === 1;
}

function validateCurrentRanges(text: string, ranges: readonly PasteRange[]) {
  let previousTo = 0;
  for (const range of ranges) {
    if (
      !Number.isInteger(range.from) ||
      !Number.isInteger(range.to) ||
      range.from < previousTo ||
      range.to <= range.from ||
      range.to > text.length ||
      (range.sourceKind !== undefined &&
        range.sourceKind !== "external" &&
        range.sourceKind !== "ai" &&
        range.sourceKind !== "spellcheck")
    ) throw new Error("The package contains invalid or overlapping provenance ranges.");
    previousTo = range.to;
  }
}

function parseJson(text: string, filename: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${filename} is not valid JSON.`);
  }
}

function assertManifest(value: unknown): asserts value is EvidenceManifest {
  if (!isRecord(value) || value.format !== "humanpenned-evidence-v4") {
    throw new Error("This is not a supported Human Penned evidence package.");
  }
  const requiredStrings = [
    "generatedAt", "documentId", "title", "kind", "createdAt", "updatedAt",
    "writingFile", "writingSha256", "contentSha256", "finalEventHash", "note",
  ];
  if (requiredStrings.some((key) => typeof value[key] !== "string")) {
    throw new Error("manifest.json is missing required evidence fields.");
  }
  if ((value.kind !== "document" && value.kind !== "thread") ||
    !Number.isInteger(value.revision) || !Number.isInteger(value.eventCount) ||
    !Array.isArray(value.contributors) ||
    !isRecord(value.attestation) || value.attestation.algorithm !== "SHA-256" ||
    typeof value.attestation.id !== "string" ||
    typeof value.attestation.payloadSha256 !== "string" ||
    typeof value.attestation.verificationUrl !== "string") {
    throw new Error("manifest.json contains invalid evidence fields.");
  }
  if (value.writingFile !== (value.kind === "thread" ? "writing.txt" : "writing.md")) {
    throw new Error("manifest.json names an unexpected writing file.");
  }
  for (const key of ["generatedAt", "createdAt", "updatedAt"] as const) {
    const date = value[key];
    if (typeof date !== "string" || Number.isNaN(Date.parse(date))) {
      throw new Error("manifest.json contains an invalid date.");
    }
  }
  if (value.contributors.some((contributor) =>
    !isRecord(contributor) ||
    (contributor.userId !== null && typeof contributor.userId !== "string") ||
    typeof contributor.name !== "string" ||
    typeof contributor.email !== "string"
  )) throw new Error("manifest.json contains a malformed contributor.");
  const totalKeys = [
    "typedCharacters", "pastedCharacters", "aiAssistedCharacters",
    "spellcheckedCharacters", "cutCharacters",
  ];
  const processTotals = value.processTotals;
  if (!isRecord(processTotals) ||
    totalKeys.some((key) => !Number.isInteger(processTotals[key]) || Number(processTotals[key]) < 0)) {
    throw new Error("manifest.json contains invalid process totals.");
  }
}

function assertDocument(value: unknown): asserts value is EvidenceDocument {
  if (!isRecord(value) ||
    typeof value.title !== "string" ||
    (value.kind !== "document" && value.kind !== "thread") ||
    typeof value.content !== "string" ||
    !Array.isArray(value.pastedRanges)) {
    throw new Error("document.json is malformed.");
  }
  if (value.pastedRanges.some((range) =>
    !isRecord(range) ||
    !Number.isInteger(range.from) ||
    !Number.isInteger(range.to) ||
    (range.blockId !== undefined && typeof range.blockId !== "string") ||
    (range.sourceEventId !== undefined && typeof range.sourceEventId !== "string") ||
    (range.sourceKind !== undefined && range.sourceKind !== "external" &&
      range.sourceKind !== "ai" && range.sourceKind !== "spellcheck")
  )) throw new Error("document.json contains a malformed provenance range.");
}

function assertEvents(events: unknown[]): asserts events is ProvenanceEvent[] {
  const kinds = new Set([
    "create", "type", "paste", "ai", "spellcheck", "move", "cut", "delete", "title", "thread",
  ]);
  for (const event of events) {
    if (!isRecord(event) ||
      typeof event.id !== "string" ||
      typeof event.kind !== "string" || !kinds.has(event.kind) ||
      typeof event.at !== "string" ||
      !Number.isInteger(event.sequence) ||
      typeof event.previousHash !== "string" ||
      typeof event.eventHash !== "string" ||
      typeof event.hashPayload !== "string") {
      throw new Error("events.json contains a malformed event.");
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
