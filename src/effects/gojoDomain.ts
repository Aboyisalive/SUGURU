import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Gojo's Domain Expansion: Infinite Void. A huge event-horizon ring
 * hugging the viewport (slowly turning), a dense blue starfield filling
 * the disc inside the ring (slow counter-rotation, gentle twinkle), a
 * thin stream of falling information at the very centre, and a sparse
 * faint halo outside the ring. Held pose; colours stay in the blue
 * family — the ring is the brightest thing, never white-hot.
 *
 * Segment shares (of the shared pool): ring 30%, inner starfield 50%,
 * centre stream 10%, outer halo 10%. Per-particle brightness is kept
 * low on the dense segments so additive overlap builds depth instead
 * of blowing out to white.
 */
export class GojoDomainEffect extends BaseTechniqueEffect {
  readonly id = 'gojo-domain' as const
  readonly label = 'Domain Expansion: Infinite Void'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      const m = i % 10
      this.segment[i] = m < 3 ? 0 : m < 8 ? 1 : m === 8 ? 2 : 3
      // 0 ring, 1 inner starfield, 2 centre stream, 3 outer halo

      if (this.segment[i] === 1) {
        // Inner disc in polar form: pattern = [cos·√r, sin·√r, z-slab, r]
        // so √r spreads particles evenly over the disc area.
        const i4 = i * 4
        const az = this.pattern[i4 + 3] * Math.PI * 2
        const r = Math.sqrt(Math.random())
        this.pattern[i4] = Math.cos(az) * r
        this.pattern[i4 + 1] = Math.sin(az) * r
        this.pattern[i4 + 2] = Math.random()
        this.pattern[i4 + 3] = r
      }
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const { halfWidth, halfHeight } = ctx
    const t = ctx.reducedMotion ? 0 : elapsed

    // Ring / disc share one ellipse so the starfield ends at the ring.
    const ringRX = halfWidth * 0.94
    const ringRY = halfHeight * 0.92
    const ringRot = t * 0.05
    const discRot = -t * 0.035
    const cosRing = Math.cos(ringRot)
    const sinRing = Math.sin(ringRot)
    const cosDisc = Math.cos(discRot)
    const sinDisc = Math.sin(discRot)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const seg = segment[i]
      const seed = seeds[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (seg === 0) {
        // Event-horizon ring: a thick band hugging the viewport edge.
        const angle = pattern[i4 + 3] * Math.PI * 2
        const band = 0.93 + (seed - 0.5) * 0.1 // thin radial spread around the rim
        const ex = Math.cos(angle) * band
        const ey = Math.sin(angle) * band
        x = (ex * cosRing - ey * sinRing) * ringRX
        y = (ex * sinRing + ey * cosRing) * ringRY
        z = (pattern[i4 + 2] - 0.5) * 1.2
        const bright = 0.5 + 0.18 * Math.sin(t * 1.3 + seed * 40)
        r = 0.42 * bright
        g = 0.68 * bright
        b = 1.08 * bright
      } else if (seg === 1) {
        // Dense starfield inside the ring, slowly counter-rotating.
        const dx = pattern[i4]
        const dy = pattern[i4 + 1]
        x = (dx * cosDisc - dy * sinDisc) * ringRX
        y = (dx * sinDisc + dy * cosDisc) * ringRY
        z = (pattern[i4 + 2] - 0.5) * 4 - 1
        const twinkle = 0.75 + 0.25 * Math.sin(t * (0.6 + seed) + seed * 50)
        const bright = (0.16 + 0.3 * seed) * twinkle
        r = 0.38 * bright
        g = 0.58 * bright
        b = 1.05 * bright
      } else if (seg === 2) {
        // Thin stream of falling information at the centre — kept dim
        // and slightly wider so additive overlap stays a faint thread.
        const cycle = (seed + t * 0.07) % 1
        x = (pattern[i4] * 0.6 + (seed - 0.5) * 0.4) * halfWidth * 0.05
        y = (1.05 - 2.1 * cycle) * halfHeight
        z = pattern[i4 + 2] * 1.5
        const bright = 0.1 + 0.06 * Math.sin(t * 2 + seed * 60)
        r = 0.45 * bright
        g = 0.68 * bright
        b = 1.05 * bright
      } else {
        // Sparse faint halo just outside the ring.
        const angle = pattern[i4 + 3] * Math.PI * 2 + t * 0.02
        const band = 1.02 + seed * 0.22
        x = Math.cos(angle) * ringRX * band
        y = Math.sin(angle) * ringRY * band
        z = (pattern[i4 + 2] - 0.5) * 3 - 1
        const bright = 0.1 + 0.16 * seed
        r = 0.35 * bright
        g = 0.55 * bright
        b = 1.0 * bright
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
