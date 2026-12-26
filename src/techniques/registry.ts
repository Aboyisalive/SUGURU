import type { TechniqueDefinition, TechniqueId } from './types'

/**
 * The technique layer's registry: display metadata + lifetime per
 * technique. Gesture detection maps poses to these ids (see
 * src/gestures.ts); src/effects/index.ts maps ids to effect classes.
 * Adding a technique = add its effect file + one entry here + one gesture
 * config entry in src/gestures.ts.
 *
 * Point style: `pointSize`/`hardEdge` describe the shared pool's sprite
 * in this state (see src/effects/glow.ts + pool.ts). Idle, Blue, Red,
 * Blue+Red, Purple, and Converge use tiny hard-edged star points, so
 * their dense patterns stay sharp grains instead of blurring into soft
 * discs; the domains, Getsuga, and the Naruto/Bankai stubs keep the
 * larger soft sprite at ~0.16*sqrt(glowStrength). The scene damps both
 * values toward the active technique each frame.
 */
export const TECHNIQUES: Record<TechniqueId, TechniqueDefinition> = {
  idle: { id: 'idle', label: 'Cursed Energy', character: '—', glowStrength: 1, pointSize: 0.075, hardEdge: 1 },
  blue: { id: 'blue', label: 'Cursed Technique Lapse: Blue', character: 'Gojo', glowStrength: 2.5, pointSize: 0.12, hardEdge: 1 },
  red: { id: 'red', label: 'Reverse Cursed Technique: Red', character: 'Gojo', glowStrength: 2.5, pointSize: 0.12, hardEdge: 1 },
  'blue-red': { id: 'blue-red', label: 'Lapse: Blue + Reversal: Red', character: 'Gojo', glowStrength: 2.5, pointSize: 0.12, hardEdge: 1 },
  converge: { id: 'converge', label: 'Cursed Energy: Convergence', character: '—', glowStrength: 1.8, pointSize: 0.08, hardEdge: 1 },
  purple: { id: 'purple', label: 'Secret Technique: Hollow Purple', character: 'Gojo', durationSeconds: 3, glowStrength: 4, pointSize: 0.12, hardEdge: 1 },
  'gojo-domain': { id: 'gojo-domain', label: 'Domain Expansion: Infinite Void', character: 'Gojo', glowStrength: 2.5, pointSize: 0.253, hardEdge: 0 },
  'sukuna-domain': { id: 'sukuna-domain', label: 'Domain Expansion: Malevolent Shrine', character: 'Sukuna', glowStrength: 2, pointSize: 0.226, hardEdge: 0 },
  getsuga: { id: 'getsuga', label: 'Getsuga Tenshō', character: 'Ichigo', durationSeconds: 1.6, glowStrength: 2, pointSize: 0.226, hardEdge: 0 },
  // Bankai is a stub: effect exists, gesture disabled in config.
  bankai: { id: 'bankai', label: 'Bankai (placeholder)', character: 'Ichigo', glowStrength: 1.5, pointSize: 0.196, hardEdge: 0 },
  // Naruto techniques are stubs: effects exist, gestures disabled in config.
  rasengan: { id: 'rasengan', label: 'Rasengan (placeholder)', character: 'Naruto', glowStrength: 1.5, pointSize: 0.196, hardEdge: 0 },
  'rasen-shuriken': { id: 'rasen-shuriken', label: 'Rasen Shuriken (placeholder)', character: 'Naruto', glowStrength: 1.5, pointSize: 0.196, hardEdge: 0 },
}

export function techniqueLabel(id: TechniqueId): string {
  return TECHNIQUES[id].label
}
