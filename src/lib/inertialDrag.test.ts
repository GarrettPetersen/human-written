import { describe, expect, it } from "vitest";
import { inertiaHasSettled, releaseVelocity, stepInertia, type MotionBounds } from "./inertialDrag";

const bounds: MotionBounds = { minX: 12, maxX: 932, minY: 12, maxY: 700 };

describe("floating menu inertia", () => {
  it("caps a hard flick to a restrained release speed", () => {
    const velocity = releaseVelocity({ x: 4, y: 3 }, 0);
    expect(Math.hypot(velocity.x, velocity.y)).toBeCloseTo(.9, 8);
  });

  it("removes momentum when the pointer pauses before release", () => {
    const moving = releaseVelocity({ x: .4, y: 0 }, 0);
    const paused = releaseVelocity({ x: .4, y: 0 }, 180);
    expect(paused.x).toBeLessThan(moving.x * .04);
  });

  it("lets a hard flick travel noticeably without crossing the page", () => {
    let position = { x: 100, y: 100 };
    let velocity = releaseVelocity({ x: 2, y: 0 }, 0);
    for (let frame = 0; frame < 100 && !inertiaHasSettled(velocity); frame += 1) {
      const next = stepInertia(position, velocity, 16, bounds);
      position = next.position;
      velocity = next.velocity;
    }
    expect(position.x - 100).toBeGreaterThan(105);
    expect(position.x - 100).toBeLessThan(120);
  });

  it("decays consistently across different animation frame sizes", () => {
    const start = { x: 300, y: 300 };
    const velocity = { x: .4, y: -.2 };
    const oneFrame = stepInertia(start, velocity, 32, bounds);
    const firstHalf = stepInertia(start, velocity, 16, bounds);
    const twoFrames = stepInertia(firstHalf.position, firstHalf.velocity, 16, bounds);
    expect(twoFrames.position.x).toBeCloseTo(oneFrame.position.x, 8);
    expect(twoFrames.position.y).toBeCloseTo(oneFrame.position.y, 8);
    expect(twoFrames.velocity.x).toBeCloseTo(oneFrame.velocity.x, 8);
  });

  it("gives a viewport edge only a tiny inward recoil", () => {
    const result = stepInertia({ x: 930, y: 300 }, { x: .5, y: 0 }, 32, bounds);
    expect(result.position.x).toBeLessThanOrEqual(bounds.maxX);
    expect(result.position.x).toBeGreaterThanOrEqual(bounds.maxX - 3);
    expect(result.velocity.x).toBeLessThan(0);
  });

  it("recognizes when the remaining motion is imperceptible", () => {
    expect(inertiaHasSettled({ x: .006, y: .006 })).toBe(true);
    expect(inertiaHasSettled({ x: .02, y: 0 })).toBe(false);
  });
});
