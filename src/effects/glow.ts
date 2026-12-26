/**
 * Per-technique glow intensity.
 *
 * Per-technique glow is material-driven (the scene's half-resolution
 * bloom pass adds a soft halo on top — see scene.ts/perf.ts): the
 * shared particle material's size, opacity, and colour multiplier are
 * driven by a per-technique
 * "strength" (registry `glowStrength`: Purple 4, Blue/Red/domains
 * ~2–2.5, idle 1). The scene damps the live strength toward the active
 * technique's target each frame, so transitions ease instead of pop.
 *
 * Pure math (no Three/DOM) so it is unit-testable. Callers in the render
 * loop pass a preallocated `out` object — nothing is allocated per frame.
 */

/** Particle size at glow strength 1 (the pool's original size). */
export const BASE_PARTICLE_SIZE = 0.16

/**
 * Idle star point size (world units): much smaller than the soft
 * technique forms — idle renders as tiny sharp stars, not soft motes.
 * The scene damps the pool's point size toward each technique's
 * registry `pointSize` (idle: this value; Blue/Red/Purple/Blue+Red/
 * Converge: tiny sharp sizes; domains/Getsuga/stubs: ~BASE_PARTICLE_SIZE
 * * sqrt(glowStrength)), with no size pop on switches.
 */
export const IDLE_STAR_SIZE = 0.075

/**
 * Hard cap on one point's on-screen size, in CSS pixels (the pool
 * scales it by pixel ratio). Guards near-camera particles and the
 * converged point from blowing into screen-filling discs.
 */
export const MAX_POINT_SIZE_PX = 56

/** Exponential approach rate (per second) for glow-strength changes. */
export const GLOW_LERP_RATE = 3.5

export interface GlowMaterialState {
  size: number
  opacity: number
  /** Multiplier applied to vertex colours via material colour (>1 = hotter). */
  colorScale: number
}

export function clampGlowStrength(strength: number): number {
  if (!Number.isFinite(strength)) return 1
  return Math.min(Math.max(strength, 0.4), 5)
}

/**
 * Map a glow strength to material parameters. At strength 1 this
 * reproduces the pool's original look (size 0.16, opacity 0.95, neutral
 * colour). Size grows with sqrt(strength) so Purple (4) is 2× the base
 * technique size, not 4× — bright without swallowing the technique's
 * shape. The `size` field is the (soft) technique-form size curve; the
 * pool's live point size is driven separately per technique from the
 * registry `pointSize` (idle/blue/red/purple/blue-red/converge use tiny
 * sharp sizes there), and this helper now supplies only opacity/colour
 * scale to the pool.
 */
export function glowMaterialState(strength: number, out: GlowMaterialState = { size: 0, opacity: 0, colorScale: 0 }): GlowMaterialState {
  const s = clampGlowStrength(strength)
  out.size = BASE_PARTICLE_SIZE * Math.sqrt(s)
  // Opacity and colour gains saturate early: dense techniques already
  // stack thousands of sprites additively, so extra gain only blows
  // the shape out to white. Strength 1 still maps to the pool's
  // original look (0.95 opacity, neutral colour).
  out.opacity = Math.min(1.05, 0.95 + (s - 1) * 0.05)
  out.colorScale = 1 + (s - 1) * 0.18
  return out
}

/**
 * One damp step toward the target strength: exponential approach, never
 * overshoots, frame-rate independent. dt <= 0 leaves the value unchanged.
 */
export function dampGlowStrength(current: number, target: number, dt: number, rate: number = GLOW_LERP_RATE): number {
  if (!(dt > 0)) return current
  const k = 1 - Math.exp(-dt * rate)
  return current + (target - current) * k
}
