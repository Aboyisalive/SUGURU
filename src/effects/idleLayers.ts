/**
 * Pure math for the idle ambience: the particle flow field, depth
 * layers, coordinate wrapping, and the shooting-star schedule. No
 * Three/DOM imports, so this is unit-testable and the render loop can
 * call it with scalars and a reused output object — nothing allocated
 * per frame.
 *
 * Idle motion model: particles live in normalized screen space
 * (x ∈ [-1.35, 1.35], y ∈ [-1.25, 1.25], roughly view half-extents)
 * with a world z depth. Each particle owns a persistent velocity that
 * relaxes toward a curl-like flow field (below) plus its own small
 * constant drift bias, so the field visibly swirls and evolves.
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
  { z: -11, driftX: 0.06, driftY: 0.015, brightness: 0.55 },
  { z: -4.5, driftX: 0.14, driftY: -0.03, brightness: 0.8 },
  { z: 2.5, driftX: 0.3, driftY: -0.06, brightness: 1.25 },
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

/** Normalized-space bounds: particles wrap/respawn at these edges. */
export const IDLE_BOUND_X = 1.35
export const IDLE_BOUND_Y = 1.25
/** World z depth range for idle particles (camera at z=14). */
export const IDLE_Z_MIN = -13
export const IDLE_Z_MAX = 4

export interface FlowVelocity {
  u: number
  v: number
}

/**
 * Curl-like flow field in normalized space: the curl of a stream
 * function ψ(nx,ny,t) built from layered travelling sine waves, so the
 * 2D flow is (analytically) incompressible — particles swirl and shear
 * instead of bunching up. Output is in normalized units/sec, scaled so
 * typical speeds are ~0.04–0.08/s (≈25–50 px/s on a desktop canvas:
 * clearly alive within a couple of seconds, still calm). The field
 * itself evolves slowly (0.19–0.31 rad/s phase drift). Pass a reused
 * `out` in the render loop.
 */
export function flowVelocity(
  nx: number,
  ny: number,
  t: number,
  out: FlowVelocity = { u: 0, v: 0 },
): FlowVelocity {
  // ψ = sin(2.2·ny + 0.23t) + 0.7·sin(3.1·nx − 0.19t + 1.7)
  //     + 0.5·sin(3.01·(nx+ny) + 0.31t);  u = ∂ψ/∂ny, v = −∂ψ/∂nx.
  const c1 = Math.cos(2.2 * ny + 0.23 * t)
  const c2 = Math.cos(3.1 * nx - 0.19 * t + 1.7)
  const c3 = Math.cos(3.01 * (nx + ny) + 0.31 * t)
  const scale = 0.022
  out.u = (2.2 * c1 + 1.505 * c3) * scale
  out.v = (-2.17 * c2 - 1.505 * c3) * scale
  return out
}

/**
 * One idle star's render target from its simulated normalized position:
 * projected into world space at its depth, with a deterministic
 * brightness tier + slow twinkle, so the field reads as sparse tiny
 * stars of varied brightness over black. Pure and allocation-free
 * (reused `out`) so IdleEffect and the unit tests share exactly this
 * mapping. Every particle renders at its own dispersed position — there
 * is deliberately no centre term here; convergence to a point belongs
 * only to the fist-clasp state (see effects/fistMath.ts).
 */
export interface IdleStarTarget {
  x: number
  y: number
  z: number
  r: number
  g: number
  b: number
}

/**
 * Centre-cluster detection for the idle sync path: if at least half
 * the (normalized) live positions sit within IDLE_CENTRE_CLUSTER_RADIUS
 * of centre — the settled fist-convergence state, where ~65% of the
 * pool is the core ball — adopting them as idle sim state would leave
 * a centre blob that the flow field can only leak away over tens of
 * seconds (a point has no flow differential). IdleEffect reseeds to
 * the dispersed home field instead, so fist release visibly disperses
 * to the starfield through the normal morph. A uniform dispersed
 * field puts ~1% inside this radius; sphere techniques sit below the
 * fraction threshold and keep the adopt-live-positions sync.
 */
export const IDLE_CENTRE_CLUSTER_RADIUS = 0.15
export const IDLE_CENTRE_CLUSTER_FRACTION = 0.5

/** True when >= fraction of normalized [nx,ny,z] triples are near centre. */
export function isCentreClustered(
  normalized: ArrayLike<number>,
  count: number,
  radius: number = IDLE_CENTRE_CLUSTER_RADIUS,
  fraction: number = IDLE_CENTRE_CLUSTER_FRACTION,
): boolean {
  if (!(count > 0)) return false
  const r2 = radius * radius
  let near = 0
  for (let i = 0; i < count; i++) {
    const nx = normalized[i * 3]
    const ny = normalized[i * 3 + 1]
    if (nx * nx + ny * ny < r2) near++
  }
  return near / count >= fraction
}

export function idleStarTarget(
  nx: number,
  ny: number,
  z: number,
  seed: number,
  phase: number,
  mix: number,
  elapsed: number,
  halfWidth: number,
  halfHeight: number,
  cameraZ: number,
  out: IdleStarTarget,
): IdleStarTarget {
  const ds = Math.max((cameraZ - z) / cameraZ, 0.35)
  const twinkle = 0.5 + 0.5 * Math.sin(elapsed * (0.5 + seed * 0.8) + phase)
  // Brightness tiers (40% faint, 30% mid, 30% full) plus a rare bright
  // minority: varied star brightness over near-black. The base is
  // lifted vs the soft-sprite era because a hard-edged 2px star disc
  // carries far less integrated light than a big soft gradient blob.
  const dimHash = (seed * 7.31) % 1
  const dim = dimHash < 0.4 ? 0.13 : dimHash < 0.7 ? 0.34 : 1
  const brightness =
    (0.34 + 0.42 * twinkle) * depthBrightness(z, cameraZ) * (seed > 0.93 ? 1.5 : 1) * dim
  out.x = nx * halfWidth * ds
  out.y = ny * halfHeight * ds
  out.z = z
  out.r = brightness * (0.72 + 0.16 * mix)
  out.g = brightness * (0.84 - 0.09 * mix)
  out.b = brightness
  return out
}

/**
 * Brightness by depth: nearer particles (large z) are brighter, far
 * ones dimmer — the opacity companion to size attenuation, which
 * already makes near particles larger on screen. Normalized to 1 at
 * z=0, clamped so extremes stay subtle.
 */
export function depthBrightness(z: number, cameraZ: number): number {
  const ds = (cameraZ - z) / cameraZ
  if (!(ds > 0.05)) return 1.35
  return Math.min(1.35, Math.max(0.45, 1 / ds))
}

/** Shooting stars (subtle backdrop accent): one every PERIOD seconds. */
export const SHOOTING_PERIOD_SECONDS = 15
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
