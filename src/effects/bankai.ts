import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Ichigo's Bankai — STUB.
 *
 * Placeholder visual only (a tight black-and-silver core with a bright rim,
 * suggesting Tensa Zangetsu's compressed form). No gesture is mapped to it
 * yet: its entry in GESTURE_CONFIG (src/gestures.ts) is disabled. Define a
 * pose/matcher there and flip `enabled: true` to activate.
 */
export class BankaiEffect extends BaseTechniqueEffect {
  readonly id = 'bankai' as const
  readonly label = 'Bankai (placeholder)'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      this.segment[i] = i % 5 === 0 ? 1 : 0 // 0 = dark core, 1 = silver rim
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const R = ctx.halfHeight
    const rot = elapsed * 0.5
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dz = pattern[i4 + 2]
      const rx = dx * cosR - dz * sinR
      const rz = dx * sinR + dz * cosR
      let radius: number, r: number, g: number, b: number
      if (segment[i] === 1) {
        radius = R * (0.2 + 0.03 * Math.sin(elapsed * 2 + seeds[i] * 20)) * (0.8 + pattern[i4 + 3] * 0.25)
        const bright = 0.7 + 0.3 * seeds[i]
        r = 0.8 * bright
        g = 0.85 * bright
        b = 0.95 * bright
      } else {
        radius = R * 0.16 * (0.35 + pattern[i4 + 3] * 0.65)
        const bright = 0.25 + 0.3 * seeds[i]
        r = 0.5 * bright
        g = 0.6 * bright
        b = 0.75 * bright
      }
      pool.setTarget(
        i,
        rx * radius,
        pattern[i4 + 1] * radius,
        rz * radius,
        r,
        g,
        b,
      )
    }
  }
}
