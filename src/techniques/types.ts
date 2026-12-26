/**
 * Technique identifiers — the visual layer's vocabulary. Gesture detection
 * (src/gestures.ts) produces one of these (or 'idle'); the scene morphs the
 * shared particle pool into the matching technique.
 */
export type TechniqueId =
  | 'idle'
  | 'blue'
  | 'red'
  | 'blue-red'
  | 'purple'
  | 'gojo-domain'
  | 'sukuna-domain'
  | 'getsuga'
  | 'bankai'
  | 'rasengan'
  | 'rasen-shuriken'

export interface TechniqueDefinition {
  id: TechniqueId
  /** HUD display name. */
  label: string
  /** Character the technique belongs to (for grouping/styling). */
  character: 'Gojo' | 'Sukuna' | 'Ichigo' | 'Naruto' | '—'
  /**
   * One-shot techniques auto-return to idle after this many seconds.
   * Held techniques (undefined) stay until their gesture is released.
   */
  durationSeconds?: number
  /**
   * Glow/bloom-equivalent strength for this technique (material size,
   * opacity, colour multiplier are derived from it — see
   * src/effects/glow.ts). Purple is the hottest (~4), domains and
   * Blue/Red sit ~2–2.5, idle is neutral (1).
   */
  glowStrength: number
}
