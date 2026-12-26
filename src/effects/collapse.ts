import { BaseParticleEffect, randomOnShell, type ParticleSeed } from './types'

/**
 * Pinch effect: a violet singularity that pulses inward around the pinch
 * point, with a sparse shell of distant debris being dragged toward it.
 */
export class CollapseEffect extends BaseParticleEffect {
  readonly id = 'pinch' as const
  readonly label = 'Pinch — Singularity'

  constructor(count = 6000) {
    super(
      count,
      { size: 0.22, opacity: 0.95 },
      (i, out: ParticleSeed) => {
        if (i % 5 === 0) {
          // Distant debris field.
          randomOnShell(6 + Math.random() * 4, out)
        } else {
          // Dense shell near the core.
          randomOnShell(1.6 + Math.random() * 1.8, out)
        }
        const white = Math.random() < 0.18
        out.r = white ? 1 : 0.55 + Math.random() * 0.3
        out.g = white ? 1 : 0.25 + Math.random() * 0.25
        out.b = 1
        out.seed = Math.random()
      },
    )
  }

  protected animateParticle(elapsed: number): void {
    const { positions, basePositions, seeds, count, activity } = this
    // The whole sphere "breathes" inward/outward; particles also jitter
    // radially on their own phases so the collapse feels violent.
    const globalPulse = 1 - 0.38 * (0.5 + 0.5 * Math.sin(elapsed * 2.6))
    const scale = globalPulse * (0.25 + 0.75 * activity)

    for (let i = 0; i < count; i++) {
      const i3 = i * 3
      const local = 1 + 0.22 * Math.sin(elapsed * 5 + seeds[i] * Math.PI * 8)
      const s = scale * local
      positions[i3] = basePositions[i3] * s
      positions[i3 + 1] = basePositions[i3 + 1] * s + 0.05 * Math.sin(elapsed * 7 + seeds[i] * 40)
      positions[i3 + 2] = basePositions[i3 + 2] * s
    }

    this.points.rotation.y = elapsed * 0.8
    this.points.rotation.z = elapsed * 0.35
  }
}
