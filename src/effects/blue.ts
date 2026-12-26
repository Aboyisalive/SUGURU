import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Gojo Blue: a blue sphere that pulls particles inward. Most particles form
 * a pulsing shell/orb dragged toward the core; a stream continually spirals
 * in from afar and is swallowed by the orb.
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
      this.segment[i] = i % 10 < 7 ? 0 : 1 // 0 = orb shell, 1 = inflow stream
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const R = ctx.halfHeight
    const rot = elapsed * 0.7
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)
    const pulse = 1 - 0.16 * (0.5 + 0.5 * Math.sin(elapsed * 2.3))

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const w = pattern[i4 + 3]
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (segment[i] === 0) {
        // Orb shell: radius ~0.22R..0.38R, breathing inward.
        const radius = (0.22 + 0.16 * w) * R * pulse
        const rx = dx * cosR - dz * sinR
        const rz = dx * sinR + dz * cosR
        x = rx * radius
        y = dy * radius
        z = rz * radius
        const bright = 0.55 + 0.45 * seeds[i]
        r = 0.25 * bright
        g = 0.55 * bright
        b = 1.1 * bright
      } else {
        // Inflow: starts far out, spirals inward, brightens as swallowed.
        const cycle = (seeds[i] + elapsed * 0.16) % 1
        const radius = (1.05 - 0.8 * cycle) * R * 0.85
        const swirl = cycle * 3.5 + elapsed * 0.7
        const cosS = Math.cos(swirl)
        const sinS = Math.sin(swirl)
        const rx = dx * cosS - dz * sinS
        const rz = dx * sinS + dz * cosS
        x = rx * radius
        y = dy * radius
        z = rz * radius
        const bright = 0.25 + cycle * 0.9
        r = 0.2 * bright
        g = 0.5 * bright
        b = 1.0 * bright
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
