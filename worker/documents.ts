import { randomToken, sha256 } from "./crypto";
import { HttpError, json, readJson } from "./http";
import {
  applyPasteRangeEvents,
  rebuildPasteRanges,
  restoredPasteRanges,
} from "../src/lib/pasteRanges";
import { injectSharedMetadata, sharedDescription } from "../src/lib/sharedMeta";
import { documentShareCardSvg, SHARE_CARD_DESIGN_VERSION } from "../src/lib/shareCard";
import {
  evidencePayloadSha256,
  evidenceWriting,
  sha256Base64Url,
} from "../src/lib/evidence";
import { loadBrandWordmark, shareCardResponse } from "./share-card";
import type {
  EvidenceAttestation,
  EvidenceDocument,
  EvidenceManifestCore,
  PasteRange,
  ProvenanceEvent,
} from "../src/types";
import type {
  AccessDocumentRow,
  AppEnv,
  DocumentAccessRole,
  DocumentKind,
  DocumentRow,
  IncomingEvent,
  UserRow,
} from "./types";

type SaveBody = {
  revision: number;
  title: string;
  content: string;
  events: IncomingEvent[];
};

type CreateBody = { kind: DocumentKind; title?: string };

const MAX_CONTENT_BYTES = 2_000_000;
const MAX_EVENTS_PER_SAVE = 500;

type EventRow = {
  client_event_id: string;
  sequence: number;
  kind: string;
  occurred_at: string;
  payload: string;
  previous_hash: string;
  event_hash: string;
  author_user_id: string | null;
  author_name: string | null;
  author_email: string | null;
};

type EvidenceAttestationRow = {
  id: string;
  document_title: string;
  document_kind: DocumentKind;
  document_revision: number;
  document_updated_at: string;
  generated_at: string;
  payload_sha256: string;
  content_sha256: string;
  final_event_hash: string;
  event_count: number;
};

type CollaboratorRole = "editor" | "viewer";

function publicDocument(row: AccessDocumentRow) {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    content: row.content,
    pastedRanges: JSON.parse(row.pasted_ranges) as unknown,
    revision: row.revision,
    lastEventHash: row.last_event_hash,
    typedCharacters: row.typed_characters,
    pastedCharacters: row.pasted_characters,
    aiCharacters: row.ai_characters,
    spellcheckedCharacters: row.spellchecked_characters,
    cutCharacters: row.cut_characters,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    accessRole: row.access_role,
    owner: {
      id: row.owner_id,
      name: row.owner_name,
      email: row.owner_email,
    },
  };
}

function validateKind(value: unknown): DocumentKind {
  if (value !== "document" && value !== "thread") {
    throw new HttpError(400, "Document kind must be 'document' or 'thread'.");
  }
  return value;
}

function cleanTitle(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Title must be text.");
  const title = value.trim().slice(0, 180);
  return title || "Untitled";
}

function validateEvents(value: unknown): IncomingEvent[] {
  if (!Array.isArray(value) || value.length > MAX_EVENTS_PER_SAVE) {
    throw new HttpError(400, `A save may include at most ${MAX_EVENTS_PER_SAVE} events.`);
  }
  const allowed = new Set(["type", "paste", "ai", "spellcheck", "move", "cut", "delete", "title", "thread"]);
  return value.map((candidate) => {
    if (!candidate || typeof candidate !== "object") {
      throw new HttpError(400, "Each provenance event must be an object.");
    }
    const event = candidate as IncomingEvent;
    if (
      typeof event.id !== "string" ||
      event.id.length > 100 ||
      !allowed.has(event.kind) ||
      typeof event.at !== "string" ||
      Number.isNaN(Date.parse(event.at))
    ) {
      throw new HttpError(400, "A provenance event is malformed.");
    }
    const changes = event.changes ?? [];
    if (!Array.isArray(changes) || changes.length > 100) {
      throw new HttpError(400, "A provenance event contains too many changes.");
    }
    for (const change of changes) {
      if (
        !Number.isInteger(change.from) ||
        !Number.isInteger(change.to) ||
        change.from < 0 ||
        change.to < change.from ||
        typeof change.inserted !== "string" ||
        typeof change.removed !== "string"
      ) {
        throw new HttpError(400, "A provenance change is malformed.");
      }
    }
    const normalized = { ...event, changes };
    if (normalized.kind === "move") {
      try {
        restoredPasteRanges(normalized);
      } catch (error) {
        throw new HttpError(
          400,
          error instanceof Error ? error.message : "An internal transfer is malformed.",
        );
      }
    }
    return normalized;
  });
}

export async function accessibleDocument(
  env: AppEnv,
  userId: string,
  id: string,
): Promise<AccessDocumentRow> {
  const row = await env.DB.prepare(
    `SELECT
       documents.*,
       CASE WHEN documents.user_id = ? THEN 'owner' ELSE document_members.role END AS access_role,
       owner.id AS owner_id,
       owner.name AS owner_name,
       owner.email AS owner_email
     FROM documents
     JOIN users AS owner ON owner.id = documents.user_id
     LEFT JOIN document_members
       ON document_members.document_id = documents.id AND document_members.user_id = ?
     WHERE documents.id = ?
       AND (documents.user_id = ? OR document_members.user_id IS NOT NULL)`,
  )
    .bind(userId, userId, id, userId)
    .first<AccessDocumentRow>();
  if (!row) throw new HttpError(404, "Document not found.");
  return row;
}

function requireRole(
  document: AccessDocumentRow,
  allowed: readonly DocumentAccessRole[],
): void {
  if (!allowed.includes(document.access_role)) {
    throw new HttpError(403, "You do not have permission to do that.");
  }
}

async function storedEvents(env: AppEnv, documentId: string): Promise<ProvenanceEvent[]> {
  const result = await env.DB.prepare(
    `SELECT client_event_id, sequence, kind, occurred_at, payload, previous_hash, event_hash,
            author_user_id, author_name, author_email
     FROM document_events WHERE document_id = ? ORDER BY sequence ASC`,
  )
    .bind(documentId)
    .all<EventRow>();
  return result.results.map((event) => {
    const payload = JSON.parse(event.payload) as Pick<ProvenanceEvent, "changes" | "detail">;
    return {
      id: event.client_event_id,
      sequence: event.sequence,
      kind: event.kind as ProvenanceEvent["kind"],
      at: event.occurred_at,
      changes: payload.changes,
      detail: payload.detail,
      previousHash: event.previous_hash,
      eventHash: event.event_hash,
      hashPayload: event.payload,
      author: event.author_name && event.author_email
        ? {
            userId: event.author_user_id,
            name: event.author_name,
            email: event.author_email,
          }
        : undefined,
    };
  });
}

function storedPasteRanges(value: string): PasteRange[] {
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed)) throw new Error("Stored pasted ranges are malformed.");
  return parsed as PasteRange[];
}

function validatePasteRanges(
  kind: DocumentKind,
  content: string,
  ranges: readonly PasteRange[],
) {
  let blockLengths: Map<string, number> | null = null;
  if (kind === "thread") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content) as unknown;
    } catch {
      throw new HttpError(400, "Thread content is malformed.");
    }
    if (!Array.isArray(parsed)) throw new HttpError(400, "Thread content is malformed.");
    blockLengths = new Map<string, number>();
    for (const block of parsed) {
      if (
        !block ||
        typeof block !== "object" ||
        typeof (block as { id?: unknown }).id !== "string" ||
        typeof (block as { text?: unknown }).text !== "string"
      ) {
        throw new HttpError(400, "Thread content contains an invalid post.");
      }
      blockLengths.set(
        (block as { id: string }).id,
        (block as { text: string }).text.length,
      );
    }
  }

  for (const range of ranges) {
    const limit = blockLengths
      ? range.blockId === undefined
        ? -1
        : (blockLengths.get(range.blockId) ?? -1)
      : content.length;
    if (
      !Number.isInteger(range.from) ||
      !Number.isInteger(range.to) ||
      range.from < 0 ||
      range.to <= range.from ||
      range.to > limit ||
      (kind === "document" && range.blockId !== undefined) ||
      typeof range.sourceEventId !== "string" ||
      range.sourceEventId.length === 0 ||
      range.sourceEventId.length > 100 ||
      (range.sourceKind !== undefined &&
        range.sourceKind !== "external" &&
        range.sourceKind !== "ai" &&
        range.sourceKind !== "spellcheck")
    ) {
      throw new Error("Canonical pasted ranges are inconsistent with the document.");
    }
  }
}

export async function listDocuments(
  request: Request,
  env: AppEnv,
  user: UserRow,
): Promise<Response> {
  const archived = new URL(request.url).searchParams.get("archived") === "true";
  const condition = archived ? "documents.archived_at IS NOT NULL" : "documents.archived_at IS NULL";
  const result = await env.DB.prepare(
    `SELECT
       documents.*,
       CASE WHEN documents.user_id = ? THEN 'owner' ELSE document_members.role END AS access_role,
       owner.id AS owner_id,
       owner.name AS owner_name,
       owner.email AS owner_email
     FROM documents
     JOIN users AS owner ON owner.id = documents.user_id
     LEFT JOIN document_members
       ON document_members.document_id = documents.id AND document_members.user_id = ?
     WHERE (documents.user_id = ? OR document_members.user_id IS NOT NULL)
       AND ${condition}
     ORDER BY documents.updated_at DESC`,
  )
    .bind(user.id, user.id, user.id)
    .all<AccessDocumentRow>();
  return json({ documents: result.results.map(publicDocument) });
}

export async function createDocument(
  request: Request,
  env: AppEnv,
  user: UserRow,
): Promise<Response> {
  const body = await readJson<CreateBody>(request);
  const kind = validateKind(body.kind);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const title = body.title ? cleanTitle(body.title) : kind === "thread" ? "New thread" : "Untitled";
  const content = kind === "thread" ? JSON.stringify([{ id: crypto.randomUUID(), text: "" }]) : "";
  const clientEventId = crypto.randomUUID();
  const author = { userId: user.id, name: user.name, email: user.email };
  const payload = JSON.stringify({ kind, title, author });
  const eventHash = await sha256(`GENESIS\n${id}\n1\ncreate\n${now}\n${payload}`);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO documents (
        id, user_id, title, kind, content, pasted_ranges, provenance_version, revision,
        last_event_sequence, last_event_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '[]', 2, 0, 1, ?, ?, ?)`,
    ).bind(id, user.id, title, kind, content, eventHash, now, now),
    env.DB.prepare(
      `INSERT INTO document_events (
        id, client_event_id, document_id, sequence, kind, occurred_at,
        payload, previous_hash, event_hash, created_at,
        author_user_id, author_name, author_email
      ) VALUES (?, ?, ?, 1, 'create', ?, ?, 'GENESIS', ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      clientEventId,
      id,
      now,
      payload,
      eventHash,
      now,
      user.id,
      user.name,
      user.email,
    ),
  ]);

  return json(
    publicDocument({
      id,
      user_id: user.id,
      title,
      kind,
      content,
      pasted_ranges: "[]",
      provenance_version: 2,
      revision: 0,
      last_event_sequence: 1,
      last_event_hash: eventHash,
      typed_characters: 0,
      pasted_characters: 0,
      ai_characters: 0,
      spellchecked_characters: 0,
      cut_characters: 0,
      archived_at: null,
      created_at: now,
      updated_at: now,
      link_sharing_enabled: 0,
      public_token: null,
      access_role: "owner",
      owner_id: user.id,
      owner_name: user.name,
      owner_email: user.email,
    }),
    { status: 201 },
  );
}

export async function getDocument(env: AppEnv, user: UserRow, id: string): Promise<Response> {
  return json({ document: publicDocument(await accessibleDocument(env, user.id, id)) });
}

export async function saveDocument(
  request: Request,
  env: AppEnv,
  user: UserRow,
  id: string,
  context: ExecutionContext,
): Promise<Response> {
  const body = await readJson<SaveBody>(request);
  const existing = await accessibleDocument(env, user.id, id);
  requireRole(existing, ["owner", "editor"]);
  if (!Number.isInteger(body.revision) || body.revision < 0) {
    throw new HttpError(400, "Revision must be a non-negative integer.");
  }
  if (body.revision !== existing.revision) {
    throw new HttpError(409, "This document changed elsewhere. Reload before saving again.");
  }
  if (typeof body.content !== "string" || new TextEncoder().encode(body.content).length > MAX_CONTENT_BYTES) {
    throw new HttpError(413, "This document is larger than the 2 MB limit.");
  }
  const title = cleanTitle(body.title);
  const events = validateEvents(body.events);
  const accepted = acceptedCorrections(events);
  const acceptanceJson = JSON.stringify(accepted);
  const pastedRanges = existing.provenance_version < 2
    ? rebuildPasteRanges(existing.kind, [...await storedEvents(env, id), ...events])
    : applyPasteRangeEvents(existing.kind, storedPasteRanges(existing.pasted_ranges), events);
  validatePasteRanges(existing.kind, body.content, pastedRanges);
  const now = new Date().toISOString();
  const saveId = crypto.randomUUID();
  let sequence = existing.last_event_sequence;
  let previousHash = existing.last_event_hash || "GENESIS";
  let typedCharacters = 0;
  let pastedCharacters = 0;
  let aiCharacters = 0;
  let spellcheckedCharacters = 0;
  let cutCharacters = 0;
  const eventRows: Array<IncomingEvent & { sequence: number; payload: string; hash: string; previous: string }> = [];

  for (const event of events) {
    sequence += 1;
    const normalized = {
      changes: event.changes ?? [],
      detail: event.detail ?? null,
      author: { userId: user.id, name: user.name, email: user.email },
    };
    const payload = JSON.stringify(normalized);
    const eventHash = await sha256(
      `${previousHash}\n${id}\n${sequence}\n${event.kind}\n${event.at}\n${payload}`,
    );
    for (const change of event.changes ?? []) {
      if (event.kind === "paste") pastedCharacters += change.inserted.length;
      else if (event.kind === "ai") aiCharacters += change.inserted.length;
      else if (event.kind === "spellcheck") spellcheckedCharacters += change.inserted.length;
      else if (event.kind === "type") typedCharacters += change.inserted.length;
      if (event.kind === "cut") cutCharacters += change.removed.length;
    }
    eventRows.push({ ...event, sequence, payload, hash: eventHash, previous: previousHash });
    previousHash = eventHash;
  }

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE documents SET
        title = ?, content = ?, pasted_ranges = ?, provenance_version = 2, revision = revision + 1,
        last_save_id = ?, last_event_sequence = ?, last_event_hash = ?,
        typed_characters = typed_characters + ?,
        pasted_characters = pasted_characters + ?,
        ai_characters = ai_characters + ?,
        spellchecked_characters = spellchecked_characters + ?,
        cut_characters = cut_characters + ?, updated_at = ?
       WHERE id = ? AND revision = ?
         AND NOT EXISTS (
           SELECT 1 FROM json_each(?) AS correction WHERE NOT EXISTS (
             SELECT 1 FROM review_suggestions AS note WHERE note.id = correction.value ->> 'id'
             AND note.document_id = documents.id AND note.user_id = ? AND note.status = 'open'
             AND note.replacement = correction.value ->> 'inserted' AND note.quote = correction.value ->> 'removed'
             AND (note.context_before IS NULL OR note.block_id IS (correction.value ->> 'blockId'))
           )
         )
         AND (
           user_id = ? OR EXISTS (
             SELECT 1 FROM document_members
             WHERE document_members.document_id = documents.id
               AND document_members.user_id = ?
               AND document_members.role = 'editor'
           )
         )`,
    ).bind(
      title,
      body.content,
      JSON.stringify(pastedRanges),
      saveId,
      sequence,
      previousHash,
      typedCharacters,
      pastedCharacters,
      aiCharacters,
      spellcheckedCharacters,
      cutCharacters,
      now,
      id,
      body.revision,
      acceptanceJson,
      user.id,
      user.id,
      user.id,
    ),
  ];
  if (accepted.length) {
    statements.push(env.DB.prepare(`UPDATE review_suggestions SET status = 'accepted', updated_at = ?
      WHERE document_id = ? AND user_id = ? AND status = 'open'
        AND id IN (SELECT value ->> 'id' FROM json_each(?))
        AND EXISTS (SELECT 1 FROM documents WHERE id = ? AND last_save_id = ?)`)
      .bind(now, id, user.id, acceptanceJson, id, saveId));
  }

  for (const event of eventRows) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO document_events (
          id, client_event_id, document_id, sequence, kind, occurred_at,
          payload, previous_hash, event_hash, created_at,
          author_user_id, author_name, author_email
        )
        SELECT ?, ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        FROM documents WHERE id = ? AND last_save_id = ?`,
      ).bind(
        crypto.randomUUID(),
        event.id,
        event.sequence,
        event.kind,
        event.at,
        event.payload,
        event.previous,
        event.hash,
        now,
        user.id,
        user.name,
        user.email,
        id,
        saveId,
      ),
    );
  }

  const results = await env.DB.batch(statements);
  if (results[0].meta.changes !== 1) {
    throw new HttpError(409, "The draft or a suggestion changed elsewhere. Reload before saving again.");
  }

  context.waitUntil(
    env.DOCUMENT_ROOMS.getByName(id)
      .broadcastRevision(existing.revision + 1, user.name)
      .catch((error: unknown) => console.error("Document revision broadcast failed", error)),
  );

  return getDocument(env, user, id);
}

function acceptedCorrections(events: IncomingEvent[]) {
  const ids = new Set<string>();
  return events.flatMap((event) => {
    if (event.kind !== "ai" || event.detail?.operation !== "accepted-suggestion") return [];
    const id = event.detail.suggestionId;
    const change = event.changes?.[0];
    if (typeof id !== "string" || ids.has(id) || event.changes?.length !== 1 || !change) {
      throw new HttpError(400, "An accepted correction must match a single open suggestion.");
    }
    ids.add(id);
    return [{ id, inserted: change.inserted, removed: change.removed, blockId: change.blockId ?? null }];
  });
}

export async function setArchived(
  request: Request,
  env: AppEnv,
  user: UserRow,
  id: string,
): Promise<Response> {
  const body = await readJson<{ archived: boolean }>(request);
  if (typeof body.archived !== "boolean") throw new HttpError(400, "Archived must be true or false.");
  const now = new Date().toISOString();
  const result = await env.DB.prepare(
    "UPDATE documents SET archived_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?",
  )
    .bind(body.archived ? now : null, now, id, user.id)
    .run();
  if (result.meta.changes !== 1) throw new HttpError(404, "Document not found.");
  return json({ ok: true });
}

export async function documentEvents(env: AppEnv, user: UserRow, id: string): Promise<Response> {
  const document = await accessibleDocument(env, user.id, id);
  const events = await storedEvents(env, id);
  return json({
    document: publicDocument(document),
    events,
  });
}

export async function evidencePackage(
  request: Request,
  env: AppEnv,
  user: UserRow,
  id: string,
): Promise<Response> {
  const document = await accessibleDocument(env, user.id, id);
  const events = await storedEvents(env, id);
  const pastedRanges = document.provenance_version < 2
    ? rebuildPasteRanges(document.kind, events)
    : storedPasteRanges(document.pasted_ranges);
  validatePasteRanges(document.kind, document.content, pastedRanges);
  const evidenceDocument: EvidenceDocument = {
    title: document.title,
    kind: document.kind,
    content: document.content,
    pastedRanges,
  };
  const writingFile = document.kind === "thread" ? "writing.txt" : "writing.md";
  const writing = evidenceWriting(evidenceDocument);
  const [contentHash, writingHash] = await Promise.all([
    sha256Base64Url(document.content),
    sha256Base64Url(writing),
  ]);
  const contributors = Array.from(
    new Map(
      events
        .filter((event) => event.author)
        .map((event) => [event.author!.userId ?? event.author!.email, event.author!]),
    ).values(),
  );
  const generatedAt = new Date().toISOString();
  const manifestCore: EvidenceManifestCore = {
    format: "humanpenned-evidence-v4",
    generatedAt,
    documentId: document.id,
    title: document.title,
    kind: document.kind,
    revision: document.revision,
    createdAt: document.created_at,
    updatedAt: document.updated_at,
    writingFile,
    writingSha256: writingHash,
    contentSha256: contentHash,
    finalEventHash: document.last_event_hash,
    eventCount: events.length,
    contributors,
    processTotals: {
      typedCharacters: document.typed_characters,
      pastedCharacters: document.pasted_characters,
      aiAssistedCharacters: document.ai_characters,
      spellcheckedCharacters: document.spellchecked_characters,
      cutCharacters: document.cut_characters,
    },
    note: "This package records how text entered Human Penned and provides a tamper-evident event chain. It is evidence of process, not absolute proof of authorship.",
  };
  const payloadSha256 = await evidencePayloadSha256(manifestCore, evidenceDocument, events);
  const attestationId = randomToken(24);
  await env.DB.prepare(
    `INSERT INTO evidence_attestations (
       id, document_id, created_by_user_id, document_title, document_kind,
       document_revision, document_updated_at, generated_at, payload_sha256,
       content_sha256, final_event_hash, event_count
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    attestationId,
    document.id,
    user.id,
    document.title,
    document.kind,
    document.revision,
    document.updated_at,
    generatedAt,
    payloadSha256,
    contentHash,
    document.last_event_hash,
    events.length,
  ).run();
  const origin = new URL(request.url).origin;
  return json({
    manifest: {
      ...manifestCore,
      attestation: {
        id: attestationId,
        algorithm: "SHA-256",
        payloadSha256,
        verificationUrl: `${origin}/verify`,
      },
    },
    document: evidenceDocument,
    events,
  });
}

export async function publicEvidenceAttestation(
  env: AppEnv,
  id: string,
): Promise<Response> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(id)) throw new HttpError(404, "Evidence attestation not found.");
  const row = await env.DB.prepare(
    `SELECT id, document_title, document_kind, document_revision, document_updated_at,
            generated_at, payload_sha256, content_sha256, final_event_hash, event_count
     FROM evidence_attestations WHERE id = ?`,
  ).bind(id).first<EvidenceAttestationRow>();
  if (!row) throw new HttpError(404, "Evidence attestation not found.");
  const attestation: EvidenceAttestation = {
    id: row.id,
    payloadSha256: row.payload_sha256,
    documentTitle: row.document_title,
    documentKind: row.document_kind,
    documentRevision: row.document_revision,
    documentUpdatedAt: row.document_updated_at,
    generatedAt: row.generated_at,
    contentSha256: row.content_sha256,
    finalEventHash: row.final_event_hash,
    eventCount: row.event_count,
  };
  return json({ attestation }, { headers: { "cache-control": "no-store" } });
}

type MemberRow = {
  id: string;
  name: string;
  email: string;
  role: CollaboratorRole;
};

type InvitationRow = {
  id: string;
  email: string;
  role: CollaboratorRole;
};

async function sharingResponse(
  request: Request,
  env: AppEnv,
  document: AccessDocumentRow,
): Promise<Response> {
  const [members, invitations] = await Promise.all([
    env.DB.prepare(
      `SELECT users.id, users.name, users.email, document_members.role
       FROM document_members
       JOIN users ON users.id = document_members.user_id
       WHERE document_members.document_id = ?
       ORDER BY users.name COLLATE NOCASE`,
    ).bind(document.id).all<MemberRow>(),
    env.DB.prepare(
      `SELECT id, email, role
       FROM document_invitations
       WHERE document_id = ?
       ORDER BY email COLLATE NOCASE`,
    ).bind(document.id).all<InvitationRow>(),
  ]);
  const linkUrl = document.link_sharing_enabled && document.public_token
    ? `${new URL(request.url).origin}/shared/${document.public_token}`
    : null;
  return json({
    linkEnabled: document.link_sharing_enabled === 1,
    linkUrl,
    collaborators: [
      ...members.results.map((member) => ({ ...member, type: "member" as const })),
      ...invitations.results.map((invitation) => ({
        ...invitation,
        name: null,
        type: "invitation" as const,
      })),
    ],
  });
}

function collaboratorRole(value: unknown): CollaboratorRole {
  if (value !== "editor" && value !== "viewer") {
    throw new HttpError(400, "Role must be editor or viewer.");
  }
  return value;
}

function normalizedEmail(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Email must be text.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new HttpError(400, "Enter a valid email address.");
  }
  return email;
}

export async function documentSharing(
  request: Request,
  env: AppEnv,
  user: UserRow,
  id: string,
): Promise<Response> {
  const document = await accessibleDocument(env, user.id, id);
  requireRole(document, ["owner"]);

  if (request.method === "GET") return sharingResponse(request, env, document);

  if (request.method === "PATCH") {
    const body = await readJson<{ enabled?: unknown }>(request);
    if (typeof body.enabled !== "boolean") {
      throw new HttpError(400, "Link sharing must be enabled or disabled.");
    }
    const token = body.enabled
      ? document.link_sharing_enabled && document.public_token
        ? document.public_token
        : randomToken()
      : null;
    const result = await env.DB.prepare(
      `UPDATE documents
       SET link_sharing_enabled = ?, public_token = ?
       WHERE id = ? AND user_id = ?`,
    ).bind(body.enabled ? 1 : 0, token, id, user.id).run();
    if (result.meta.changes !== 1) throw new HttpError(404, "Document not found.");
    return sharingResponse(request, env, {
      ...document,
      link_sharing_enabled: body.enabled ? 1 : 0,
      public_token: token,
    });
  }

  if (request.method === "POST") {
    const body = await readJson<{ email?: unknown; role?: unknown }>(request);
    const email = normalizedEmail(body.email);
    const role = collaboratorRole(body.role);
    if (email === document.owner_email.toLowerCase()) {
      throw new HttpError(400, "The document owner already has full access.");
    }
    const now = new Date().toISOString();
    const invitedUser = await env.DB.prepare(
      "SELECT id FROM users WHERE email = ? COLLATE NOCASE",
    ).bind(email).first<{ id: string }>();
    if (invitedUser) {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO document_members (
             document_id, user_id, role, invited_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(document_id, user_id) DO UPDATE SET
             role = excluded.role,
             invited_by = excluded.invited_by,
             updated_at = excluded.updated_at`,
        ).bind(id, invitedUser.id, role, user.id, now, now),
        env.DB.prepare(
          "DELETE FROM document_invitations WHERE document_id = ? AND email = ? COLLATE NOCASE",
        ).bind(id, email),
      ]);
    } else {
      await env.DB.prepare(
        `INSERT INTO document_invitations (
           id, document_id, email, role, invited_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(document_id, email) DO UPDATE SET
           role = excluded.role,
           invited_by = excluded.invited_by,
           updated_at = excluded.updated_at`,
      ).bind(crypto.randomUUID(), id, email, role, user.id, now, now).run();
    }
    return sharingResponse(request, env, document);
  }

  if (request.method === "DELETE") {
    const body = await readJson<{ type?: unknown; id?: unknown }>(request);
    if ((body.type !== "member" && body.type !== "invitation") || typeof body.id !== "string") {
      throw new HttpError(400, "The collaborator removal request is malformed.");
    }
    const statement = body.type === "member"
      ? env.DB.prepare(
          "DELETE FROM document_members WHERE document_id = ? AND user_id = ?",
        )
      : env.DB.prepare(
          "DELETE FROM document_invitations WHERE document_id = ? AND id = ?",
        );
    const result = await statement.bind(id, body.id).run();
    if (result.meta.changes !== 1) throw new HttpError(404, "Collaborator not found.");
    return sharingResponse(request, env, document);
  }

  throw new HttpError(405, "Method not allowed.");
}

export async function documentLive(
  request: Request,
  env: AppEnv,
  user: UserRow,
  id: string,
): Promise<Response> {
  const document = await accessibleDocument(env, user.id, id);
  return roomConnection(request, env, document.id, document.access_role === "viewer" ? undefined : user.id);
}

type PublicDocumentRow = Pick<
  DocumentRow,
  | "id"
  | "title"
  | "kind"
  | "content"
  | "pasted_ranges"
  | "provenance_version"
  | "revision"
  | "typed_characters"
  | "pasted_characters"
  | "ai_characters"
  | "spellchecked_characters"
  | "cut_characters"
  | "updated_at"
> & {
  owner_id: string;
  owner_name: string;
};

async function sharedDocumentByToken(env: AppEnv, token: string): Promise<PublicDocumentRow> {
  if (!/^[A-Za-z0-9_-]{40,64}$/u.test(token)) {
    throw new HttpError(404, "Shared document not found.");
  }
  const row = await env.DB.prepare(
    `SELECT
       documents.id, documents.title, documents.kind, documents.content,
       documents.pasted_ranges, documents.provenance_version,
       documents.revision, documents.typed_characters, documents.pasted_characters,
       documents.ai_characters, documents.spellchecked_characters,
       documents.cut_characters, documents.updated_at,
       users.id AS owner_id, users.name AS owner_name
     FROM documents
     JOIN users ON users.id = documents.user_id
     WHERE documents.public_token = ? AND documents.link_sharing_enabled = 1`,
  ).bind(token).first<PublicDocumentRow>();
  if (!row) throw new HttpError(404, "Shared document not found.");
  return row;
}

export async function publicSharedDocument(request: Request, env: AppEnv, token: string): Promise<Response> {
  const document = await sharedDocumentByToken(env, token);
  const includeProvenance = new URL(request.url).searchParams.get("provenance") === "1";
  let provenance = null;
  if (includeProvenance) {
    const pastedRanges = document.provenance_version < 2
      ? rebuildPasteRanges(document.kind, await storedEvents(env, document.id))
      : storedPasteRanges(document.pasted_ranges);
    validatePasteRanges(document.kind, document.content, pastedRanges);
    provenance = {
      pastedRanges,
      typedCharacters: document.typed_characters,
      pastedCharacters: document.pasted_characters,
      aiCharacters: document.ai_characters,
      spellcheckedCharacters: document.spellchecked_characters,
      cutCharacters: document.cut_characters,
    };
  }
  return json({
    document: {
      id: document.id,
      title: document.title,
      kind: document.kind,
      content: document.content,
      revision: document.revision,
      updatedAt: document.updated_at,
      provenance,
      owner: {
        id: document.owner_id,
        name: document.owner_name,
      },
    },
  });
}

export async function publicSharedPage(request: Request, env: AppEnv, token: string): Promise<Response> {
  const document = await sharedDocumentByToken(env, token);
  const shell = await env.ASSETS.fetch(new Request(new URL("/", request.url)));
  if (!shell.ok) {
    throw new Error(`The shared-page app shell returned ${shell.status}.`);
  }
  const canonicalUrl = `${new URL(request.url).origin}/shared/${encodeURIComponent(token)}`;
  const cardUrl = `${canonicalUrl}/card/${document.revision}.png?v=${SHARE_CARD_DESIGN_VERSION}`;
  const title = document.title.trim() || "Untitled";
  const html = injectSharedMetadata(await shell.text(), {
    title,
    description: sharedDescription(document.kind, document.content, document.owner_name),
    canonicalUrl,
    imageUrl: cardUrl,
    imageAlt: `Preview of ${title} by ${document.owner_name}.`,
  });
  const headers = new Headers(shell.headers);
  headers.set("cache-control", "no-store");
  headers.delete("content-length");
  headers.delete("etag");
  return new Response(request.method === "HEAD" ? null : html, {
    status: 200,
    headers,
  });
}

export async function publicSharedCard(
  request: Request,
  env: AppEnv,
  token: string,
  requestedRevision: number,
): Promise<Response> {
  const document = await sharedDocumentByToken(env, token);
  if (document.revision !== requestedRevision) {
    const current = new URL(request.url);
    current.pathname = `/shared/${encodeURIComponent(token)}/card/${document.revision}.png`;
    return Response.redirect(current, 302);
  }
  const wordmarkDataUrl = await loadBrandWordmark(request, env);
  return shareCardResponse(request, env, documentShareCardSvg({
    title: document.title,
    ownerName: document.owner_name,
    kind: document.kind,
    content: document.content,
  }, wordmarkDataUrl));
}

export async function publicSharedLive(
  request: Request,
  env: AppEnv,
  token: string,
): Promise<Response> {
  const document = await sharedDocumentByToken(env, token);
  return roomConnection(request, env, document.id);
}

function roomConnection(request: Request, env: AppEnv, id: string, reviewer?: string): Promise<Response> {
  const internal = new URL("/live", request.url);
  if (reviewer) internal.searchParams.set("reviewUser", reviewer);
  return env.DOCUMENT_ROOMS.getByName(id).fetch(new Request(internal, request));
}
