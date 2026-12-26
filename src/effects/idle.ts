import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Idle state: the shared starfield. Particles sit at their pool "home"
 * positions (scaled to the view) and drift almost imperceptibly, with a
 * gentle twinkle. Every technique returns to this when its gesture ends.
 */
export class IdleEffect extends BaseTechniqueEffect {
  readonly id = 'idle' as const
  readonly label = 'Idle — Starfield'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    // Idle uses the pool's starHome directly; no extra pattern needed.
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool } = this
    const { halfWidth, halfHeight } = ctx
    for (let i = 0; i < pool.count; i++) {
      const i3 = i * 3
      const seed = pool.seeds[i]
      const driftX = Math.sin(elapsed * 0.05 + seed * 40) * 0.15
      const driftY = Math.cos(elapsed * 0.04 + seed * 31) * 0.12
      const twinkle = 0.55 + 0.45 * Math.sin(elapsed * (0.5 + seed) + seed * 80)
      const brightness = 0.16 + 0.3 * twinkle * (seed > 0.9 ? 1.6 : 1)
      pool.setTarget(
        i,
        pool.starHome[i3] * halfWidth + driftX,
        pool.starHome[i3 + 1] * halfHeight + driftY,
        pool.starHome[i3 + 2],
        brightness * 0.75,
        brightness * 0.85,
        brightness,
      )
    }
  }
}
