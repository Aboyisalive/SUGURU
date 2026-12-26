import { BaseTechniqueEffect, type EffectContext } from './types'
import { convergeTarget, type ConvergeTarget } from './convergeMath'

/**
 * Convergence (closed fist or thumb–index pinch): the whole pool
 * gathers to a singular tiny white point at screen centre — every
 * particle inside a fraction of a percent of the view height, no
 * inflow streams, nothing orbiting outside the point while held.
 * On release the scene morphs back to the dispersed idle starfield.
 * Target math lives in convergeMath.ts (pure, unit-tested).
 *
 * Distinct from Blue+Red (blueRed.ts): that is the fist-clasped-on-
 * open-hand sign showing two spheres; this is the single fist/pinch.
 */
export class ConvergeEffect extends BaseTechniqueEffect {
  readonly id = 'converge' as const
  readonly label = 'Cursed Energy: Convergence'

  /** Reused scratch target — nothing allocated per frame. */
  private readonly target: ConvergeTarget = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      this.segment[i] = 0
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, seeds, target } = this
    const t = ctx.reducedMotion ? 0 : elapsed
    const R = ctx.halfHeight
    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      convergeTarget(pattern[i4], pattern[i4 + 1], pattern[i4 + 2], pattern[i4 + 3], seeds[i], t, R, target)
      pool.setTarget(i, target.x, target.y, target.z, target.r, target.g, target.b)
    }
  }
}
