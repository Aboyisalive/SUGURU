import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Naruto techniques — STUBS.
 *
 * The effects render simple placeholder shapes so the technique layer is
 * wired end-to-end (registry → scene → pool), but their gestures are
 * disabled in src/gestures.ts (GESTURE_CONFIG) until poses are designed.
 * To enable: define the gesture/matcher there and flip `enabled: true`.
 */

/** Rasengan placeholder: a small, fast-spinning pale-blue orb with a ring. */
export class RasenganEffect extends BaseTechniqueEffect {
  readonly id = 'rasengan' as const
  readonly label = 'Rasengan (placeholder)'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      this.segment[i] = i % 5 === 0 ? 1 : 0 // 0 = orb shell, 1 = equator ring
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const R = ctx.halfHeight * 0.18
    const rot = elapsed * 2.4
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      let x: number, y: number, z: number
      if (segment[i] === 1) {
        const a = pattern[i4 + 3] * Math.PI * 2 + elapsed * 2.4
        x = Math.cos(a) * R * 1.25
        y = Math.sin(a) * R * 1.25
        z = 0
      } else {
        const dx = pattern[i4]
        const dz = pattern[i4 + 2]
        x = (dx * cosR - dz * sinR) * R * (0.5 + pattern[i4 + 3] * 0.5)
        y = pattern[i4 + 1] * R * (0.5 + pattern[i4 + 3] * 0.5)
        z = (dx * sinR + dz * cosR) * R * (0.5 + pattern[i4 + 3] * 0.5)
      }
      const bright = 0.45 + 0.3 * Math.sin(elapsed * 6 + seeds[i] * 30)
      pool.setTarget(i, x, y, z, 0.55 * bright, 0.8 * bright, 1.05 * bright)
    }
  }
}

/** Rasen Shuriken placeholder: a disc with four raised arms, slowly spinning. */
export class RasenShurikenEffect extends BaseTechniqueEffect {
  readonly id = 'rasen-shuriken' as const
  readonly label = 'Rasen Shuriken (placeholder)'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      // Arms are particles whose direction angle lands near a multiple of 90°.
      const angle = Math.atan2(this.pattern[i * 4 + 1], this.pattern[i * 4])
      const nearArm = Math.abs(Math.sin(angle * 2)) > 0.82
      this.segment[i] = nearArm ? 1 : 0
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const R = ctx.halfHeight * 0.3
    const rot = elapsed * 0.8
    const cosR = Math.cos(rot)
    const sinR = Math.sin(rot)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const radius = R * (segment[i] === 1 ? 0.7 + pattern[i4 + 3] * 0.5 : 0.2 + pattern[i4 + 3] * 0.55)
      const x = (dx * cosR - dy * sinR) * radius
      const y = (dx * sinR + dy * cosR) * radius
      const z = pattern[i4 + 2] * R * 0.3
      const bright = (segment[i] === 1 ? 0.8 : 0.45) * (0.8 + 0.2 * Math.sin(elapsed * 3 + seeds[i] * 20))
      pool.setTarget(i, x, y, z, 0.6 * bright, 0.85 * bright, 1.1 * bright)
    }
  }
}
