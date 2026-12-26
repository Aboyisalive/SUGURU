/**
 * Technique-switch morph timing: pure math (no Three/DOM), unit-testable.
 *
 * When the active technique changes, the pool snapshots its live buffers
 * and blends every particle from that snapshot to the new technique's
 * targets over TRANSITION_SECONDS (~750ms). Each particle gets a small
 * staggered delay (derived from its stable seed) so the morph sweeps
 * through the field instead of moving everything in lockstep, and the
 * per-particle progress is eased with easeInOutCubic — gentle start,
 * gentle landing, no popping or snapping at either end. The blend ends
 * exactly on the live targets, after which the pool's normal exponential
 * damping takes over from the same position.
 */

export const TRANSITION_SECONDS = 0.75

/** Fraction of the window spread across per-particle start delays. */
export const TRANSITION_STAGGER = 0.3

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

/** Cubic ease-in-out on clamped t: 0→0, 0.5→0.5, 1→1, monotonic. */
export function easeInOutCubic(t: number): number {
  const x = clamp01(t)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

/**
 * Morph weight (0..1) for one particle at `age` seconds into a switch of
 * `duration` seconds. Particles with larger seeds start later (stagger)
 * but every particle finishes by `duration`. A non-positive duration
 * means "already settled" (weight 1) — used for reduced-motion switches.
 */
export function morphWeight(age: number, seed: number, duration: number = TRANSITION_SECONDS): number {
  if (!(duration > 0)) return 1
  if (!(age > 0)) return 0
  if (age >= duration) return 1
  const delay = TRANSITION_STAGGER * duration * clamp01(seed)
  const span = duration * (1 - TRANSITION_STAGGER)
  return easeInOutCubic((age - delay) / span)
}

/** Frame-rate-independent exponential damp factor (0 when dt/rate <= 0). */
export function dampFactor(dt: number, rate: number): number {
  if (!(dt > 0) || !(rate > 0)) return 0
  return 1 - Math.exp(-dt * rate)
}
