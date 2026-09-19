export type FeatherPoint = { x: number; y: number };
export type SpinDirection = 1 | -1;

export const FEATHER_CENTER: FeatherPoint = { x: 47.35, y: 76.5 };

const FULL_TURN = Math.PI * 2;
const MAXIMUM_LAG = .42;

export function deformFeatherPoint(
  point: FeatherPoint,
  maximumDistance: number,
  progress: number,
  direction: SpinDirection,
): FeatherPoint {
  const dx = point.x - FEATHER_CENTER.x;
  const dy = point.y - FEATHER_CENTER.y;
  const distance = Math.hypot(dx, dy);
  const normalizedDistance = Math.min(1, distance / maximumDistance);
  const elasticInfluence = Math.pow(Math.max(0, (normalizedDistance - .06) / .94), 1.35);
  const baseAngle = direction * FULL_TURN * smootherstep(progress);
  const desiredLag = MAXIMUM_LAG * elasticInfluence * smootherstepVelocity(progress);
  const lag = direction * Math.min(desiredLag, Math.abs(baseAngle) * .88);
  const angle = baseAngle - lag;
  const stretch = 1 + .038 * elasticInfluence * smootherstepVelocity(progress);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: FEATHER_CENTER.x + stretch * (dx * cos - dy * sin),
    y: FEATHER_CENTER.y + stretch * (dx * sin + dy * cos),
  };
}

export function featherDistanceFromCenter(point: FeatherPoint): number {
  return Math.hypot(point.x - FEATHER_CENTER.x, point.y - FEATHER_CENTER.y);
}

function smootherstep(value: number): number {
  return value * value * value * (value * (value * 6 - 15) + 10);
}

function smootherstepVelocity(value: number): number {
  return 30 * value * value * (value - 1) * (value - 1) / 1.875;
}
