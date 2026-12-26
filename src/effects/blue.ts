import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Gojo Blue: a dense jagged sphere that pulls everything inward. The
 * shell carries baked angular grain (spiky, not smooth) with
 * limb-brightened shading, a stream spirals in from afar and is
 * swallowed, and a small white-hot core sits at the centre. The whole
 * orb breathes inward on a slow pulse.
 *
 * Segment shares: shell 55%, inflow 30%, core 15%.
 */
export class BlueEffect extends BaseTechniqueEffect {
  readonly id = 'blue' as const
  readonly label = 'Cursed Technique Lapse: Blue'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      const m = i % 20
      this.segment[i] = m < 11 ? 0 : m < 17 ? 1 : 2 // 0 shell, 1 inflow, 2 core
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
    const rot = t * 0.6
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)
    const rotX = Math.sin(t * 0.4) * 0.35
    const cosX = Math.cos(rotX)
    const sinX = Math.sin(rotX)
    const pulse = 1 - 0.12 * (0.5 + 0.5 * Math.sin(t * 2.1))

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const seed = seeds[i]
      const seg = segment[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (seg === 1) {
        // Inflow: starts far out, spirals inward, brightens as swallowed.
        const cycle = (seed + t * 0.14) % 1
        const radius = (1.0 - 0.62 * cycle) * R * 0.8
        const swirl = cycle * 3.5 + rot
        const cosS = Math.cos(swirl)
        const sinS = Math.sin(swirl)
        x = (dx * cosS - dz * sinS) * radius
        y = dy * radius
        z = (dx * sinS + dz * cosS) * radius
        const bright = 0.08 + 0.34 * cycle
        r = 0.3 * bright
        g = 0.58 * bright
        b = 1.08 * bright
        pool.setTarget(i, x, y, z, r, g, b)
        continue
      }

      const rx = dx * cosR - dz * sinR
      const rz0 = dx * sinR + dz * cosR
      const ry = dy * cosX - rz0 * sinX
      const rz = dy * sinX + rz0 * cosX

      if (seg === 0) {
        // Jagged shell: baked grain × per-particle thickness, breathing in.
        const radius = 0.44 * R * pattern[i4 + 3] * (0.9 + 0.2 * seed) * pulse
        x = rx * radius
        y = ry * radius
        z = rz * radius
        const rim = 1 - Math.min(1, Math.abs(z) / Math.max(radius, 1e-6))
        const bright = (0.27 + 0.29 * seed) * (0.85 + 0.55 * rim * rim)
        r = 0.28 * bright
        g = 0.56 * bright
        b = 1.12 * bright
      } else {
        // Core: small, white-hot blue-white centre (centre-concentrated
        // falloff so the edge glows instead of ending in a hard disc).
        const throb = 0.085 + 0.012 * Math.sin(t * 5 + seed * 20)
        const w = pattern[i4 + 3]
        const radius = throb * R * (0.25 + 0.75 * w * w)
        x = rx * radius
        y = ry * radius
        z = rz * radius
        r = 0.75
        g = 0.92
        b = 1.25
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
