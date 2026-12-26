import { TECHNIQUES } from './techniques/registry'
import type { TechniqueId } from './techniques/types'
import type { Handedness, LandmarkPoint, TrackedHands } from './tracking'

/**
 * Gesture detection — its own module, config-driven.
 *
 * Each gesture is one entry in GESTURE_CONFIG: an id, a matcher over
 * extracted hand features, hold/release timing, and an enabled flag.
 * The detector walks the config in priority order and applies debounce
 * (hold-to-activate, grace-to-release) generically, so entries never
 * hardcode timing logic. One-shot gestures (Purple flick, Getsuga slash)
 * have extra state machines below the static matcher loop.
 *
 * Adding a gesture: write a matcher over HandFeature[], add a config
 * entry, and register the technique in src/techniques/registry.ts.
 * Pure + typed (no DOM/MediaPipe/Three) → unit-testable with synthetics.
 */

/** Flip if MediaPipe's handedness labels turn out mirrored on your setup. */
export const SWAP_HANDEDNESS_LABELS = false

function isRightHand(label: Handedness): boolean {
  const effective = SWAP_HANDEDNESS_LABELS ? (label === 'Left' ? 'Right' : label === 'Right' ? 'Left' : label) : label
  return effective === 'Right'
}

function isLeftHand(label: Handedness): boolean {
  const effective = SWAP_HANDEDNESS_LABELS ? (label === 'Left' ? 'Right' : label === 'Right' ? 'Left' : label) : label
  return effective === 'Left'
}

// MediaPipe hand landmark indices.
const WRIST = 0
const THUMB_TIP = 4
const INDEX_TIP = 8
const MIDDLE_TIP = 12
const MIDDLE_MCP = 9
const PINKY_MCP = 17
const INDEX_MCP = 5

const FINGERS = [
  { tip: 8, pip: 6, mcp: INDEX_MCP },
  { tip: 12, pip: 10, mcp: MIDDLE_MCP },
  { tip: 16, pip: 14, mcp: 13 },
  { tip: 20, pip: 18, mcp: PINKY_MCP },
] as const

export interface HandFeature {
  index: number
  handedness: Handedness
  landmarks: readonly LandmarkPoint[]
  /** [index, middle, ring, pinky] extended? (ratio-based, orientation-free) */
  extended: [boolean, boolean, boolean, boolean]
  thumbExtended: boolean
  palmLength: number
  wrist: { x: number; y: number }
  center: { x: number; y: number }
  indexTip: { x: number; y: number }
  middleTip: { x: number; y: number }
  thumbTip: { x: number; y: number }
  /** Index finger points up (tip well above its MCP, mostly vertical). */
  indexUp: boolean
  /** Index+middle point sideways (sword posture), mostly horizontal. */
  twoFingersHorizontal: boolean
  /** All fingertips above the wrist (fingers-up posture). */
  fingersUp: boolean
  extendedCount: number
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function fingerExtended(hand: readonly LandmarkPoint[], finger: (typeof FINGERS)[number]): boolean {
  return dist(hand[WRIST], hand[finger.tip]) > dist(hand[WRIST], hand[finger.pip]) * 1.12
}

/** Direction of a finger (mcp→tip): 'up' if steeply upward, 'sideways' if mostly horizontal. */
function pointingUp(hand: readonly LandmarkPoint[], finger: (typeof FINGERS)[number]): boolean {
  const dx = hand[finger.tip].x - hand[finger.mcp].x
  const dy = hand[finger.tip].y - hand[finger.mcp].y
  return dy < 0 && Math.abs(dy) > Math.abs(dx) * 1.2
}

function pointingSideways(hand: readonly LandmarkPoint[], finger: (typeof FINGERS)[number]): boolean {
  const dx = hand[finger.tip].x - hand[finger.mcp].x
  const dy = hand[finger.tip].y - hand[finger.mcp].y
  return Math.abs(dx) > Math.abs(dy) * 1.4
}

export function extractFeature(
  hand: readonly LandmarkPoint[],
  handedness: Handedness,
  index: number,
): HandFeature | null {
  if (hand.length < 21) return null
  const palmLength = Math.max(dist(hand[WRIST], hand[MIDDLE_MCP]), 1e-6)
  const extended = FINGERS.map((f) => fingerExtended(hand, f)) as HandFeature['extended']
  const centerPoints = [hand[WRIST], hand[INDEX_MCP], hand[MIDDLE_MCP], hand[PINKY_MCP]]
  const center = {
    x: centerPoints.reduce((s, p) => s + p.x, 0) / centerPoints.length,
    y: centerPoints.reduce((s, p) => s + p.y, 0) / centerPoints.length,
  }
  const fingersUp = FINGERS.every((f) => hand[f.tip].y < hand[WRIST].y - palmLength * 0.3)
  return {
    index,
    handedness,
    landmarks: hand,
    extended,
    thumbExtended: dist(hand[WRIST], hand[THUMB_TIP]) > dist(hand[WRIST], hand[2]) * 1.15,
    palmLength,
    wrist: { x: hand[WRIST].x, y: hand[WRIST].y },
    center,
    indexTip: { x: hand[INDEX_TIP].x, y: hand[INDEX_TIP].y },
    middleTip: { x: hand[MIDDLE_TIP].x, y: hand[MIDDLE_TIP].y },
    thumbTip: { x: hand[THUMB_TIP].x, y: hand[THUMB_TIP].y },
    indexUp: pointingUp(hand, FINGERS[0]),
    twoFingersHorizontal:
      extended[0] && extended[1] && !extended[2] && !extended[3] &&
      pointingSideways(hand, FINGERS[0]) && pointingSideways(hand, FINGERS[1]),
    fingersUp,
    extendedCount: extended.filter(Boolean).length,
  }
}

export function extractFeatures(tracked: TrackedHands): HandFeature[] {
  const features: HandFeature[] = []
  tracked.hands.forEach((hand, i) => {
    const feature = extractFeature(hand, tracked.handedness[i] ?? 'Unknown', i)
    if (feature) features.push(feature)
  })
  return features
}

export interface MatchContext {
  hands: HandFeature[]
}

type Matcher = (ctx: MatchContext) => boolean

const indexOnlyUp = (hand: HandFeature): boolean =>
  hand.extended[0] && !hand.extended[1] && !hand.extended[2] && !hand.extended[3] && hand.indexUp

const fullFingersUpPairs = (ctx: MatchContext): HandFeature[] | null => {
  if (ctx.hands.length < 2) return null
  const up = ctx.hands.filter((h) => h.extendedCount >= 3 && h.fingersUp)
  return up.length >= 2 ? up : null
}

/** Distance between the two wrists, relative to average palm length. */
function wristGap(ctx: MatchContext): number {
  const [a, b] = ctx.hands
  const avgPalm = (a.palmLength + b.palmLength) / 2
  return dist(a.wrist, b.wrist) / avgPalm
}

function isFist(hand: HandFeature): boolean {
  return hand.extendedCount === 0
}

function isOpenHand(hand: HandFeature): boolean {
  return hand.extendedCount >= 3
}

const matchers: Record<string, Matcher> = {
  // Gojo Blue: right hand, one finger raised (pointing up).
  blue: ({ hands }) => hands.some((h) => isRightHand(h.handedness) && indexOnlyUp(h)),
  // Gojo Red: left hand, one finger raised (pointing up).
  red: ({ hands }) => hands.some((h) => isLeftHand(h.handedness) && indexOnlyUp(h)),
  // Blue+Red clasped: hands together (wrists close); the right-labelled
  // hand is the closed fist on top of the open left hand.
  'blue-red': (ctx) => {
    if (ctx.hands.length < 2 || wristGap(ctx) > 1.3) return false
    const [a, b] = ctx.hands
    const byLabel = (x: HandFeature, y: HandFeature) => {
      if (isRightHand(x.handedness) && isLeftHand(y.handedness)) return [x, y] as const
      if (isRightHand(y.handedness) && isLeftHand(x.handedness)) return [y, x] as const
      return null
    }
    const labelled = byLabel(a, b)
    if (labelled) {
      const [right, left] = labelled
      return isFist(right) && isOpenHand(left)
    }
    // Labels unknown: fall back to geometry — topmost wrist is the fist.
    const top = a.wrist.y <= b.wrist.y ? a : b
    const bottom = top === a ? b : a
    return isFist(top) && isOpenHand(bottom)
  },
  // Sukuna domain: palms pressed together — both hands fingers-up, wrists
  // close, centres nearly aligned, fingertips grouped per hand (not alternating).
  'sukuna-domain': (ctx) => {
    const up = fullFingersUpPairs(ctx)
    if (!up || wristGap(ctx) > 1.5) return false
    const [a, b] = up
    const centreGap = dist(a.center, b.center) / ((a.palmLength + b.palmLength) / 2)
    if (centreGap > 1.1) return false
    return !tipsAlternate(a, b)
  },
  // Gojo domain: interlaced hands — both fingers-up, fingertips interleaved.
  'gojo-domain': (ctx) => {
    const up = fullFingersUpPairs(ctx)
    if (!up) return false
    const [a, b] = up
    return tipsAlternate(a, b)
  },
  // Placeholders (disabled below until gestures are defined).
  bankai: () => false,
  rasengan: () => false,
  'rasen-shuriken': () => false,
}

/** True when the two hands' fingertips interleave when sorted by x. */
function tipsAlternate(a: HandFeature, b: HandFeature): boolean {
  const tips = [
    ...FINGERS.map((f) => ({ x: a.landmarks[f.tip].x, side: 0 })),
    ...FINGERS.map((f) => ({ x: b.landmarks[f.tip].x, side: 1 })),
  ].sort((p, q) => p.x - q.x)
  let alternations = 0
  for (let i = 1; i < tips.length; i++) {
    if (tips[i].side !== tips[i - 1].side) alternations++
  }
  return alternations >= 3
}

export interface StaticGestureConfig {
  id: Exclude<TechniqueId, 'idle' | 'purple' | 'getsuga'>
  matcher: Matcher
  /** Pose must hold this long before activation (debounce). */
  holdMs: number
  /** Pose may be lost for this long before deactivation (flicker grace). */
  releaseMs: number
  enabled: boolean
}

/**
 * Static (held-pose) gestures, in priority order. Purple and Getsuga are
 * one-shot/motion gestures handled by their state machines in the detector.
 */
export const GESTURE_CONFIG: StaticGestureConfig[] = [
  { id: 'blue-red', matcher: matchers['blue-red'], holdMs: 150, releaseMs: 300, enabled: true },
  { id: 'sukuna-domain', matcher: matchers['sukuna-domain'], holdMs: 180, releaseMs: 350, enabled: true },
  { id: 'gojo-domain', matcher: matchers['gojo-domain'], holdMs: 180, releaseMs: 350, enabled: true },
  { id: 'blue', matcher: matchers.blue, holdMs: 120, releaseMs: 250, enabled: true },
  { id: 'red', matcher: matchers.red, holdMs: 120, releaseMs: 250, enabled: true },
  { id: 'bankai', matcher: matchers.bankai, holdMs: 150, releaseMs: 300, enabled: false },
  // Naruto: mapping exists, gestures undefined — enable when poses are designed.
  { id: 'rasengan', matcher: matchers.rasengan, holdMs: 150, releaseMs: 300, enabled: false },
  { id: 'rasen-shuriken', matcher: matchers['rasen-shuriken'], holdMs: 150, releaseMs: 300, enabled: false },
]

export type GestureEvent =
  | { kind: 'purple' }
  | { kind: 'getsuga'; path: Array<{ x: number; y: number }> }

export interface GestureOutput {
  /** Held technique currently active ('idle' when none). */
  technique: TechniqueId
  /** One-shot events fired this frame (Purple flick, Getsuga slash). */
  events: GestureEvent[]
}

const idleOutput = (events: GestureEvent[] = []): GestureOutput => ({ technique: 'idle', events })

/**
 * Stateful detector: config-driven static matching with hold/release
 * debounce, plus (Stage C) flick/motion state machines. Feed it each new
 * tracked frame with a monotonic timestamp in ms.
 */
/** One-shot gesture tuning (Purple flick / Getsuga slash). Tweak on camera. */
export const SPECIAL_GESTURE_CONFIG = {
  purple: {
    closeRatio: 0.4, // thumb–middle distance / palm length counts as touching
    separateRatio: 0.55, // ...and this far apart counts as released
    armHoldMs: 60, // touching must hold this long to arm (not a brush-past)
    minVelocity: 2.5, // palm-lengths per second of separation = a flick
    cooldownMs: 1500,
  },
  getsuga: {
    armHoldMs: 100, // two-fingers-horizontal pose must hold to arm
    minSpeed: 1.1, // normalized image units / second of blade-tip motion
    minDisplacement: 0.1, // total travel since arming
    cooldownMs: 1000,
  },
} as const

export class GestureDetector {
  private active: TechniqueId = 'idle'
  private candidate: TechniqueId | null = null
  private candidateSince = 0
  private missingSince: number | null = null

  // One-shot state (Purple/Getsuga hold the scene for their duration).
  private oneShot: { id: TechniqueId; untilMs: number } | null = null
  private purple = { key: '', armedSince: 0, prevRatio: 0, prevTime: 0, cooldownUntil: 0 }
  private getsuga = {
    key: '',
    armedSince: 0,
    lastPoint: { x: 0, y: 0 },
    lastTime: 0,
    path: [] as Array<{ x: number; y: number }>,
    cooldownUntil: 0,
  }

  update(tracked: TrackedHands, nowMs: number): GestureOutput {
    const events: GestureEvent[] = []
    const features = extractFeatures(tracked)
    const ctx: MatchContext = { hands: features }

    // One-shot state machines can preempt held poses (expanded in Stage C).
    const fired = this.updateSpecials(features, nowMs, events)
    if (fired) return { technique: fired, events }

    const matched = this.matchStatic(ctx)

    if (this.active !== 'idle') {
      if (matched === this.active) {
        this.missingSince = null
        return { technique: this.active, events }
      }
      this.missingSince ??= nowMs
      const config = GESTURE_CONFIG.find((c) => c.id === this.active)
      const grace = config?.releaseMs ?? 250
      if (nowMs - this.missingSince < grace) return { technique: this.active, events }
      this.active = 'idle'
      this.missingSince = null
      this.candidate = null
    }

    if (matched === null) {
      this.candidate = null
      return idleOutput(events)
    }

    if (this.candidate !== matched) {
      this.candidate = matched
      this.candidateSince = nowMs
      return idleOutput(events)
    }

    const config = GESTURE_CONFIG.find((c) => c.id === matched)!
    if (nowMs - this.candidateSince >= config.holdMs) {
      this.active = matched
      this.candidate = null
      return { technique: this.active, events }
    }
    return idleOutput(events)
  }

  private matchStatic(ctx: MatchContext): TechniqueId | null {
    for (const config of GESTURE_CONFIG) {
      if (config.enabled && config.matcher(ctx)) return config.id
    }
    return null
  }

  /**
   * One-shot state machines. Returns the technique to show this frame
   * (a just-fired gesture, or one still within its duration), else null.
   */
  private updateSpecials(
    features: HandFeature[],
    nowMs: number,
    events: GestureEvent[],
  ): TechniqueId | null {
    if (this.oneShot) {
      if (nowMs < this.oneShot.untilMs) return this.oneShot.id
      this.oneShot = null
    }

    // --- Hollow Purple: thumb touching middle fingertip, then flick apart.
    const purpleCfg = SPECIAL_GESTURE_CONFIG.purple
    if (nowMs >= this.purple.cooldownUntil && features.length > 0) {
      let best: HandFeature | null = null
      let bestRatio = Number.POSITIVE_INFINITY
      for (const f of features) {
        const ratio = dist(f.thumbTip, f.middleTip) / f.palmLength
        if (ratio < bestRatio) {
          bestRatio = ratio
          best = f
        }
      }
      if (best) {
        const key = best.handedness !== 'Unknown' ? best.handedness : `hand-${best.index}`
        if (bestRatio < purpleCfg.closeRatio) {
          if (this.purple.key !== key || this.purple.armedSince === 0) {
            this.purple = { ...this.purple, key, armedSince: nowMs }
          }
          this.purple.prevRatio = bestRatio
          this.purple.prevTime = nowMs
        } else if (this.purple.key === key && this.purple.armedSince > 0 && nowMs - this.purple.armedSince >= purpleCfg.armHoldMs) {
          const dt = (nowMs - this.purple.prevTime) / 1000
          const velocity = dt > 0 ? (bestRatio - this.purple.prevRatio) / dt : 0
          if (bestRatio >= purpleCfg.separateRatio && velocity >= purpleCfg.minVelocity) {
            events.push({ kind: 'purple' })
            this.purple.armedSince = 0
            this.purple.cooldownUntil = nowMs + purpleCfg.cooldownMs
            this.startOneShot('purple', nowMs)
            return 'purple'
          }
          if (bestRatio > 1.2) this.purple.armedSince = 0 // slow release: disarm
          this.purple.prevRatio = bestRatio
          this.purple.prevTime = nowMs
        } else {
          this.purple.prevRatio = bestRatio
          this.purple.prevTime = nowMs
          if (bestRatio > 1.2) this.purple.armedSince = 0
        }
      }
    }

    // --- Getsuga: two fingers horizontal (sword), then swing the blade tip.
    const getsugaCfg = SPECIAL_GESTURE_CONFIG.getsuga
    const blade = features.find((f) => f.twoFingersHorizontal) ?? null
    if (blade && nowMs >= this.getsuga.cooldownUntil) {
      const key = blade.handedness !== 'Unknown' ? blade.handedness : `hand-${blade.index}`
      const point = {
        x: (blade.indexTip.x + blade.middleTip.x) / 2,
        y: (blade.indexTip.y + blade.middleTip.y) / 2,
      }
      if (this.getsuga.key !== key || this.getsuga.armedSince === 0) {
        this.getsuga = { ...this.getsuga, key, armedSince: nowMs, path: [point] }
      } else {
        const dt = (nowMs - this.getsuga.lastTime) / 1000
        const speed = dt > 0 ? dist(point, this.getsuga.lastPoint) / dt : 0
        const lastOnPath = this.getsuga.path[this.getsuga.path.length - 1]
        if (!lastOnPath || dist(point, lastOnPath) > 0.015) {
          this.getsuga.path.push(point)
          if (this.getsuga.path.length > 48) this.getsuga.path.shift()
        }
        const displacement = this.getsuga.path.length
          ? dist(point, this.getsuga.path[0])
          : 0
        if (
          nowMs - this.getsuga.armedSince >= getsugaCfg.armHoldMs &&
          speed >= getsugaCfg.minSpeed &&
          displacement >= getsugaCfg.minDisplacement
        ) {
          events.push({ kind: 'getsuga', path: [...this.getsuga.path] })
          this.getsuga.armedSince = 0
          this.getsuga.path = []
          this.getsuga.cooldownUntil = nowMs + getsugaCfg.cooldownMs
          this.startOneShot('getsuga', nowMs)
          return 'getsuga'
        }
        if (nowMs - this.getsuga.armedSince > 2500) {
          this.getsuga.armedSince = nowMs // stale pose: re-arm window
          this.getsuga.path = [point]
        }
      }
      this.getsuga.lastPoint = point
      this.getsuga.lastTime = nowMs
    } else {
      this.getsuga.armedSince = 0
      this.getsuga.path = []
    }

    return null
  }

  private startOneShot(id: TechniqueId, nowMs: number): void {
    const duration = TECHNIQUES[id].durationSeconds ?? 1
    this.oneShot = { id, untilMs: nowMs + duration * 1000 }
    this.active = 'idle'
    this.candidate = null
  }
}
