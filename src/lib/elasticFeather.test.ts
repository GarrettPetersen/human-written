import { describe, expect, it } from "vitest";
import {
  deformFeatherPoint,
  FEATHER_CENTER,
  featherDistanceFromCenter,
  type FeatherPoint,
} from "./elasticFeather";

describe("elastic feather motion", () => {
  const near = { x: FEATHER_CENTER.x, y: FEATHER_CENTER.y - 8 };
  const far = { x: FEATHER_CENTER.x, y: FEATHER_CENTER.y - 68 };

  it("keeps the grabbed center fixed", () => {
    expect(deformFeatherPoint(FEATHER_CENTER, 68, .5, 1)).toEqual(FEATHER_CENTER);
  });

  it("returns every point to its exact resting position", () => {
    expectPoint(deformFeatherPoint(far, 68, 0, 1), far);
    expectPoint(deformFeatherPoint(far, 68, 1, 1), far);
    expectPoint(deformFeatherPoint(far, 68, 1, -1), far);
  });

  it("makes farther points lag farther behind the grabbed middle", () => {
    const nearAngle = angle(deformFeatherPoint(near, 68, .5, 1));
    const farAngle = angle(deformFeatherPoint(far, 68, .5, 1));
    expect(nearAngle).toBeGreaterThan(farAngle);
  });

  it("stretches the outer feather more than the middle while spinning", () => {
    const nearStretch = featherDistanceFromCenter(deformFeatherPoint(near, 68, .5, 1)) / featherDistanceFromCenter(near);
    const farStretch = featherDistanceFromCenter(deformFeatherPoint(far, 68, .5, 1)) / featherDistanceFromCenter(far);
    expect(farStretch).toBeGreaterThan(nearStretch);
  });
});

function angle(point: FeatherPoint): number {
  return Math.atan2(point.y - FEATHER_CENTER.y, point.x - FEATHER_CENTER.x);
}

function expectPoint(actual: FeatherPoint, expected: FeatherPoint) {
  expect(actual.x).toBeCloseTo(expected.x, 8);
  expect(actual.y).toBeCloseTo(expected.y, 8);
}
