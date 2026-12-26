import { BaseTechniqueEffect, type EffectContext } from './types'

/**
 * Ichigo's Getsuga Tenshō: fired by swinging the two-fingers-horizontal
 * (sword) pose. A crescent blade of energy sweeps along the tracked hand
 * path (ctx.slashPath, world coords): particles assigned to the slash are
 * revealed along the path in a quick sweep, spread into a crescent, then
 * fade. The rest of the pool stays a dim starfield.
 */
export class GetsugaEffect extends BaseTechniqueEffect {
  readonly id = 'getsuga' as const
  readonly label = 'Getsuga Tenshō'

  /** Scratch cumulative path lengths (rebuilt when the path changes). */
  private cumulative = new Float32Array(128)
  /** Numeric fingerprint of the last built path — no per-frame allocation. */
  private pathLen = -1
  private pathFirstX = 0
  private pathFirstY = 0
  private pathLastX = 0
  private pathLastY = 0
  private pathLength = 0

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      this.segment[i] = i % 20 < 11 ? 0 : 1 // 0 = slash blade, 1 = ambient stars
    }
    this.pathLen = -1
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const { halfWidth, halfHeight, slashPath, slashAge } = ctx
    const path = slashPath && slashPath.length >= 2 ? slashPath : null

    if (path) {
      const last = path[path.length - 1]
      // Rebuild lengths only when the path identity changes (numeric
      // fingerprint — the render loop allocates nothing per frame).
      if (
        path.length !== this.pathLen ||
        path[0].x !== this.pathFirstX ||
        path[0].y !== this.pathFirstY ||
        last.x !== this.pathLastX ||
        last.y !== this.pathLastY
      ) {
        this.pathLen = path.length
        this.pathFirstX = path[0].x
        this.pathFirstY = path[0].y
        this.pathLastX = last.x
        this.pathLastY = last.y
        const n = Math.min(path.length, this.cumulative.length)
        this.cumulative[0] = 0
        for (let s = 1; s < n; s++) {
          this.cumulative[s] =
            this.cumulative[s - 1] +
            Math.hypot(path[s].x - path[s - 1].x, path[s].y - path[s - 1].y)
        }
        this.pathLength = this.cumulative[n - 1]
      }
    }

    const reveal = path ? Math.min(1, slashAge / 0.35) : 0
    const fade = slashAge > 0.85 ? Math.max(0, 1 - (slashAge - 0.85) / 0.75) : 1

    for (let i = 0; i < pool.count; i++) {
      const i3 = i * 3
      if (segment[i] === 1 || !path || this.pathLength === 0) {
        // Ambient stars: dim blue, barely drifting.
        const bright = 0.1 + 0.12 * seeds[i]
        pool.setTarget(
          i,
          pool.starHome[i3] * halfWidth,
          pool.starHome[i3 + 1] * halfHeight,
          pool.starHome[i3 + 2],
          bright * 0.7,
          bright * 0.85,
          bright,
        )
        continue
      }

      // Position along the path (unrevealed particles bunch at the sweep tip).
      const u = Math.min(seeds[i], reveal)
      const target = u * this.pathLength
      let s = 1
      while (s < path.length - 1 && this.cumulative[s] < target) s++
      const segLen = Math.max(this.cumulative[s] - this.cumulative[s - 1], 1e-6)
      const frac = (target - this.cumulative[s - 1]) / segLen
      const ax = path[s - 1].x
      const ay = path[s - 1].y
      const bx = path[s].x
      const by = path[s].y
      const px = ax + (bx - ax) * frac
      const py = ay + (by - ay) * frac
      // Perpendicular direction for the crescent spread.
      let perpX = -(by - ay) / segLen
      let perpY = (bx - ax) / segLen
      if (segLen < 1e-5) {
        perpX = 0
        perpY = 1
      }
      const spread = (pattern[i * 4 + 3] - 0.5) * halfHeight * 0.5 * Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.5)
      const x = px + perpX * spread
      const y = py + perpY * spread
      const z = pattern[i * 4 + 2] * 2
      const core = 1 - Math.min(1, Math.abs(pattern[i * 4 + 3] - 0.5) * 2)
      const bright = fade * (0.35 + 0.95 * core) * (seeds[i] <= reveal ? 1 : 0.25)
      // White-hot centre line cooling to blue at the crescent edges.
      pool.setTarget(
        i,
        x,
        y,
        z,
        (0.3 + 0.65 * core) * bright,
        (0.75 + 0.4 * core) * bright,
        1.3 * bright,
      )
    }
    void elapsed
  }
}
