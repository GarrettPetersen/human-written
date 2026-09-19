export type MotionPoint = { x: number; y: number };
export type MotionBounds = { minX: number; maxX: number; minY: number; maxY: number };

const DECAY_TIME_MS = 128;
const IDLE_GRACE_MS = 24;
const IDLE_DECAY_TIME_MS = 45;
const MAXIMUM_LAUNCH_SPEED = .9;
const EDGE_RESTITUTION = .12;
const STOP_SPEED = .012;

export function releaseVelocity(velocity: MotionPoint, idleTimeMs: number): MotionPoint {
  const effectiveIdleTime = Math.max(0, idleTimeMs - IDLE_GRACE_MS);
  const idleDecay = Math.exp(-effectiveIdleTime / IDLE_DECAY_TIME_MS);
  return capMagnitude({ x: velocity.x * idleDecay, y: velocity.y * idleDecay }, MAXIMUM_LAUNCH_SPEED);
}

export function stepInertia(
  position: MotionPoint,
  velocity: MotionPoint,
  elapsedMs: number,
  bounds: MotionBounds,
): { position: MotionPoint; velocity: MotionPoint } {
  const duration = Math.min(32, Math.max(0, elapsedMs));
  const decay = Math.exp(-duration / DECAY_TIME_MS);
  const travelTime = DECAY_TIME_MS * (1 - decay);
  const nextPosition = {
    x: position.x + velocity.x * travelTime,
    y: position.y + velocity.y * travelTime,
  };
  const nextVelocity = { x: velocity.x * decay, y: velocity.y * decay };

  settleAtEdge(nextPosition, nextVelocity, "x", bounds.minX, bounds.maxX);
  settleAtEdge(nextPosition, nextVelocity, "y", bounds.minY, bounds.maxY);
  return { position: nextPosition, velocity: nextVelocity };
}

export function inertiaHasSettled(velocity: MotionPoint): boolean {
  return Math.hypot(velocity.x, velocity.y) <= STOP_SPEED;
}

function settleAtEdge(
  position: MotionPoint,
  velocity: MotionPoint,
  axis: "x" | "y",
  minimum: number,
  maximum: number,
) {
  if (position[axis] < minimum) {
    const overshoot = minimum - position[axis];
    position[axis] = minimum + Math.min(3, overshoot * EDGE_RESTITUTION);
    velocity[axis] = Math.abs(velocity[axis]) * EDGE_RESTITUTION;
  } else if (position[axis] > maximum) {
    const overshoot = position[axis] - maximum;
    position[axis] = maximum - Math.min(3, overshoot * EDGE_RESTITUTION);
    velocity[axis] = -Math.abs(velocity[axis]) * EDGE_RESTITUTION;
  }
}

function capMagnitude(point: MotionPoint, maximum: number): MotionPoint {
  const magnitude = Math.hypot(point.x, point.y);
  if (magnitude <= maximum) return point;
  const scale = maximum / magnitude;
  return { x: point.x * scale, y: point.y * scale };
}
