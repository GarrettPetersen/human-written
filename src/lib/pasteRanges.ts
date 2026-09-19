import type { ChangeOperation, DocumentKind, PasteRange, ProvenanceEvent } from "../types";

type RangeEvent = Pick<ProvenanceEvent, "id" | "kind" | "changes" | "detail">;

export function applyPasteRangeEvent(
  ranges: readonly PasteRange[],
  event: RangeEvent,
): PasteRange[] {
  const restoredRanges = event.kind === "move" ? restoredPasteRanges(event) : [];
  const offsets = new Map<string, number>();
  let next = normalizePasteRanges(ranges);

  for (const change of event.changes ?? []) {
    validateChange(change);
    const blockKey = change.blockId ?? "";
    const offset = offsets.get(blockKey) ?? 0;
    const from = change.from + offset;
    const to = change.to + offset;
    const insertedTo = from + change.inserted.length;
    const delta = change.inserted.length - (change.to - change.from);
    const mapped: PasteRange[] = [];

    for (const range of next) {
      if (range.blockId !== change.blockId) {
        mapped.push(range);
        continue;
      }
      if (range.to <= from) {
        mapped.push(range);
        continue;
      }
      if (range.from >= to) {
        mapped.push({ ...range, from: range.from + delta, to: range.to + delta });
        continue;
      }
      if (range.from < from) mapped.push({ ...range, to: from });
      if (range.to > to) {
        mapped.push({ ...range, from: insertedTo, to: range.to + delta });
      }
    }

    if (
      (event.kind === "paste" || event.kind === "ai" || event.kind === "spellcheck") &&
      change.inserted.length > 0
    ) {
      if (!event.id) throw new Error("A tracked insertion must have a source event ID.");
      mapped.push({
        from,
        to: insertedTo,
        sourceEventId: event.id,
        sourceKind: event.kind === "ai"
          ? "ai"
          : event.kind === "spellcheck"
            ? "spellcheck"
            : undefined,
        blockId: change.blockId,
      });
    }

    if (event.kind === "move") {
      for (const range of restoredRanges) {
        if (range.to > change.inserted.length) {
          throw new Error("A restored pasted range exceeds the internally transferred text.");
        }
        mapped.push({
          from: from + range.from,
          to: from + range.to,
          sourceEventId: range.sourceEventId,
          sourceKind: range.sourceKind,
          blockId: change.blockId,
        });
      }
    }

    next = normalizePasteRanges(mapped);
    offsets.set(blockKey, offset + delta);
  }

  return next;
}

export function restoredPasteRanges(event: RangeEvent): PasteRange[] {
  if ((event.changes?.length ?? 0) !== 1) {
    throw new Error("An internal transfer must contain exactly one change.");
  }
  const value = event.detail?.restoredPasteRanges;
  if (
    (event.detail?.operation !== "copy" && event.detail?.operation !== "cut") ||
    !Array.isArray(value)
  ) {
    throw new Error("An internal transfer must include its original pasted ranges.");
  }
  const insertedLength = event.changes![0].inserted.length;
  return value.map((candidate) => {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      !Number.isInteger((candidate as { from?: unknown }).from) ||
      !Number.isInteger((candidate as { to?: unknown }).to) ||
      (candidate as { from: number }).from < 0 ||
      (candidate as { to: number }).to <= (candidate as { from: number }).from ||
      (candidate as { to: number }).to > insertedLength ||
      typeof (candidate as { sourceEventId?: unknown }).sourceEventId !== "string" ||
      !(candidate as { sourceEventId: string }).sourceEventId ||
      (candidate as { sourceEventId: string }).sourceEventId.length > 100 ||
      !isSourceKind((candidate as { sourceKind?: unknown }).sourceKind)
    ) {
      throw new Error("An internal transfer contains a malformed pasted range.");
    }
    return {
      from: (candidate as { from: number }).from,
      to: (candidate as { to: number }).to,
      sourceEventId: (candidate as { sourceEventId: string }).sourceEventId,
      sourceKind: (candidate as { sourceKind?: "external" | "ai" | "spellcheck" }).sourceKind,
    };
  });
}

function isSourceKind(value: unknown): value is PasteRange["sourceKind"] {
  return value === undefined || value === "external" || value === "ai" || value === "spellcheck";
}

export function rebuildPasteRanges(
  kind: DocumentKind,
  events: readonly RangeEvent[],
): PasteRange[] {
  return applyPasteRangeEvents(kind, [], events);
}

export function applyPasteRangeEvents(
  kind: DocumentKind,
  initialRanges: readonly PasteRange[],
  events: readonly RangeEvent[],
): PasteRange[] {
  let ranges = normalizePasteRanges(initialRanges);
  for (const event of events) {
    ranges = applyPasteRangeEvent(ranges, event);
    const threadContent = event.detail?.threadContent;
    if (kind === "thread" && typeof threadContent === "string") {
      const blockIds = threadBlockIds(threadContent);
      ranges = ranges.filter((range) => blockIds.has(range.blockId ?? ""));
    }
  }
  return ranges;
}

export function normalizePasteRanges(ranges: readonly PasteRange[]): PasteRange[] {
  const sorted = ranges
    .filter((range) => range.to > range.from)
    .map((range) => ({ ...range }))
    .sort((left, right) => {
      const blockOrder = (left.blockId ?? "").localeCompare(right.blockId ?? "");
      return blockOrder || left.from - right.from || left.to - right.to;
    });
  const normalized: PasteRange[] = [];

  for (const range of sorted) {
    const previous = normalized.at(-1);
    if (
      !previous ||
      previous.blockId !== range.blockId ||
      range.from > previous.to ||
      (range.from === previous.to && (
        previous.sourceEventId !== range.sourceEventId ||
        (previous.sourceKind ?? "external") !== (range.sourceKind ?? "external")
      ))
    ) {
      normalized.push(range);
      continue;
    }
    if (
      previous.sourceEventId !== range.sourceEventId ||
      (previous.sourceKind ?? "external") !== (range.sourceKind ?? "external")
    ) {
      throw new Error("Tracked ranges from different sources overlap.");
    }
    previous.to = Math.max(previous.to, range.to);
  }

  return normalized;
}

function validateChange(change: ChangeOperation) {
  if (
    !Number.isInteger(change.from) ||
    !Number.isInteger(change.to) ||
    change.from < 0 ||
    change.to < change.from
  ) {
    throw new Error("A provenance change has invalid positions.");
  }
}

function threadBlockIds(content: string): Set<string> {
  const parsed = JSON.parse(content) as unknown;
  if (!Array.isArray(parsed)) throw new Error("A thread provenance snapshot is malformed.");
  const ids = new Set<string>();
  for (const block of parsed) {
    if (!block || typeof block !== "object" || typeof (block as { id?: unknown }).id !== "string") {
      throw new Error("A thread provenance snapshot contains an invalid block.");
    }
    ids.add((block as { id: string }).id);
  }
  return ids;
}
