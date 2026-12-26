import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Gojo's Domain Expansion: full-canvas. A bright event-horizon ring, a
 * vertical stream of falling information at centre, and a deep cosmos
 * shell filling the rest of the screen.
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
      const m = i % 4
      this.segment[i] = m === 0 ? 0 : m === 1 ? 1 : 2 // ring, column, cosmos
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const { halfWidth, halfHeight } = ctx

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const seg = segment[i]
      const seed = seeds[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (seg === 0) {
        // Event-horizon ring (ellipse hugging the viewport).
        const angle = pattern[i4 + 3] * Math.PI * 2 + elapsed * 0.12
        const jitter = 1 + (seed - 0.5) * 0.04
        x = Math.cos(angle) * halfWidth * 0.82 * jitter
        y = Math.sin(angle) * halfHeight * 0.8 * jitter
        z = (pattern[i4 + 2] - 0.5) * 1.5
        const bright = 0.9 + 0.25 * Math.sin(elapsed * 2 + seed * 40)
        r = 0.75 * bright
        g = 0.95 * bright
        b = 1.25 * bright
      } else if (seg === 1) {
        // Vertical stream of information falling through the centre.
        const cycle = (seed + elapsed * 0.09) % 1
        x = (pattern[i4] + (seed - 0.5) * 0.3) * halfWidth * 0.07
        y = (1.15 - 2.3 * cycle) * halfHeight
        z = pattern[i4 + 2] * 2
        const bright = 0.6 + 0.4 * Math.sin(elapsed * 3 + seed * 60)
        r = 0.7 * bright
        g = 0.9 * bright
        b = 1.2 * bright
      } else {
        // Cosmos shell filling the screen, slowly rotating.
        const rot = elapsed * 0.03
        const cosR = Math.cos(rot)
        const sinR = Math.sin(rot)
        const dx = pattern[i4]
        const dz = pattern[i4 + 2]
        x = (dx * cosR - dz * sinR) * halfWidth * 1.15
        y = pattern[i4 + 1] * halfHeight * 1.08
        z = (dx * sinR + dz * cosR) * 6 - 2
        const bright = 0.25 + 0.35 * seed
        r = 0.35 * bright
        g = 0.55 * bright
        b = 1.0 * bright
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
