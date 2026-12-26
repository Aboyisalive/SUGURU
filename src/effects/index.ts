import { BankaiEffect } from './bankai'
import { BlueEffect } from './blue'
import { BlueRedEffect } from './blueRed'
import { ConvergeEffect } from './converge'
import { GetsugaEffect } from './getsuga'
import { GojoDomainEffect } from './gojoDomain'
import { IdleEffect } from './idle'
import { RasenganEffect, RasenShurikenEffect } from './naruto'
import { PurpleEffect } from './purple'
import { RedEffect } from './red'
import { SukunaDomainEffect } from './sukunaDomain'
import { ParticlePool } from './pool'
import type { ParticleEffect } from './types'
import type { TechniqueId } from '../techniques/types'

export { ParticlePool } from './pool'
export type { EffectContext, ParticleEffect } from './types'

/**
 * Builds the technique effects, keyed by technique id, all sharing the one
 * ParticlePool. Instances are created once and reused; init() rebuilds a
 * technique's pattern each time it activates. Adding a technique = write
 * its file + add it here + register it in src/techniques/registry.ts.
 */
export function createTechniques(pool: ParticlePool): Map<TechniqueId, ParticleEffect> {
  const effects: ParticleEffect[] = [
    new IdleEffect(pool.count),
    new BlueEffect(pool.count),
    new RedEffect(pool.count),
    new BlueRedEffect(pool.count),
    new ConvergeEffect(pool.count),
    new PurpleEffect(pool.count),
    new GojoDomainEffect(pool.count),
    new SukunaDomainEffect(pool.count),
    new GetsugaEffect(pool.count),
    new BankaiEffect(pool.count),
    new RasenganEffect(pool.count),
    new RasenShurikenEffect(pool.count),
  ]
  const map = new Map<TechniqueId, ParticleEffect>()
  for (const effect of effects) {
    effect.init(pool)
    map.set(effect.id, effect)
  }
  return map
}
