import { BaseParticleEffect, type ParticleSeed } from './types'

/**
 * Point effect: a coral ring with a spiral stream flowing from the
 * fingertip toward the viewer — the particles keep orbiting while the
 * stream continuously spirals outward.
 */
export class OrbitEffect extends BaseParticleEffect {
  readonly id = 'point' as const
  readonly label = 'Point — Orbital stream'

  constructor(count = 6000) {
    super(
      count,
      { size: 0.24, opacity: 0.95 },
      (i, out: ParticleSeed) => {
        if (i % 3 === 0) {
          // The ring itself (in the XY plane, facing the camera).
          const angle = Math.random() * Math.PI * 2
          const radius = 2.6 + (Math.random() - 0.5) * 0.5
          out.x = radius * Math.cos(angle)
          out.y = radius * Math.sin(angle)
          out.z = (Math.random() - 0.5) * 0.4
          out.r = 1
          out.g = 0.45 + Math.random() * 0.3
          out.b = 0.3
        } else {
          // Spiral stream leaving the ring toward +z.
          const t = Math.random()
          const angle = t * Math.PI * 6 + Math.random() * 0.6
          const radius = 2.6 * (1 - t * 0.55)
          out.x = radius * Math.cos(angle)
          out.y = radius * Math.sin(angle)
          out.z = t * 6
          out.r = 1
          out.g = 0.3 + Math.random() * 0.35
          out.b = 0.25 + Math.random() * 0.3
        }
        out.seed = Math.random()
      },
    )
  }

  protected animateParticle(elapsed: number): void {
    const { positions, basePositions, seeds, count, activity } = this
    const scale = 0.3 + 0.7 * activity
    const wobble = 1 + 0.06 * Math.sin(elapsed * 4)

    for (let i = 0; i < count; i++) {
      const i3 = i * 3
      const s = scale * wobble * (1 + 0.05 * Math.sin(elapsed * 3 + seeds[i] * 20))
      positions[i3] = basePositions[i3] * s
      positions[i3 + 1] = basePositions[i3 + 1] * s
      // Stream particles drift toward the viewer and wrap back (seeded phase).
      const flow = (seeds[i] + elapsed * 0.12) % 1
      positions[i3 + 2] = basePositions[i3 + 2] * s + flow * 1.2
    }

    this.points.rotation.z = elapsed * 1.4
  }
}
