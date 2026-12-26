import { BaseTechniqueEffect, type EffectContext } from './types'
import { clamp01, easeInOutCubic } from './transition'

/**
 * Hollow Purple: fired by the thumb–middle flick release (one-shot).
 * Most of the pool forms a massive violet sphere at centre — grainy
 * particle surface (per-particle radial grain baked into the pattern,
 * plus a faint time shimmer), a bright rim at the limb, a white-violet
 * core, and a chaotic swirl (composed Y rotation + X wobble + jitter).
 * The sphere inflates over ~0.9s, holds, then fades before the pool
 * releases back to idle (scene-owned 3s lifetime).
 *
 * Segment shares: shell 65%, inflow stream 25%, core 10%. Shell
 * brightness is limb-weighted so the disc centre stays deep violet
 * instead of stacking front+back layers into a white blob.
 */
export class PurpleEffect extends BaseTechniqueEffect {
  readonly id = 'purple' as const
  readonly label = 'Secret Technique: Hollow Purple'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    for (let i = 0; i < this.pool.count; i++) {
      this.randomDirection(i)
      const m = i % 20
      this.segment[i] = m < 13 ? 0 : m < 18 ? 1 : 2 // 0 shell, 1 inflow, 2 core
      if (this.segment[i] === 0) {
        // Grainy surface: bake a per-particle radial scale (0.82..1.18)
        // from a hash of the direction, stored over pattern+3.
        const i4 = i * 4
        const h = Math.sin(this.pattern[i4] * 23.7 + this.pattern[i4 + 1] * 17.3 + this.pattern[i4 + 2] * 13.1) * 43758.5453
        this.pattern[i4 + 3] = 0.88 + 0.24 * (h - Math.floor(h))
      }
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, segment, seeds } = this
    const age = ctx.age
    const t = ctx.reducedMotion ? 0 : elapsed
    const form = easeInOutCubic(clamp01(age / 0.9))
    const fade = age > 2.4 ? Math.max(0, 1 - (age - 2.4) / 0.6) : 1
    const R = ctx.halfHeight * 0.8 * (0.3 + 0.7 * form)

    const rotY = t * 0.45
    const cosY = Math.cos(rotY)
    const sinY = Math.sin(rotY)
    const rotX = Math.sin(t * 0.37) * 0.45
    const cosX = Math.cos(rotX)
    const sinX = Math.sin(rotX)

    for (let i = 0; i < pool.count; i++) {
      const i4 = i * 4
      const dx = pattern[i4]
      const dy = pattern[i4 + 1]
      const dz = pattern[i4 + 2]
      const seed = seeds[i]
      const seg = segment[i]
      let x: number, y: number, z: number, r: number, g: number, b: number

      if (seg === 1) {
        // Inflow stream: spirals in from afar and feeds the sphere.
        const cycle = (seed + age * 0.32) % 1
        const radius = R * (1.75 - 0.8 * Math.pow(cycle, 1.5)) * (0.6 + 0.4 * pattern[i4 + 3])
        const spin = cycle * 4 + t * 0.9
        const cosS = Math.cos(spin)
        const sinS = Math.sin(spin)
        x = (dx * cosS - dz * sinS) * radius
        y = dy * radius
        z = (dx * sinS + dz * cosS) * radius
        const bright = (0.06 + 0.26 * cycle) * fade * form
        r = 0.5 * bright
        g = 0.18 * bright
        b = 1.0 * bright
        pool.setTarget(i, x, y, z, r, g, b)
        continue
      }

      // Shell + core share the composed rotation.
      const rx = dx * cosY - dz * sinY
      const rz0 = dx * sinY + dz * cosY
      const ry = dy * cosX - rz0 * sinX
      const rz = dy * sinX + rz0 * cosX

      if (seg === 0) {
        const shimmer = 1 + 0.02 * Math.sin(t * 3.1 + seed * 47)
        const radius = R * pattern[i4 + 3] * (0.94 + 0.12 * seed) * shimmer
        x = rx * radius + Math.cos(t * 2.2 + seed * 43) * 0.015 * ctx.halfHeight
        y = ry * radius + Math.sin(t * 2.6 + seed * 61) * 0.02 * ctx.halfHeight
        z = rz * radius
        // Limb (rim) where the surface turns edge-on: |z| ~ 0.
        const rim = 1 - Math.min(1, Math.abs(z) / Math.max(radius, 1e-6))
        const bright = (0.16 + 0.12 * seed) * (0.65 + 1.0 * rim * rim) * fade * (0.35 + 0.65 * form)
        r = (0.42 + 0.22 * rim) * bright
        g = (0.14 + 0.22 * rim) * bright
        b = (0.85 + 0.28 * rim) * bright
      } else {
        // Core: tight, searing violet-white centre, concentrated
        // toward the middle so it glows instead of ending in a disc.
        const w = pattern[i4 + 3]
        const radius = R * 0.16 * (0.15 + 0.85 * w * w)
        x = rx * radius
        y = ry * radius
        z = rz * radius
        const bright = 0.55 * fade * form * (0.8 + 0.2 * Math.sin(t * 5 + seed * 30))
        r = 0.85 * bright
        g = 0.62 * bright
        b = 1.15 * bright
      }
      pool.setTarget(i, x, y, z, r, g, b)
    }
  }
}
