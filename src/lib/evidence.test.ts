import { describe, expect, it } from "vitest";
import {
  analyzeEvidenceComposition,
  attestationMatches,
  canonicalJson,
  evidencePayloadSha256,
  parseEvidencePackage,
  sha256Base64Url,
  verifyEvidenceLocally,
} from "./evidence";
import type {
  EvidenceAttestation,
  EvidenceDocument,
  EvidenceManifest,
  EvidenceManifestCore,
  ProvenanceEvent,
} from "../types";

describe("evidence packages", () => {
  it("canonicalizes objects independently of key order", () => {
    expect(canonicalJson({ z: 1, a: { d: 2, c: 3 } }))
      .toBe(canonicalJson({ a: { c: 3, d: 2 }, z: 1 }));
  });

  it("separates pasted quotations from other pasted text", () => {
    const content = "Typed opening.\n> “A cited passage.”\nPasted assertion.";
    const quoteFrom = content.indexOf("“");
    const quoteTo = content.indexOf("”") + 1;
    const otherFrom = content.indexOf("Pasted assertion");
    const document: EvidenceDocument = {
      title: "Sources",
      kind: "document",
      content,
      pastedRanges: [
        { from: quoteFrom, to: quoteTo, sourceEventId: "quote" },
        { from: otherFrom, to: content.length, sourceEventId: "other" },
      ],
    };
    const result = analyzeEvidenceComposition(document);
    expect(result.quotedPasteCharacters).toBe(quoteTo - quoteFrom);
    expect(result.otherPasteCharacters).toBe(content.length - otherFrom);
    expect(result.typedCharacters).toBe(content.length - (quoteTo - quoteFrom) - (content.length - otherFrom));
  });

  it("counts AI and spellcheck ranges separately from external paste", () => {
    const result = analyzeEvidenceComposition({
      title: "Edits",
      kind: "document",
      content: "type fixed pasted",
      pastedRanges: [
        { from: 5, to: 10, sourceEventId: "spell", sourceKind: "spellcheck" },
        { from: 11, to: 17, sourceEventId: "ai", sourceKind: "ai" },
      ],
    });
    expect(result.spellcheckedCharacters).toBe(5);
    expect(result.aiCharacters).toBe(6);
    expect(result.otherPasteCharacters).toBe(0);
  });

  it("verifies the snapshot, writing file, and complete event chain", async () => {
    const document: EvidenceDocument = { title: "Draft", kind: "document", content: "Hello", pastedRanges: [] };
    const hashPayload = JSON.stringify({ kind: "document", title: "Draft" });
    const eventHash = await sha256Base64Url(`GENESIS\ndoc-1\n1\ncreate\n2026-08-18T12:00:00.000Z\n${hashPayload}`);
    const events: ProvenanceEvent[] = [{
      id: "event-1",
      kind: "create",
      at: "2026-08-18T12:00:00.000Z",
      sequence: 1,
      previousHash: "GENESIS",
      eventHash,
      hashPayload,
    }];
    const core = await coreFor(document, eventHash);
    const payloadSha256 = await evidencePayloadSha256(core, document, events);
    const manifest: EvidenceManifest = {
      ...core,
      attestation: {
        id: "abcdefghijklmnopqrstuvwxyzABCDEF",
        algorithm: "SHA-256",
        payloadSha256,
        verificationUrl: "https://humanpenned.com/verify",
      },
    };
    const checks = await verifyEvidenceLocally({ manifest, document, events }, "Hello");
    expect(checks).toEqual({
      payloadMatches: true,
      contentMatches: true,
      writingMatches: true,
      eventChainMatches: true,
    });

    const changedWriting = await verifyEvidenceLocally(
      { manifest, document, events },
      "Changed after export",
    );
    expect(changedWriting.writingMatches).toBe(false);

    const changedEvents = await verifyEvidenceLocally(
      { manifest, document, events: [{ ...events[0], hashPayload: "{}" }] },
      "Hello",
    );
    expect(changedEvents.payloadMatches).toBe(false);
    expect(changedEvents.eventChainMatches).toBe(false);
  });

  it("rejects unsupported legacy packages clearly", () => {
    expect(() => parseEvidencePackage(
      JSON.stringify({ format: "humanpenned-evidence-v3" }),
      "{}",
      "[]",
    )).toThrow("not a supported Human Penned evidence package");
  });

  it("requires the public attestation to match the exported snapshot metadata", async () => {
    const document: EvidenceDocument = { title: "Draft", kind: "document", content: "Hello", pastedRanges: [] };
    const core = await coreFor(document, "event-hash");
    const manifest: EvidenceManifest = {
      ...core,
      attestation: {
        id: "abcdefghijklmnopqrstuvwxyzABCDEF",
        algorithm: "SHA-256",
        payloadSha256: "payload-hash",
        verificationUrl: "https://humanpenned.com/verify",
      },
    };
    const attestation: EvidenceAttestation = {
      id: manifest.attestation.id,
      payloadSha256: manifest.attestation.payloadSha256,
      documentTitle: core.title,
      documentKind: core.kind,
      documentRevision: core.revision,
      documentUpdatedAt: core.updatedAt,
      generatedAt: core.generatedAt,
      contentSha256: core.contentSha256,
      finalEventHash: core.finalEventHash,
      eventCount: core.eventCount,
    };
    expect(attestationMatches({ manifest, document, events: [] }, attestation)).toBe(true);
    expect(attestationMatches({ manifest, document, events: [] }, { ...attestation, documentRevision: 8 })).toBe(false);
  });
});

async function coreFor(document: EvidenceDocument, finalEventHash: string): Promise<EvidenceManifestCore> {
  return {
    format: "humanpenned-evidence-v4",
    generatedAt: "2026-08-18T12:30:00.000Z",
    documentId: "doc-1",
    title: document.title,
    kind: document.kind,
    revision: 2,
    createdAt: "2026-08-18T12:00:00.000Z",
    updatedAt: "2026-08-18T12:20:00.000Z",
    writingFile: "writing.md",
    writingSha256: await sha256Base64Url(document.content),
    contentSha256: await sha256Base64Url(document.content),
    finalEventHash,
    eventCount: 1,
    contributors: [],
    processTotals: {
      typedCharacters: 5,
      pastedCharacters: 0,
      aiAssistedCharacters: 0,
      spellcheckedCharacters: 0,
      cutCharacters: 0,
    },
    note: "Process evidence, not proof.",
  };
}
