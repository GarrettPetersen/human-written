type StoredEditingEvent = {
  sequence: number;
  kind: string;
  payload: string;
};

export type EditingEventAnalysis = {
  summary: string;
  insertedCharacters: number;
};

const MAX_SUMMARY_CHARACTERS = 8_000;
const MAX_INSERTED_EXCERPT_CHARACTERS = 1_200;
const MAX_REMOVED_EXCERPT_CHARACTERS = 600;
const BASE_SUGGESTION_LIMIT = 6;
const MAX_SUGGESTION_LIMIT = 16;
const SUGGESTION_SCALE_CHARACTERS = 3_000;

export function analyzeEditingEvents(events: readonly StoredEditingEvent[]): EditingEventAnalysis {
  const lines: string[] = [
    "The following entries locate saved changes. Long entries are explicitly labelled as excerpts; an excerpt ending is not the end of the document. The full document in this request is authoritative.",
  ];
  let characters = lines[0].length;
  let insertedCharacters = 0;
  const parsedEvents = events.map((event) => {
    const changes = parsePayload(event.payload).changes ?? [];
    insertedCharacters += changes.reduce(
      (total, change) => total + (typeof change.inserted === "string" ? change.inserted.length : 0),
      0,
    );
    return { event, changes };
  });

  for (const { event, changes } of parsedEvents) {
    for (const change of changes) {
      const inserted = typeof change.inserted === "string" ? change.inserted : "";
      const removed = typeof change.removed === "string" ? change.removed : "";
      const prefix = `Event ${event.sequence} (${event.kind}) at ${change.from ?? "?"}:`;
      const completeLine = [
        prefix,
        removed ? describeCompleteChange("removed", removed) : "",
        inserted ? describeCompleteChange("inserted", inserted) : "",
      ].filter(Boolean).join(" ");
      if (characters + completeLine.length + 1 <= MAX_SUMMARY_CHARACTERS) {
        lines.push(completeLine);
        characters += completeLine.length + 1;
        continue;
      }
      const excerptLine = [
        prefix,
        removed ? describeExcerpt("removed", removed, MAX_REMOVED_EXCERPT_CHARACTERS) : "",
        inserted ? describeExcerpt("inserted", inserted, MAX_INSERTED_EXCERPT_CHARACTERS) : "",
      ].filter(Boolean).join(" ");
      if (characters + excerptLine.length + 1 > MAX_SUMMARY_CHARACTERS) {
        lines.push("[Additional saved changes omitted from this locator; review the full document above.]");
        return { summary: lines.join("\n"), insertedCharacters };
      }
      lines.push(excerptLine);
      characters += excerptLine.length + 1;
    }
  }

  return {
    summary: lines.length > 1
      ? lines.join("\n")
      : "There are no saved text changes since the last editing pass. Say so plainly and offer to review a specific concern.",
    insertedCharacters,
  };
}

export function suggestionLimitForInsertedCharacters(insertedCharacters: number): number {
  if (!Number.isSafeInteger(insertedCharacters) || insertedCharacters < 0) {
    throw new Error("Inserted character count must be a non-negative safe integer.");
  }
  if (insertedCharacters <= SUGGESTION_SCALE_CHARACTERS) return BASE_SUGGESTION_LIMIT;
  const additional = Math.ceil(
    (insertedCharacters - SUGGESTION_SCALE_CHARACTERS) / SUGGESTION_SCALE_CHARACTERS,
  ) * 2;
  return Math.min(MAX_SUGGESTION_LIMIT, BASE_SUGGESTION_LIMIT + additional);
}

function describeCompleteChange(label: "inserted" | "removed", value: string): string {
  return `${label} ${value.length.toLocaleString("en-US")} characters ${JSON.stringify(value)}`;
}

function describeExcerpt(label: "inserted" | "removed", value: string, limit: number): string {
  if (value.length <= limit) return describeCompleteChange(label, value);
  const remaining = value.length - limit;
  return `${label} ${value.length.toLocaleString("en-US")} characters; excerpt ${JSON.stringify(value.slice(0, limit))} ` +
    `[excerpt stops here; ${remaining.toLocaleString("en-US")} more characters continue in the full document]`;
}

function parsePayload(value: string): {
  changes?: Array<{ inserted?: string; removed?: string; from?: number; to?: number }>;
} {
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("A stored provenance event has a malformed payload.");
  }
  const payload = parsed as {
    changes?: Array<{ inserted?: string; removed?: string; from?: number; to?: number }>;
  };
  if (payload.changes !== undefined && !Array.isArray(payload.changes)) {
    throw new Error("A stored provenance event has malformed changes.");
  }
  return payload;
}
