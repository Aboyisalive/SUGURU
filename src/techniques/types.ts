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
  | 'converge'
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
  /**
   * Shared-pool point size (world units) for this state, damped toward
   * in the scene so switches never pop. Idle, Blue, Red, Blue+Red,
   * Purple, and Converge are tiny sharp star points (see registry);
   * the domains/Getsuga/stubs keep the larger soft sprite size
   * (~BASE_PARTICLE_SIZE * sqrt(glowStrength)).
   */
  pointSize: number
  /**
   * Sprite hardness 0..1: 0 = soft radial-gradient glow sprite (the
   * domains/Getsuga/stubs), 1 = hard-edged sharp star disc (idle and
   * the Blue/Red/Purple/Blue+Red/Converge states). Damped like pointSize.
   */
  hardEdge: number
}
