import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Hollow Purple: fired by the thumb–middle flick release (one-shot).
 * Particles spiral inward from across the canvas into a violent violet
 * convergence at centre, flare, then the pool releases back to idle.
 */
export class PurpleEffect extends BaseTechniqueEffect {
  readonly id = 'purple' as const
  readonly label = 'Secret Technique: Hollow Purple'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      this.segment[i] = 0
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, seeds } = this
    const R = ctx.halfHeight
    // Collapse completes ~2.2s in, flares, then fades before idle resumes.
    const fade = ctx.age > 2.4 ? Math.max(0, 1 - (ctx.age - 2.4) / 0.6) : 1

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const w = pattern[i4 + 3]

      const cycle = (seeds[i] + ctx.age * 0.45) % 1
      const easeIn = cycle * cycle
      const radius = (1.25 - 1.18 * easeIn) * R * (0.55 + 0.45 * w)
      // Spiral tightens as the particle falls in.
      const angY = elapsed * 0.5 + (1 - cycle) * 2.4
      const angZ = (1 - cycle) * 1.6
      const cosY = Math.cos(angY)
      const sinY = Math.sin(angY)
      let x = (dx * cosY - dz * sinY) * radius
      let y = dy * radius
      const cosZ = Math.cos(angZ)
      const sinZ = Math.sin(angZ)
      const x2 = x * cosZ - y * sinZ
      y = x * sinZ + y * cosZ
      x = x2
      const z = (dx * sinY + dz * cosY) * radius

      // Deep violet far out → bright violet → white-hot at the core.
      const heat = easeIn
      const bright = (0.35 + 0.85 * heat) * fade
      const r = (0.45 + 0.55 * heat) * bright
      const g = (0.12 + 0.3 * heat) * bright
      const b = (0.8 + 0.35 * heat) * bright
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
