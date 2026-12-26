import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Sukuna's Malevolent Shrine: the pool arranges into a dark shrine —
 * ground platform, twin outer pillars, curved roof, an inner gate arch
 * with a dim sanctum block behind it — in deep blood-reds with only a
 * sparse bone-red highlight along the roof ridge and gate lintel, plus
 * drifting embers. Full-canvas held pose, deliberately darker and more
 * ominous than the Void: most segments sit at low brightness so the
 * silhouette reads against near-black.
 *
 * Segment shares: ground 20%, pillars 20%, roof 20%, gate+sanctum 20%,
 * embers 20%.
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
      this.segment[i] = m < 2 ? 0 : m < 4 ? 1 : m < 6 ? 2 : m < 8 ? 3 : 4
      // 0 ground, 1 pillars, 2 roof, 3 gate arch + sanctum, 4 embers
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const { halfWidth, halfHeight } = ctx
    const t = ctx.reducedMotion ? 0 : elapsed
    const sway = Math.sin(t * 0.5) * halfHeight * 0.012
    const flicker = 0.88 + 0.12 * Math.sin(t * 2.2)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const u = pattern[i4 + 3] // 0..1 along the sub-shape
      const seed = seeds[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      switch (segment[i]) {
        case 0: // Ground platform: darkest red, a low smouldering band.
          x = (u * 2 - 1) * halfWidth * 0.82 + sway
          y = -halfHeight * 0.6 + (seed - 0.5) * halfHeight * 0.07
          z = (pattern[i4 + 2] - 0.5) * 3
          r = 0.34 * flicker
          g = 0.07 * flicker
          b = 0.06 * flicker
          break
        case 1: // Outer pillars: blood-red columns.
          x = (i % 2 === 0 ? -1 : 1) * halfWidth * 0.5 + (seed - 0.5) * halfWidth * 0.045 + sway
          y = (u * 2 - 1) * halfHeight * 0.52
          z = (pattern[i4 + 2] - 0.5) * 2
          r = 0.55 * flicker
          g = 0.12 * flicker
          b = 0.1 * flicker
          break
        case 2: { // Curved roof: deep crimson; ridge particles catch bone-red light.
          const xn = u * 2 - 1
          x = xn * halfWidth * 0.68 + sway
          y = halfHeight * (0.68 - xn * xn * 0.36) + (seed - 0.5) * halfHeight * 0.05
          z = (pattern[i4 + 2] - 0.5) * 2.5
          const ridge = seed > 0.82 ? 1 : 0 // ~18% of roof particles on the ridge line
          const bright = (ridge ? 0.62 : 0.38 + 0.14 * seed) * flicker
          r = (ridge ? 0.85 : 0.72) * bright
          g = (ridge ? 0.52 : 0.16) * bright
          b = (ridge ? 0.38 : 0.13) * bright
          break
        }
        case 3: { // Inner gate arch (two posts + lintel) in front of a dim sanctum.
          if (u < 0.72) {
            // Sanctum block behind the gate: mostly silhouette smoke.
            const side = u < 0.36 ? -1 : 1
            x = side * halfWidth * (0.1 + seed * 0.14) + sway
            y = (pattern[i4] * 0.5 + (seed - 0.5) * 0.5) * halfHeight * 0.62 - halfHeight * 0.08
            z = -1.2 + (pattern[i4 + 1] - 0.5) * 1.5
            const bright = 0.3 * flicker
            r = 0.5 * bright
            g = 0.1 * bright
            b = 0.09 * bright
          } else {
            // Gate arch: posts at ±0.21W rising to a lintel at 0.42H.
            const v = (u - 0.72) / 0.28 // 0..1 along the arch path
            if (v < 0.4) {
              x = -halfWidth * 0.21 + sway
              y = (-0.3 + (v / 0.4) * 0.72) * halfHeight
            } else if (v < 0.8) {
              x = ((v - 0.4) / 0.4 * 2 - 1) * halfWidth * 0.21 + sway
              y = halfHeight * 0.42
            } else {
              x = halfWidth * 0.21 + sway
              y = (0.42 - ((v - 0.8) / 0.2) * 0.72) * halfHeight
            }
            x += (seed - 0.5) * halfWidth * 0.03
            y += (pattern[i4 + 2] - 0.5) * halfHeight * 0.03
            z = (pattern[i4 + 1] - 0.5) * 1.2
            const bright = (0.45 + 0.2 * seed) * flicker
            r = 0.8 * bright
            g = 0.18 * bright
            b = 0.14 * bright
          }
          break
        }
        default: { // Drifting embers: sparse red-orange sparks rising and fading.
          const rise = (seed + t * 0.025) % 1
          x = pattern[i4] * halfWidth * 1.05 + Math.sin(t + seed * 50) * 0.15
          y = (-1.05 + 2.1 * rise) * halfHeight
          z = pattern[i4 + 2] * 4
          const bright = 0.3 * (1 - rise)
          r = 0.85 * bright
          g = 0.22 * bright
          b = 0.12 * bright
        }
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
