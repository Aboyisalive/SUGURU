import type { TechniqueDefinition, TechniqueId } from './types'

/**
 * The technique layer's registry: display metadata + lifetime per
 * technique. Gesture detection maps poses to these ids (see
 * src/gestures.ts); src/effects/index.ts maps ids to effect classes.
 * Adding a technique = add its effect file + one entry here + one gesture
 * config entry in src/gestures.ts.
 */
export const TECHNIQUES: Record<TechniqueId, TechniqueDefinition> = {
  idle: { id: 'idle', label: 'Cursed Energy', character: '—', glowStrength: 1 },
  blue: { id: 'blue', label: 'Cursed Technique Lapse: Blue', character: 'Gojo', glowStrength: 2.5 },
  red: { id: 'red', label: 'Reverse Cursed Technique: Red', character: 'Gojo', glowStrength: 2.5 },
  'blue-red': { id: 'blue-red', label: 'Lapse: Blue + Reversal: Red', character: 'Gojo', glowStrength: 2.5 },
  purple: { id: 'purple', label: 'Secret Technique: Hollow Purple', character: 'Gojo', durationSeconds: 3, glowStrength: 4 },
  'gojo-domain': { id: 'gojo-domain', label: 'Domain Expansion: Infinite Void', character: 'Gojo', glowStrength: 2.5 },
  'sukuna-domain': { id: 'sukuna-domain', label: 'Domain Expansion: Malevolent Shrine', character: 'Sukuna', glowStrength: 2 },
  getsuga: { id: 'getsuga', label: 'Getsuga Tenshō', character: 'Ichigo', durationSeconds: 1.6, glowStrength: 2 },
  // Bankai is a stub: effect exists, gesture disabled in config.
  bankai: { id: 'bankai', label: 'Bankai (placeholder)', character: 'Ichigo', glowStrength: 1.5 },
  // Naruto techniques are stubs: effects exist, gestures disabled in config.
  rasengan: { id: 'rasengan', label: 'Rasengan (placeholder)', character: 'Naruto', glowStrength: 1.5 },
  'rasen-shuriken': { id: 'rasen-shuriken', label: 'Rasen Shuriken (placeholder)', character: 'Naruto', glowStrength: 1.5 },
}

export function techniqueLabel(id: TechniqueId): string {
  return TECHNIQUES[id].label
}
