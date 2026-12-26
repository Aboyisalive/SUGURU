import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Gojo Red: the mirror of Blue — a dense jagged sphere that pushes
 * everything outward. The shell carries baked angular grain with
 * animated spikes (radius shimmer per particle), streaks erupt from
 * the shell and decelerate as they fly out cooling from white-orange
 * to ember red, and a tight white-hot core throbs at the centre.
 *
 * Segment shares: shell 55%, outflow streaks 30%, core 15%.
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
      const m = i % 20
      this.segment[i] = m < 11 ? 0 : m < 17 ? 1 : 2 // 0 shell, 1 outflow, 2 core
      if (this.segment[i] === 0) {
        // Jagged radius baked from the direction (0.82..1.18), over pattern+3.
        const i4 = i * 4
        const g = 0.5 + 0.5 * Math.sin(this.pattern[i4] * 12.9 + this.pattern[i4 + 1] * 7.7) * Math.sin(this.pattern[i4 + 2] * 15.3 - this.pattern[i4] * 5.1)
        this.pattern[i4 + 3] = 0.82 + 0.36 * g
      }
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const t = ctx.reducedMotion ? 0 : elapsed
    const R = ctx.halfHeight
    const rot = t * 0.35
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)
    const rotX = Math.sin(t * 0.3) * 0.3
    const cosX = Math.cos(rotX)
    const sinX = Math.sin(rotX)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const seed = seeds[i]
      const seg = segment[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (seg === 1) {
        // Outflow streak: erupts from the shell, decelerates, cools off.
        const cycle = (seed + t * 0.3) % 1
        const eased = 1 - Math.pow(1 - cycle, 3)
        const radius = (0.3 + 0.55 * eased) * R * (0.75 + pattern[i4 + 3] * 0.4)
        x = dx * radius
        y = dy * radius
        z = dz * radius
        const heat = 1 - cycle
        const bright = 0.2 + 0.42 * heat
        r = 1.12 * bright
        g = (0.03 + 0.12 * heat * heat * heat) * bright
        b = 0.08 * heat * heat * heat * bright
        pool.setTarget(i, x, y, z, r, g, b)
        continue
      }

      const rx = dx * cosR - dz * sinR
      const rz0 = dx * sinR + dz * cosR
      const ry = dy * cosX - rz0 * sinX
      const rz = dy * sinX + rz0 * cosX

      if (seg === 0) {
        // Jagged shell with animated spikes along each particle's grain.
        const spike = 1 + 0.1 * Math.sin(t * 2.3 + seed * 31)
        const radius = 0.44 * R * pattern[i4 + 3] * (0.9 + 0.2 * seed) * spike
        x = rx * radius
        y = ry * radius
        z = rz * radius
        const rim = 1 - Math.min(1, Math.abs(z) / Math.max(radius, 1e-6))
        const bright = (0.24 + 0.26 * seed) * (0.85 + 0.55 * rim * rim)
        r = 1.08 * bright
        g = (0.07 + 0.09 * rim) * bright
        b = 0.06 * bright * rim
      } else {
        // Core: tight, throbbing, white-hot, centre-concentrated.
        const throb = 0.085 + 0.015 * Math.sin(t * 6 + seed * 20)
        const w = pattern[i4 + 3]
        const radius = throb * R * (0.25 + 0.75 * w * w)
        x = rx * radius
        y = ry * radius
        z = rz * radius
        r = 1.3
        g = 0.92
        b = 0.68
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
