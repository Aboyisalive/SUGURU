import type { TechniqueDefinition, TechniqueId } from './types'

/**
 * The technique layer's registry: display metadata + lifetime per
 * technique. Gesture detection maps poses to these ids (see
 * src/gestures.ts); src/effects/index.ts maps ids to effect classes.
 * Adding a technique = add its effect file + one entry here + one gesture
 * config entry in src/gestures.ts.
 */
export const TECHNIQUES: Record<TechniqueId, TechniqueDefinition> = {
  idle: { id: 'idle', label: 'Idle — Starfield', character: '—' },
  blue: { id: 'blue', label: 'Cursed Technique: Blue', character: 'Gojo' },
  red: { id: 'red', label: 'Cursed Technique: Red', character: 'Gojo' },
  'blue-red': { id: 'blue-red', label: 'Blue + Red', character: 'Gojo' },
  purple: { id: 'purple', label: 'Secret Technique: Hollow Purple', character: 'Gojo', durationSeconds: 3 },
  'gojo-domain': { id: 'gojo-domain', label: 'Domain Expansion: Infinite Void', character: 'Gojo' },
  'sukuna-domain': { id: 'sukuna-domain', label: 'Domain Expansion: Malevolent Shrine', character: 'Sukuna' },
  getsuga: { id: 'getsuga', label: 'Getsuga Tenshō', character: 'Ichigo', durationSeconds: 1.6 },
  // Bankai is a stub: effect exists, gesture disabled in config.
  bankai: { id: 'bankai', label: 'Bankai (placeholder)', character: 'Ichigo' },
  // Naruto techniques are stubs: effects exist, gestures disabled in config.
  rasengan: { id: 'rasengan', label: 'Rasengan (placeholder)', character: 'Naruto' },
  'rasen-shuriken': { id: 'rasen-shuriken', label: 'Rasen Shuriken (placeholder)', character: 'Naruto' },
}

export function techniqueLabel(id: TechniqueId): string {
  return TECHNIQUES[id].label
}
