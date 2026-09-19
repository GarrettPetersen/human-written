import { describe, expect, it } from "vitest";
import {
  locateQuoteInSurfaces,
  rangeIntersectsViewport,
  resolveSuggestionYs,
} from "./SuggestionLayer";

describe("suggestion viewport filtering", () => {
  const visible = [{ from: 100, to: 200 }];

  it("shows suggestions whose anchors overlap visible writing", () => {
    expect(rangeIntersectsViewport(visible, 120, 140)).toBe(true);
    expect(rangeIntersectsViewport(visible, 90, 110)).toBe(true);
  });

  it("hides suggestions anchored above or below the visible writing", () => {
    expect(rangeIntersectsViewport(visible, 20, 40)).toBe(false);
    expect(rangeIntersectsViewport(visible, 220, 240)).toBe(false);
  });
});

describe("suggestion anchors across X posts", () => {
  const posts = [
    "The repeated phrase appears here.",
    "A post with “quoted words” inside it.",
    "The repeated phrase needs attention here.",
  ];

  it("finds a quote in the correct post", () => {
    expect(locateQuoteInSurfaces(posts, "quoted words", 1, null)).toEqual({
      surfaceIndex: 1,
      from: 13,
    });
  });

  it("counts repeated quotes across post bodies in reading order", () => {
    expect(locateQuoteInSurfaces(posts, "The repeated phrase", 2, null)).toEqual({
      surfaceIndex: 2,
      from: 0,
    });
  });

  it("does not invent an anchor for a quote absent from every post", () => {
    expect(locateQuoteInSurfaces(posts, "POST 2", 1, null)).toBeNull();
  });
});

describe("automatic suggestion placement", () => {
  it("separates bubbles that would otherwise stack at the viewport edge", () => {
    const positions = resolveSuggestionYs([
      { id: "first", desiredY: 368, height: 120 },
      { id: "second", desiredY: 816, height: 158 },
      { id: "third", desiredY: 816, height: 158 },
    ], 1_056);

    expect(positions.second).toBeGreaterThanOrEqual(positions.first! + 130);
    expect(positions.third).toBeGreaterThanOrEqual(positions.second! + 168);
    expect(positions.third! + 158).toBeLessThanOrEqual(1_046);
  });
});
