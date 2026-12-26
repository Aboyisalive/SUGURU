import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Sukuna's Malevolent Shrine: the pool arranges into a shrine silhouette —
 * ground platform, twin pillars, a curved roof, an inner sanctum block —
 * in bone-white and blood-red, with drifting embers. Full-canvas held pose.
 */
export class SukunaDomainEffect extends BaseTechniqueEffect {
  readonly id = 'sukuna-domain' as const
  readonly label = 'Domain Expansion: Malevolent Shrine'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      const m = i % 10
      this.segment[i] = m < 3 ? 0 : m < 5 ? 1 : m < 7 ? 2 : m < 8 ? 3 : 4
      // 0 ground, 1 pillars, 2 roof, 3 sanctum, 4 embers
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const { halfWidth, halfHeight } = ctx
    const sway = Math.sin(elapsed * 0.5) * halfHeight * 0.015
    const flicker = 0.85 + 0.15 * Math.sin(elapsed * 2.2)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const u = pattern[i4 + 3] // 0..1 along the sub-shape
      const seed = seeds[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      switch (segment[i]) {
        case 0: // Ground platform
          x = (u * 2 - 1) * halfWidth * 0.8 + sway
          y = -halfHeight * 0.58 + (seed - 0.5) * halfHeight * 0.09
          z = (pattern[i4 + 2] - 0.5) * 3
          r = 0.5 * flicker
          g = 0.14 * flicker
          b = 0.12 * flicker
          break
        case 1: // Pillars
          x = (i % 2 === 0 ? -1 : 1) * halfWidth * 0.5 + (seed - 0.5) * halfWidth * 0.05 + sway
          y = (u * 2 - 1) * halfHeight * 0.52
          z = (pattern[i4 + 2] - 0.5) * 2
          r = 0.85 * flicker
          g = 0.22 * flicker
          b = 0.18 * flicker
          break
        case 2: { // Curved roof (parabolic arc) + ridge
          const xn = u * 2 - 1
          x = xn * halfWidth * 0.68 + sway
          y = halfHeight * (0.66 - xn * xn * 0.34) + (seed - 0.5) * halfHeight * 0.06
          z = (pattern[i4 + 2] - 0.5) * 2.5
          const bright = (0.8 + 0.3 * seed) * flicker
          r = 0.92 * bright
          g = 0.86 * bright
          b = 0.74 * bright
          break
        }
        case 3: { // Inner sanctum block
          const xn = (u * 2 - 1) * halfWidth * 0.22
          const yn = (pattern[i4] * 0.5 + (seed - 0.5) * 0.4) * halfHeight * 0.75
          x = xn + sway
          y = yn - halfHeight * 0.05
          z = (pattern[i4 + 1] - 0.5) * 2
          const bright = (0.75 + 0.35 * seed) * flicker
          r = 0.88 * bright
          g = 0.8 * bright
          b = 0.68 * bright
          break
        }
        default: { // Drifting embers
          const rise = (seed + elapsed * 0.03) % 1
          x = pattern[i4] * halfWidth * 1.1 + Math.sin(elapsed + seed * 50) * 0.2
          y = (-1.1 + 2.2 * rise) * halfHeight
          z = pattern[i4 + 2] * 4
          const bright = 0.4 * (1 - rise)
          r = 0.9 * bright
          g = 0.3 * bright
          b = 0.2 * bright
        }
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
