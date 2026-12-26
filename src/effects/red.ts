import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Gojo Red: a red burst that pushes particles outward. Waves of particles
 * erupt from a white-hot core, decelerate as they fly out, and fade —
 * the mirror image of Blue's pull.
 */
export class RedEffect extends BaseTechniqueEffect {
  readonly id = 'red' as const
  readonly label = 'Reverse Cursed Technique: Red'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      this.segment[i] = i % 10 < 8 ? 0 : 1 // 0 = burst stream, 1 = hot core
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const R = ctx.halfHeight
    const rot = elapsed * 0.35
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const rx = dx * cosR - dz * sinR
      const rz = dx * sinR + dz * cosR
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (segment[i] === 0) {
        // Burst wave: ease-out flight from core to ~0.6R, colour cools off.
        const cycle = (seeds[i] + elapsed * 0.42) % 1
        const eased = 1 - Math.pow(1 - cycle, 3)
        const radius = (0.06 + 0.58 * eased) * R
        x = rx * radius
        y = dy * radius
        z = rz * radius
        const heat = 1 - cycle
        r = 1.15 * (0.45 + 0.55 * heat)
        g = (0.12 + 0.5 * heat * heat) * (0.5 + 0.5 * heat)
        b = 0.35 * heat * heat * heat
      } else {
        // Core: tight, throbbing, white-hot.
        const throb = 0.09 + 0.02 * Math.sin(elapsed * 6 + seeds[i] * 20)
        const radius = throb * R * (0.5 + pattern[i4 + 3])
        x = rx * radius
        y = dy * radius
        z = rz * radius
        r = 1.3
        g = 0.75
        b = 0.55
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
