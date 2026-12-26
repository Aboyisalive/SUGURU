import { BaseTechniqueEffect, type EffectContext } from './types'
import { fistCoreTarget, fistStreamTarget, type FistTarget } from './fistMath'

/**
 * Fist close (Blue+Red clasp / closed fist): the whole pool converges
 * into a singular dense bright point at centre — core particles pack
 * into a small white-hot ball (Blue and Red sides merging to white at
 * the middle) while inflow streams spiral in from the wider field,
 * brightening as they arrive. Held for as long as the fist is held;
 * on release the scene morphs back to the dispersed idle starfield.
 * Target math lives in fistMath.ts (pure, unit-tested).
 *
 * Pool split by index: 65% core, 35% inflow stream; stream colour by
 * origin side (direction x: left-origin streams Blue, right-origin Red).
 */
export class FistEffect extends BaseTechniqueEffect {
  readonly id = 'blue-red' as const
  readonly label = 'Lapse: Blue + Reversal: Red'

  /** Reused scratch target — nothing allocated per frame. */
  private readonly target: FistTarget = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      this.segment[i] = i % 20 < 13 ? 0 : 1 // 0 core, 1 inflow stream
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds, target } = this
    const t = ctx.reducedMotion ? 0 : elapsed
    const R = ctx.halfHeight
    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      if (segment[i] === 0) {
        fistCoreTarget(dx, dy, dz, pattern[i4 + 3], seeds[i], t, R, target)
      } else {
        fistStreamTarget(dx, dy, dz, seeds[i], dx >= 0, t, R, target)
      }
      pool.setTarget(i, target.x, target.y, target.z, target.r, target.g, target.b)
    }
  }
}
