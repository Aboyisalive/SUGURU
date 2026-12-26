/**
 * Pure math for the idle ambience: star depth layers, coordinate
 * wrapping, and the shooting-star schedule. No Three/DOM imports, so
 * this is unit-testable and the render loop can call it with scalars
 * and a reused output object — nothing allocated per frame.
 */

export interface IdleLayer {
  /** World z of the layer (camera sits at z=14 looking down -z). */
  z: number
  /** Slow drift speeds in world units/sec (sign = direction). */
  driftX: number
  driftY: number
  /** Brightness multiplier vs the base twinkle (far = dim, near = bright). */
  brightness: number
}

/**
 * Three parallax layers. Far stars are dim, small on screen (deep z,
 * size attenuation), and drift slowest; near stars are brighter and
 * sweep past faster — the classic depth-of-field starfield feel.
 */
export const IDLE_LAYERS: readonly IdleLayer[] = [
  { z: -14, driftX: 0.06, driftY: 0.015, brightness: 0.55 },
  { z: -5, driftX: 0.14, driftY: -0.03, brightness: 0.8 },
  { z: 3, driftX: 0.3, driftY: -0.06, brightness: 1.25 },
]

/** Layer mix by particle fraction: mostly far, a sparse bright near layer. */
export const IDLE_LAYER_CUTOFFS: readonly [number, number] = [0.55, 0.85]

/** Deterministic layer for particle i (golden-ratio hash, same every run). */
export function idleLayerForIndex(i: number): 0 | 1 | 2 {
  const h = (i * 2654435761) >>> 0
  const r = h / 4294967296
  if (r < IDLE_LAYER_CUTOFFS[0]) return 0
  if (r < IDLE_LAYER_CUTOFFS[1]) return 1
  return 2
}

/** Wrap `value` into [-range, range] (for endless drift across the view). */
export function wrapToRange(value: number, range: number): number {
  if (!(range > 0)) return value
  const span = range * 2
  let w = (value + range) % span
  if (w < 0) w += span
  return w - range
}

/** Shooting stars: one every PERIOD seconds, visible for ACTIVE seconds. */
export const SHOOTING_PERIOD_SECONDS = 11
export const SHOOTING_ACTIVE_SECONDS = 1.3

export interface ShootingStarPose {
  active: boolean
  /** Head position (world units) and unit travel direction. */
  x: number
  y: number
  dx: number
  dy: number
  /** 0..1, fades in/out over the active window. */
  intensity: number
}

/**
 * Deterministic shooting-star pose at `elapsed`. Cycle index hashes to
 * a varied start point/direction so each pass differs, with no state.
 * Pass a reused `out` in the render loop to avoid allocation.
 */
export function shootingStarPose(
  elapsed: number,
  halfWidth: number,
  halfHeight: number,
  out: ShootingStarPose = { active: false, x: 0, y: 0, dx: 0, dy: 0, intensity: 0 },
): ShootingStarPose {
  const cycle = Math.floor(elapsed / SHOOTING_PERIOD_SECONDS)
  const within = elapsed - cycle * SHOOTING_PERIOD_SECONDS
  if (within < 0 || within >= SHOOTING_ACTIVE_SECONDS || !(halfWidth > 0) || !(halfHeight > 0)) {
    out.active = false
    out.intensity = 0
    return out
  }
  const progress = within / SHOOTING_ACTIVE_SECONDS
  const hash = ((cycle * 2654435761) >>> 0) / 4294967296
  const hash2 = (((cycle + 1) * 2654435761) >>> 0) / 4294967296
  const sign = hash2 < 0.5 ? -1 : 1
  const dx = sign * 0.8
  const dy = -0.6
  const invLen = 1 / Math.hypot(dx, dy)
  const startX = (-0.75 + hash * 1.5) * halfWidth
  const startY = (0.35 + hash2 * 0.5) * halfHeight
  const travel = Math.hypot(halfWidth, halfHeight) * 1.15
  out.active = true
  out.dx = dx * invLen
  out.dy = dy * invLen
  out.x = startX + out.dx * travel * progress
  out.y = startY + out.dy * travel * progress
  out.intensity = Math.sin(Math.PI * progress)
  return out
}
