import { BaseTechniqueEffect, type EffectContext } from './types'
import { IDLE_LAYERS, idleLayerForIndex, wrapToRange } from './idleLayers'

/**
 * Idle state: the shared starfield ("Cursed Energy" at rest).
 *
 * Particles are assigned to three depth layers (see idleLayers.ts):
 * far/mid/near stars drift at different speeds and wrap around the
 * view edges, sit at different depths (near = larger on screen via
 * size attenuation, brighter), and twinkle at per-particle rates for
 * a depth-of-field feel. Layer params are baked into `pattern` at
 * init from the stable pool seeds + index hash, so returning to idle
 * restores the same field. Under reduced motion every position freezes
 * (drift elapsed is pinned to 0) and twinkle becomes a constant.
 */
export class IdleEffect extends BaseTechniqueEffect {
  readonly id = 'idle' as const
  readonly label = 'Cursed Energy'

  constructor(count: number) {
    super(count)
  }

  protected fillPattern(): void {
    // pattern[i*4..]: [layerZ, driftX, driftY, brightness]
    for (let i = 0; i < this.pool.count; i++) {
      const layer = idleLayerForIndex(i)
      const def = IDLE_LAYERS[layer]
      const seed = this.seeds[i]
      const i4 = i * 4
      this.segment[i] = layer
      this.pattern[i4] = def.z + (seed - 0.5) * 2.5
      this.pattern[i4 + 1] = def.driftX * (0.7 + seed * 0.6)
      this.pattern[i4 + 2] = def.driftY * (0.7 + seed * 0.6)
      this.pattern[i4 + 3] = def.brightness
    }
  }

  update(_dt: number, elapsed: number, ctx: EffectContext): void {
    const { pool, pattern, seeds } = this
    const { halfWidth, halfHeight, reducedMotion, cameraZ } = ctx
    const t = reducedMotion ? 0 : elapsed
    const wrapX = halfWidth * 1.45
    const wrapY = halfHeight * 1.3
    for (let i = 0; i < pool.count; i++) {
      const i3 = i * 3
      const i4 = i * 4
      const seed = seeds[i]
      // Scale by depth so every layer covers the full frame on screen:
      // a world x at deep z projects toward the centre by cameraZ/(cameraZ-z).
      const depthScale = (cameraZ - pattern[i4]) / cameraZ
      const bob = reducedMotion ? 0 : Math.sin(elapsed * 0.05 + seed * 40) * 0.08
      const x = wrapToRange(pool.starHome[i3] * halfWidth * depthScale + t * pattern[i4 + 1], wrapX * depthScale)
      const y = wrapToRange(pool.starHome[i3 + 1] * halfHeight * depthScale + t * pattern[i4 + 2] + bob, wrapY * depthScale)
      const twinkle = reducedMotion
        ? 0.75
        : 0.55 + 0.45 * Math.sin(elapsed * (0.5 + seed) + seed * 80)
      const brightness = (0.16 + 0.3 * twinkle * (seed > 0.9 ? 1.6 : 1)) * pattern[i4 + 3]
      pool.setTarget(
        i,
        x,
        y,
        pattern[i4],
        brightness * 0.75,
        brightness * 0.85,
        brightness,
      )
    }
  }
}
