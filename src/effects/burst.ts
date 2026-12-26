import { BaseParticleEffect, randomOnShell, type ParticleSeed } from './types'

/**
 * Open-palm effect: an expanding nova. Particles sit on a shell that
 * rhythmically swells outward from the palm, with a brighter core and a
 * slow outward drift of sparks.
 */
export class BurstEffect extends BaseParticleEffect {
  readonly id = 'open-palm' as const
  readonly label = 'Open palm — Nova burst'

  constructor(count = 6000) {
    super(
      count,
      { size: 0.26, opacity: 0.95 },
      (i, out: ParticleSeed) => {
        if (i % 6 === 0) {
          // Bright core motes.
          randomOnShell(0.4 + Math.random() * 0.9, out)
          out.r = 1
          out.g = 0.95
          out.b = 0.85
        } else {
          // Main shell: teal/cyan embers.
          randomOnShell(2.2 + Math.random() * 2.4, out)
          out.r = 0.25 + Math.random() * 0.3
          out.g = 0.75 + Math.random() * 0.25
          out.b = 0.85 + Math.random() * 0.15
        }
        out.seed = Math.random()
      },
    )
  }

  protected animateParticle(elapsed: number): void {
    const { positions, basePositions, seeds, count, activity } = this
    // Shell pulses outward in waves travelling through the particle set.
    const wave = 1 + 0.45 * Math.sin(elapsed * 1.8)
    const scale = (0.3 + 0.7 * activity) * wave

    for (let i = 0; i < count; i++) {
      const i3 = i * 3
      const ripple = 1 + 0.3 * Math.sin(elapsed * 3.2 + seeds[i] * Math.PI * 6)
      const s = scale * ripple
      positions[i3] = basePositions[i3] * s
      positions[i3 + 1] = basePositions[i3 + 1] * s + 0.12 * Math.sin(elapsed * 2 + seeds[i] * 30)
      positions[i3 + 2] = basePositions[i3 + 2] * s
    }

    this.points.rotation.y = elapsed * 0.25
    this.points.rotation.x = elapsed * 0.12
  }
}
