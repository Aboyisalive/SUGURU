import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Blue + Red together (clasped hands): both orbs side by side, unmerged.
 * Pool is split by particle index — even particles form Blue on the left
 * (inward pull), odd form Red on the right (outward burst).
 */
export class BlueRedEffect extends BaseTechniqueEffect {
  readonly id = 'blue-red' as const
  readonly label = 'Lapse: Blue + Reversal: Red'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      const sub = i % 10
      this.segment[i] = i % 2 === 0 ? (sub < 7 ? 0 : 1) : sub < 8 ? 2 : 3
      // 0 blue shell, 1 blue inflow, 2 red burst, 3 red core
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const R = ctx.halfHeight
    const blueX = -ctx.halfWidth * 0.27
    const redX = ctx.halfWidth * 0.27
    const rot = elapsed * 0.6
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const w = pattern[i4 + 3]
      const rx = dx * cosR - dz * sinR
      const rz = dx * sinR + dz * cosR
      const seg = segment[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (seg === 0) {
        const pulse = 1 - 0.18 * (0.5 + 0.5 * Math.sin(elapsed * 2.3 + w * 9))
        const radius = (0.15 + 0.1 * w) * R * pulse
        x = blueX + rx * radius
        y = dy * radius
        z = rz * radius
        const bright = 0.55 + 0.45 * seeds[i]
        r = 0.25 * bright
        g = 0.55 * bright
        b = 1.1 * bright
      } else if (seg === 1) {
        const cycle = (seeds[i] + elapsed * 0.16) % 1
        const radius = (0.75 - 0.55 * cycle) * R * 0.8
        x = blueX + rx * radius
        y = dy * radius
        z = rz * radius
        const bright = 0.25 + cycle * 0.9
        r = 0.2 * bright
        g = 0.5 * bright
        b = 1.0 * bright
      } else if (seg === 2) {
        const cycle = (seeds[i] + elapsed * 0.42) % 1
        const eased = 1 - Math.pow(1 - cycle, 3)
        const radius = (0.04 + 0.34 * eased) * R
        x = redX + rx * radius
        y = dy * radius
        z = rz * radius
        const heat = 1 - cycle
        r = 1.15 * (0.45 + 0.55 * heat)
        g = (0.12 + 0.5 * heat * heat) * (0.5 + 0.5 * heat)
        b = 0.35 * heat * heat * heat
      } else {
        const radius = (0.06 + 0.015 * Math.sin(elapsed * 6 + seeds[i] * 20)) * R * (0.5 + w)
        x = redX + rx * radius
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
