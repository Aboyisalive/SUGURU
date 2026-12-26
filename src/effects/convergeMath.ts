/**
 * Pure math for Convergence (technique id 'converge'): while a single
 * closed fist or a thumb–index pinch is held, EVERY particle gathers
 * into one singular tiny point at screen centre. There is no inflow
 * stream and nothing orbits outside the point while it is held —
 * released, the scene morphs/reseeds the same particles back out to
 * the dispersed idle starfield (pool transition + idle sync).
 *
 * This is a separate sign from Blue+Red (fist clasped on an open
 * hand, src/effects/blueRed.ts): converge is one fist/pinch, blue-red
 * is the two-sphere clasp. No Three/DOM imports, reused `out` objects
 * — the effect calls this per particle per frame without allocating,
 * and unit tests sample the exact targets the renderer uses.
 */

/** Max distance from centre, as a fraction of half-height. */
export const CONVERGE_MAX_RADIUS_FRACTION = 0.045

export interface ConvergeTarget {
  x: number
  y: number
  z: number
  r: number
  g: number
  b: number
}

function clamp01Safe(v: number): number {
  if (!Number.isFinite(v)) return 0.5
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback
}

/**
 * One particle's converge target: within CONVERGE_MAX_RADIUS_FRACTION
 * of centre (the <1 breathing factor keeps every sample strictly
 * inside the bound), density concentrated toward the middle
 * (radiusHash^1.8), near-white colour balanced across channels for
 * every particle (brightness varies by innerness/seed; there is no
 * blue/red side colouring). (dx,dy,dz) is a unit direction (any
 * magnitude is normalized; a zero/NaN direction falls back to +x);
 * radiusHash/seed are 0..1. Non-finite inputs yield finite outputs.
 */
export function convergeTarget(
  dx: number,
  dy: number,
  dz: number,
  radiusHash: number,
  seed: number,
  t: number,
  halfHeight: number,
  out: ConvergeTarget,
): ConvergeTarget {
  const hash = clamp01Safe(radiusHash)
  const s = clamp01Safe(seed)
  const time = finiteOr(t, 0)
  const R = Math.max(finiteOr(halfHeight, 0), 0) * CONVERGE_MAX_RADIUS_FRACTION

  // Normalize the direction so the radius bound holds for any input
  // magnitude; fall back to +x for a degenerate direction.
  let ux = finiteOr(dx, 0)
  let uy = finiteOr(dy, 0)
  let uz = finiteOr(dz, 0)
  const len = Math.hypot(ux, uy, uz)
  if (len > 1e-9) {
    ux /= len
    uy /= len
    uz /= len
  } else {
    ux = 1
    uy = 0
    uz = 0
  }

  const radiusFrac = Math.pow(hash, 1.8)
  // Breathing only ever shrinks the radius (0.84..1.0): nothing sits
  // outside CONVERGE_MAX_RADIUS_FRACTION, however the phase lands.
  const breathe = 0.92 + 0.08 * Math.sin(time * 2.2 + s * 39)
  const radius = R * (0.08 + 0.92 * radiusFrac) * breathe

  out.x = ux * radius
  out.y = uy * radius
  out.z = uz * radius

  // Near-white, channel-balanced for every particle: fixed ratios
  // (min/max = 0.94), brightness rising toward the centre.
  const innerness = 1 - radiusFrac
  const brightness = (0.6 + 0.55 * innerness) * (0.92 + 0.16 * s)
  out.r = brightness * 1.0
  out.g = brightness * 0.97
  out.b = brightness * 0.94
  return out
}
