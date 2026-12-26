/**
 * Pure math for the fist-clasp convergence (technique id 'blue-red'):
 * while a closed fist / Blue+Red clasp is held, the whole shared pool
 * gathers into ONE dense bright point at screen centre — a small
 * white-hot core where Blue and Red meet, fed by spiralling inflow
 * streams. Released, the scene morphs the same particles back out to
 * the dispersed idle starfield (the pool transition does the easing).
 *
 * No Three/DOM imports, reused `out` objects — the effect calls these
 * per particle per frame without allocating, and unit tests sample the
 * exact same targets the renderer uses.
 */

/** Core radius as a fraction of half-height: the singular central point. */
export const FIST_CORE_RADIUS_FRACTION = 0.13
/** Farthest extent of the inflow streams, same units. */
export const FIST_STREAM_MAX_RADIUS_FRACTION = 0.95

export interface FistTarget {
  x: number
  y: number
  z: number
  r: number
  g: number
  b: number
}

const BLUE: readonly [number, number, number] = [0.32, 0.58, 1.18]
const RED: readonly [number, number, number] = [1.18, 0.28, 0.07]
const WHITE_HOT: readonly [number, number, number] = [1.28, 1.2, 1.08]

function clamp01Safe(v: number): number {
  if (!Number.isFinite(v)) return 0.5
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function mix3(side: readonly number[], whiteMix: number, brightness: number, out: FistTarget): void {
  out.r = (side[0] + (WHITE_HOT[0] - side[0]) * whiteMix) * brightness
  out.g = (side[1] + (WHITE_HOT[1] - side[1]) * whiteMix) * brightness
  out.b = (side[2] + (WHITE_HOT[2] - side[2]) * whiteMix) * brightness
}

/**
 * Core particle: inside FIST_CORE_RADIUS_FRACTION of centre, density
 * concentrated toward the middle (radiusHash^1.8), slowly rotating so
 * the held core shimmers/circulates without leaving centre. Colour is
 * the particle's side (blue left / red right, by rotated x) blending
 * to white-hot at the very middle where Blue + Red merge.
 * (dx,dy,dz) is a unit direction; radiusHash/seed are 0..1.
 */
export function fistCoreTarget(
  dx: number,
  dy: number,
  dz: number,
  radiusHash: number,
  seed: number,
  t: number,
  halfHeight: number,
  out: FistTarget,
): FistTarget {
  const radiusFrac = Math.pow(clamp01Safe(radiusHash), 1.8)
  const R = Math.max(halfHeight, 0) * FIST_CORE_RADIUS_FRACTION
  const wobble = 1 + 0.05 * Math.sin(t * 2.2 + seed * 39)
  const radius = R * (0.1 + 0.9 * radiusFrac) * wobble

  const rot = t * 0.45
  const cosR = Math.cos(rot)
  const sinR = Math.sin(rot)
  const rotX = Math.sin(t * 0.3) * 0.25
  const cosX = Math.cos(rotX)
  const sinX = Math.sin(rotX)
  const rx = dx * cosR - dz * sinR
  const rz0 = dx * sinR + dz * cosR
  const ry = dy * cosX - rz0 * sinX
  const rz = dy * sinX + rz0 * cosX

  out.x = rx * radius
  out.y = ry * radius
  out.z = rz * radius

  const innerness = 1 - radiusFrac
  const side = rx >= 0 ? RED : BLUE
  mix3(side, innerness * innerness * 0.85, 0.5 + 0.8 * innerness, out)
  return out
}

/**
 * Inflow stream particle: spirals from FIST_STREAM_MAX_RADIUS_FRACTION
 * down into the core over its cycle, brightening and whitening as it
 * arrives — the visible "pull" that gathers the field while the fist
 * is held. Side colour by origin (blue inflow / red inflow).
 */
export function fistStreamTarget(
  dx: number,
  dy: number,
  dz: number,
  seed: number,
  isRed: boolean,
  t: number,
  halfHeight: number,
  out: FistTarget,
): FistTarget {
  const cycle = (((seed + t * 0.12) % 1) + 1) % 1
  const radiusFrac =
    FIST_CORE_RADIUS_FRACTION +
    (FIST_STREAM_MAX_RADIUS_FRACTION - FIST_CORE_RADIUS_FRACTION) * Math.pow(1 - cycle, 1.15)
  const radius = Math.max(halfHeight, 0) * radiusFrac

  const swirl = cycle * 3.2 + seed * 20
  const cosS = Math.cos(swirl)
  const sinS = Math.sin(swirl)
  out.x = (dx * cosS - dz * sinS) * radius
  out.y = dy * radius * 0.7
  out.z = (dx * sinS + dz * cosS) * radius

  mix3(isRed ? RED : BLUE, cycle * cycle * cycle * 0.7, 0.18 + 0.55 * cycle, out)
  return out
}
