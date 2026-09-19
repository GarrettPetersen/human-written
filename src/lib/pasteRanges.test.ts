import { describe, expect, it } from "vitest";
import type { PasteRange, ProvenanceEvent } from "../types";
import { applyPasteRangeEvent, rebuildPasteRanges } from "./pasteRanges";

const original: PasteRange[] = [{ from: 0, to: 10, sourceEventId: "paste-1" }];

describe("applyPasteRangeEvent", () => {
  it("splits a pasted range around newly typed text", () => {
    expect(applyPasteRangeEvent(original, typed(5, 5, "X"))).toEqual([
      { from: 0, to: 5, sourceEventId: "paste-1" },
      { from: 6, to: 11, sourceEventId: "paste-1" },
    ]);
  });

  it("excludes typing at either edge of a pasted range", () => {
    expect(applyPasteRangeEvent(original, typed(0, 0, "X"))).toEqual([
      { from: 1, to: 11, sourceEventId: "paste-1" },
    ]);
    expect(applyPasteRangeEvent(original, typed(10, 10, "X"))).toEqual(original);
  });

  it("excludes replacement text and preserves pasted text on both sides", () => {
    expect(applyPasteRangeEvent(original, typed(4, 6, "XY"))).toEqual([
      { from: 0, to: 4, sourceEventId: "paste-1" },
      { from: 6, to: 10, sourceEventId: "paste-1" },
    ]);
  });

  it("rejoins adjacent pasted fragments after a deletion", () => {
    expect(applyPasteRangeEvent(original, typed(4, 6, "", "delete"))).toEqual([
      { from: 0, to: 8, sourceEventId: "paste-1" },
    ]);
  });

  it("keeps a second paste distinct inside an earlier pasted range", () => {
    expect(applyPasteRangeEvent(original, typed(5, 5, "XYZ", "paste", "paste-2"))).toEqual([
      { from: 0, to: 5, sourceEventId: "paste-1" },
      { from: 5, to: 8, sourceEventId: "paste-2" },
      { from: 8, to: 13, sourceEventId: "paste-1" },
    ]);
  });

  it("tracks accepted AI text separately from external paste", () => {
    expect(applyPasteRangeEvent([], typed(0, 0, "type", "ai", "ai-1"))).toEqual([
      { from: 0, to: 4, sourceEventId: "ai-1", sourceKind: "ai", blockId: undefined },
    ]);
  });

  it("tracks dictionary corrections separately from typed and AI text", () => {
    expect(applyPasteRangeEvent([], typed(0, 4, "type", "spellcheck", "spell-1"))).toEqual([
      { from: 0, to: 4, sourceEventId: "spell-1", sourceKind: "spellcheck", blockId: undefined },
    ]);
  });

  it("maps multiple insertions from one transaction in original-document coordinates", () => {
    const event = typed(2, 2, "X");
    event.changes?.push({ from: 8, to: 8, inserted: "Y", removed: "" });
    expect(applyPasteRangeEvent(original, event)).toEqual([
      { from: 0, to: 2, sourceEventId: "paste-1" },
      { from: 3, to: 9, sourceEventId: "paste-1" },
      { from: 10, to: 12, sourceEventId: "paste-1" },
    ]);
  });

  it("keeps internally moved typed text out of pasted ranges", () => {
    expect(applyPasteRangeEvent(original, {
      ...typed(10, 10, "authored", "move", "move-1"),
      detail: { operation: "cut", restoredPasteRanges: [] },
    })).toEqual(original);
  });

  it("restores only the originally pasted portion of internally moved text", () => {
    expect(applyPasteRangeEvent([], {
      ...typed(0, 0, "typed pasted typed", "move", "move-1"),
      detail: { operation: "cut", restoredPasteRanges: [{ from: 6, to: 12, sourceEventId: "paste-1" }] },
    })).toEqual([{ from: 6, to: 12, sourceEventId: "paste-1", blockId: undefined }]);
  });
});

describe("rebuildPasteRanges", () => {
  it("repairs a range by replaying paste and type events", () => {
    const events = [
      typed(0, 0, "abcdefghij", "paste", "paste-1"),
      typed(5, 5, "X"),
    ];
    expect(rebuildPasteRanges("document", events)).toEqual([
      { from: 0, to: 5, sourceEventId: "paste-1", blockId: undefined },
      { from: 6, to: 11, sourceEventId: "paste-1", blockId: undefined },
    ]);
  });

  it("removes ranges belonging to deleted thread blocks", () => {
    const first = typed(0, 0, "pasted", "paste", "paste-1", "removed");
    const removal: ProvenanceEvent = {
      id: "remove",
      kind: "thread",
      at: "2026-08-18T00:00:00.000Z",
      detail: { threadContent: JSON.stringify([{ id: "kept", text: "" }]) },
    };
    expect(rebuildPasteRanges("thread", [first, removal])).toEqual([]);
  });
});

function typed(
  from: number,
  to: number,
  inserted: string,
  kind: ProvenanceEvent["kind"] = "type",
  id = "event",
  blockId?: string,
): ProvenanceEvent {
  return {
    id,
    kind,
    at: "2026-08-18T00:00:00.000Z",
    changes: [{ from, to, inserted, removed: "", blockId }],
  };
}
