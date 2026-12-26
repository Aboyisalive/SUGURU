/**
 * Render-performance primitives: pixel-ratio cap, half-resolution bloom
 * sizing, the deliberate 60fps frame pacer, and windowed FPS meters.
 *
 * Pure math with injectable timestamps (no DOM/Three), so the pacing
 * behaviour is unit-testable at synthetic 120Hz/60Hz/30Hz cadences.
 * The scene (src/scene.ts) and HUD wiring (src/main.ts) consume these;
 * nothing here allocates per frame beyond the meter/pacer instances
 * created once at startup.
 */

/**
 * Hard cap on devicePixelRatio for rendering. Amethyst's panel is
 * 1080p60; rendering the particle field + bloom at up to 1.5x keeps
 * points crisp on hidpi displays without paying full 2x fill rate.
 * Applied to the WebGL renderer, the bloom composer, the landmark
 * overlay canvas, and the pool's point-size cap factor.
 */
export const MAX_PIXEL_RATIO = 1.5

/** Clamp a devicePixelRatio into [1, MAX_PIXEL_RATIO]; NaN-safe. */
export function cappedPixelRatio(dpr: number | null | undefined): number {
  if (dpr === null || dpr === undefined || !Number.isFinite(dpr)) return 1
  return Math.min(Math.max(dpr, 1), MAX_PIXEL_RATIO)
}

/**
 * Bloom pass size: half the drawing buffer per axis (CSS size x capped
 * DPR / 2), floored, at least 1px. UnrealBloomPass.setSize internally
 * halves again for its bright-pass/mip chain, so the chain starts at a
 * quarter of the drawing buffer — cheap, wide, soft halo; the sharp
 * point cores come from the full-res render pass underneath.
 */
export function bloomSize(
  cssWidth: number,
  cssHeight: number,
  dpr: number | null | undefined,
): { width: number; height: number } {
  const ratio = cappedPixelRatio(dpr)
  const half = (css: number): number =>
    Math.max(1, Math.floor(((Number.isFinite(css) ? Math.max(css, 0) : 0) * ratio) / 2))
  return { width: half(cssWidth), height: half(cssHeight) }
}

/** Deliberate render cap: 60fps everywhere, even on 120Hz displays. */
export const TARGET_FPS = 60
export const FRAME_INTERVAL_MS = 1000 / TARGET_FPS
/**
 * Render when elapsed >= interval - epsilon. The epsilon absorbs 60Hz
 * vsync jitter (a frame landing at 16.0ms instead of 16.67ms still
 * renders instead of dropping to 30fps); the remainder carry below
 * stops the epsilon from drifting the cadence faster than 60.
 */
export const PACER_EPSILON_MS = 1.25
/** A gap longer than this (tab switch, stall) resets the pacer. */
export const PACER_STALL_RESET_MS = 250

/**
 * Frame pacing cap: feed it every rAF timestamp; it says whether this
 * rAF should render. At 120Hz it renders every other rAF (~60fps, so
 * the local experience matches the deployed one); at 60Hz every rAF;
 * at 30Hz every rAF with no catch-up bursts. The last-render time
 * advances by whole intervals (remainder carried), so pacing stays
 * even instead of juddering around the threshold.
 */
export class FramePacer {
  private lastRenderMs: number | null = null

  shouldRender(nowMs: number): boolean {
    if (this.lastRenderMs === null) {
      this.lastRenderMs = nowMs
      return true
    }
    const elapsed = nowMs - this.lastRenderMs
    if (elapsed < 0 || elapsed > PACER_STALL_RESET_MS) {
      // Clock went backwards or the tab stalled: render now, rebase,
      // and never burst to "catch up" missed frames.
      this.lastRenderMs = nowMs
      return true
    }
    if (elapsed < FRAME_INTERVAL_MS - PACER_EPSILON_MS) return false
    const intervals = Math.floor((elapsed + PACER_EPSILON_MS) / FRAME_INTERVAL_MS)
    this.lastRenderMs += intervals * FRAME_INTERVAL_MS
    return true
  }

  reset(): void {
    this.lastRenderMs = null
  }
}

/**
 * Windowed FPS meter: record() each event (rendered frame, tracking
 * update) with its timestamp; the reported rate refreshes once per
 * window (~500ms). The meter only measures — it never caps — so a
 * 120/s event stream reads ~120 even though the pacer caps rendering.
 */
export class FpsMeter {
  private windowStartMs: number | null = null
  private count = 0
  private currentFps = 0
  private readonly windowMs: number

  constructor(windowMs = 500) {
    this.windowMs = windowMs
  }

  /** Record one event; returns the current measured FPS. */
  record(nowMs: number): number {
    if (this.windowStartMs === null) {
      this.windowStartMs = nowMs
      this.count = 1
      return this.currentFps
    }
    this.count++
    const elapsed = nowMs - this.windowStartMs
    if (elapsed >= this.windowMs) {
      // count frames span `elapsed` with count-1 intervals between them.
      this.currentFps = ((this.count - 1) * 1000) / elapsed
      this.windowStartMs = nowMs
      this.count = 1
    }
    return this.currentFps
  }

  get fps(): number {
    return this.currentFps
  }
}

/**
 * Bloom tuning. Screenshot review (2026-12-26) showed a uniform bloom
 * strength blows the Convergence point — all 14k particles in a tiny
 * disc — into a screen-filling sun and washes the black background
 * grey. So bloom strength is scaled per technique: near-off for
 * Convergence (the point must stay a very very small white point) and
 * idle (confirmed look, do not change it), full only for the dense
 * Blue/Red/Purple forms whose cores should halo. Threshold is high so
 * only bright cores bloom, not the dispersed starfield.
 */
export const BLOOM_BASE_STRENGTH = 0.32
export const BLOOM_RADIUS = 0.3
export const BLOOM_THRESHOLD = 0.75

export const BLOOM_SCALE: Record<string, number> = {
  idle: 0.3,
  converge: 0.06,
  blue: 1,
  red: 1,
  'blue-red': 1,
  purple: 1.1,
  'gojo-domain': 0.7,
  'sukuna-domain': 0.7,
  getsuga: 0.7,
  bankai: 0.7,
  rasengan: 0.7,
  'rasen-shuriken': 0.7,
}

/** Bloom strength for a technique id (unknown ids get the base). */
export function bloomStrengthFor(techniqueId: string): number {
  return BLOOM_BASE_STRENGTH * (BLOOM_SCALE[techniqueId] ?? 1)
}
