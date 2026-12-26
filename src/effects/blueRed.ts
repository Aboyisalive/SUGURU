import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Blue + Red together (clasped hands): two dense jagged spheres side
 * by side, unmerged — Blue on the left pulling inward, Red on the
 * right pushing outward — each with a small white-hot core. Same
 * visual language as the solo Blue/Red effects (baked angular grain,
 * limb-brightened shell shading), at roughly half the radius.
 *
 * Pool split by index parity; each half: shell 55%, stream 30%, core 15%.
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
      const m = i % 20
      const sub = m < 11 ? 0 : m < 17 ? 1 : 2 // 0 shell, 1 stream, 2 core
      this.segment[i] = i % 2 === 0 ? sub : sub + 3 // +3 = red side
      if (sub === 0) {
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
    const blueX = -ctx.halfWidth * 0.27
    const redX = ctx.halfWidth * 0.27
    const rot = t * 0.5
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)
    const rotX = Math.sin(t * 0.35) * 0.3
    const cosX = Math.cos(rotX)
    const sinX = Math.sin(rotX)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const seed = seeds[i]
      const seg = segment[i]
      const isRed = seg >= 3
      const kind = seg % 3 // 0 shell, 1 stream, 2 core
      const cx = isRed ? redX : blueX
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (kind === 1) {
        if (isRed) {
          // Red outflow: erupts, decelerates, cools.
          const cycle = (seed + t * 0.3) % 1
          const eased = 1 - Math.pow(1 - cycle, 3)
          const radius = (0.18 + 0.34 * eased) * R * (0.75 + pattern[i4 + 3] * 0.4)
          x = cx + dx * radius
          y = dy * radius
          z = dz * radius
          const heat = 1 - cycle
          const bright = 0.2 + 0.42 * heat
          r = 1.12 * bright
          g = (0.03 + 0.12 * heat * heat * heat) * bright
          b = 0.08 * heat * heat * heat * bright
        } else {
          // Blue inflow: spirals in and is swallowed.
          const cycle = (seed + t * 0.14) % 1
          const radius = (0.62 - 0.4 * cycle) * R * 0.8
          const swirl = cycle * 3.5 + rot
          const cosS = Math.cos(swirl)
          const sinS = Math.sin(swirl)
          x = cx + (dx * cosS - dz * sinS) * radius
          y = dy * radius
          z = (dx * sinS + dz * cosS) * radius
          const bright = 0.08 + 0.34 * cycle
          r = 0.3 * bright
          g = 0.58 * bright
          b = 1.08 * bright
        }
        pool.setTarget(i, x, y, z, r, g, b)
        continue
      }

      const rx = dx * cosR - dz * sinR
      const rz0 = dx * sinR + dz * cosR
      const ry = dy * cosX - rz0 * sinX
      const rz = dy * sinX + rz0 * cosX

      if (kind === 0) {
        const wobble = isRed
          ? 1 + 0.1 * Math.sin(t * 2.3 + seed * 31)
          : 1 - 0.12 * (0.5 + 0.5 * Math.sin(t * 2.1 + seed * 9))
        const radius = 0.27 * R * pattern[i4 + 3] * (0.9 + 0.2 * seed) * wobble
        x = cx + rx * radius
        y = ry * radius
        z = rz * radius
        const rim = 1 - Math.min(1, Math.abs(z) / Math.max(radius, 1e-6))
        const bright = (isRed ? 0.26 + 0.28 * seed : 0.29 + 0.31 * seed) * (0.85 + 0.55 * rim * rim)
        if (isRed) {
          r = 1.08 * bright
          g = (0.07 + 0.09 * rim) * bright
          b = 0.06 * bright * rim
        } else {
          r = 0.28 * bright
          g = 0.56 * bright
          b = 1.12 * bright
        }
      } else {
        // White-hot core (pale blue-white left, white-orange right),
        // centre-concentrated so the edge glows instead of ending hard.
        const throb = 0.05 + 0.01 * Math.sin(t * 5.5 + seed * 20)
        const w = pattern[i4 + 3]
        const radius = throb * R * (0.25 + 0.75 * w * w)
        x = cx + rx * radius
        y = ry * radius
        z = rz * radius
        if (isRed) {
          r = 1.3
          g = 0.92
          b = 0.68
        } else {
          r = 0.75
          g = 0.92
          b = 1.25
        }
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
