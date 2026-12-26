import { BurstEffect } from './burst'
import { CollapseEffect } from './collapse'
import { OrbitEffect } from './orbit'
import type { ParticleEffect } from './types'

export type { EffectId, ParticleEffect } from './types'

/**
 * The effect pool. Every effect is constructed exactly once here and reused
 * for the whole session; the scene just toggles them active/inactive.
 * Adding an effect = write its file + add one line below.
 */
export function createEffects(): ParticleEffect[] {
  return [new CollapseEffect(), new BurstEffect(), new OrbitEffect()]
}
