import type { TechniqueId } from '../techniques/types'
import type { ParticlePool } from './pool'

/** Per-frame context handed to the active technique. */
export interface EffectContext {
  /** Seconds since the technique was activated (0 for idle's first frame). */
  age: number
  /** Half-extents of the view at z=0 (world units), updated on resize. */
  halfWidth: number
  halfHeight: number
  /**
   * Getsuga slash path in world coordinates (from the tracked hand motion),
   * or null when no slash is in flight.
   */
  slashPath: ReadonlyArray<{ x: number; y: number }> | null
  /** Seconds since the current slash was triggered. */
  slashAge: number
  /** prefers-reduced-motion: effects should go static/near-static. */
  reducedMotion: boolean
  /** Camera z position; layer depth scaling is (cameraZ - z) / cameraZ. */
  cameraZ: number
}

/**
 * Common interface for every technique effect. One implementation per file
 * in src/effects/. Effects share the single ParticlePool: init() (re)builds
 * the technique's particle pattern, update() writes pool targets, and
 * dispose() releases resources at shutdown (not on deactivation — the pool
 * and effect instances live for the whole session).
 */
export interface ParticleEffect {
  readonly id: TechniqueId
  readonly label: string
  init(pool: ParticlePool): void
  update(dt: number, elapsed: number, ctx: EffectContext): void
  dispose(): void
}

/**
 * Convenience base: stores the pool and preallocated per-particle pattern
 * arrays (direction/segment/seed) that subclasses fill in init() and read
 * in update(). Pattern buffers are allocated once per effect instance.
 */
export abstract class BaseTechniqueEffect implements ParticleEffect {
  abstract readonly id: TechniqueId
  abstract readonly label: string

  protected pool!: ParticlePool
  /** Unit direction / normalized pattern coordinates per particle. */
  protected readonly pattern: Float32Array
  /** Per-particle segment id (which sub-shape it belongs to). */
  protected readonly segment: Uint8Array
  /** Per-particle random phase, 0..1 (mirrors pool.seeds at init time). */
  protected readonly seeds: Float32Array
  protected readonly count: number

  protected constructor(count: number) {
    this.count = count
    this.pattern = new Float32Array(count * 4)
    this.segment = new Uint8Array(count)
    this.seeds = new Float32Array(count)
  }

  init(pool: ParticlePool): void {
    this.pool = pool
    this.seeds.set(pool.seeds.subarray(0, this.count))
    this.fillPattern()
  }

  /** Fills `pattern`/`segment` for this activation. Called by init(). */
  protected abstract fillPattern(): void

  abstract update(dt: number, elapsed: number, ctx: EffectContext): void

  dispose(): void {
    // Patterns are plain arrays; nothing GPU-side beyond the shared pool.
  }

  /** Random unit-sphere direction written at pattern[i*4..]. */
  protected randomDirection(i: number): void {
    const theta = Math.random() * Math.PI * 2
    const u = Math.random() * 2 - 1
    const ring = Math.sqrt(Math.max(0, 1 - u * u))
    const i4 = i * 4
    this.pattern[i4] = ring * Math.cos(theta)
    this.pattern[i4 + 1] = ring * Math.sin(theta)
    this.pattern[i4 + 2] = u
    this.pattern[i4 + 3] = Math.random()
  }
}
