import { TECHNIQUES } from './techniques/registry.ts'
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
 *
 * Reliability layers (in order): per-hand EMA landmark smoothing with a
 * teleport snap, finger-extension hysteresis (separate enter/exit
 * ratios), per-gesture hold/release debounce, and a short re-activation
 * cooldown after a held pose fully releases. The detector output carries
 * the pending candidate + hold progress so the HUD can show charge-up.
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
  /** Raw extension ratios (wrist→tip / wrist→pip) behind `extended`. */
  extensionRatios: [number, number, number, number]
  thumbExtended: boolean
  /** Raw thumb extension ratio behind `thumbExtended`. */
  thumbRatio: number
  palmLength: number
  wrist: { x: number; y: number }
  center: { x: number; y: number }
  indexTip: { x: number; y: number }
  middleTip: { x: number; y: number }
  thumbTip: { x: number; y: number }
  /** thumbTip→indexTip distance / palmLength (pinch reads <= ~0.38). */
  thumbIndexRatio: number
  /** thumbTip→middleTip distance / palmLength (Purple arm reads < ~0.32). */
  thumbMiddleRatio: number
  /** Index finger points up (tip well above its MCP, mostly vertical). */
  indexUp: boolean
  /** Index+middle point sideways (sword posture), mostly horizontal. */
  twoFingersHorizontal: boolean
  /** All fingertips above the wrist (fingers-up posture). */
  fingersUp: boolean
  /** Index/middle tips crossed (x-order inverted vs their knuckles, hand-local). */
  indexMiddleCrossed: boolean
  extendedCount: number
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** Extension ratio for one finger: >~1.2 reads extended, <1 reads folded. */
export function fingerExtensionRatio(
  hand: readonly LandmarkPoint[],
  finger: (typeof FINGERS)[number],
): number {
  return dist(hand[WRIST], hand[finger.tip]) / Math.max(dist(hand[WRIST], hand[finger.pip]), 1e-6)
}

function fingerExtended(hand: readonly LandmarkPoint[], finger: (typeof FINGERS)[number]): boolean {
  return fingerExtensionRatio(hand, finger) > 1.12
}

/** Ratio above which a folded finger counts as extended (hysteresis enter). */
export const EXTEND_ENTER_RATIO = 1.18
/** Ratio below which an extended finger counts as folded (hysteresis exit). */
export const EXTEND_EXIT_RATIO = 1.06

/**
 * One hysteresis step: between the enter/exit ratios the previous state
 * sticks, so a finger hovering at the boundary stops flickering.
 */
export function hysteresisFlag(prev: boolean, ratio: number, enter = EXTEND_ENTER_RATIO, exit = EXTEND_EXIT_RATIO): boolean {
  if (ratio > enter) return true
  if (ratio < exit) return false
  return prev
}

/** Apply `hysteresisFlag` to all four fingers. `prev` null = all folded. */
export function applyExtensionHysteresis(
  prev: readonly boolean[] | null,
  ratios: readonly number[],
): [boolean, boolean, boolean, boolean] {
  return [
    hysteresisFlag(prev?.[0] ?? false, ratios[0] ?? 0),
    hysteresisFlag(prev?.[1] ?? false, ratios[1] ?? 0),
    hysteresisFlag(prev?.[2] ?? false, ratios[2] ?? 0),
    hysteresisFlag(prev?.[3] ?? false, ratios[3] ?? 0),
  ]
}

/** EMA weight given to the newest landmark sample (0..1). */
export const LANDMARK_EMA_ALPHA = 0.5
/** A landmark jumping further than this (normalized units) snaps, no EMA. */
export const LANDMARK_SNAP_DISTANCE = 0.35

/** One EMA step over a whole hand of landmarks. Pure. */
export function emaLandmarks(
  prev: readonly LandmarkPoint[],
  next: readonly LandmarkPoint[],
  alpha: number = LANDMARK_EMA_ALPHA,
): LandmarkPoint[] {
  return next.map((p, i) => {
    const q = prev[i] ?? p
    return {
      x: q.x + (p.x - q.x) * alpha,
      y: q.y + (p.y - q.y) * alpha,
      z: q.z + (p.z - q.z) * alpha,
    }
  })
}

/** After a held pose fully releases, this pause before it can re-arm. */
export const REACTIVATION_COOLDOWN_MS = 200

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

/**
 * Are the index and middle fingertips crossed? Measured in hand-local
 * coordinates: project both tips onto the knuckle axis (index MCP →
 * pinky MCP). Uncrossed, the index tip stays on the index-knuckle side
 * of the middle tip along that axis; crossed, its order inverts by a
 * margin. Using the hand's own axis makes the test invariant to hand
 * rotation, handedness, and camera mirroring — the axis flips together
 * with the hand, so no label-dependent sign juggling is needed. Pure
 * geometry (extension is checked by the matcher). Exported for tests.
 */
export function indexMiddleCrossed(hand: readonly LandmarkPoint[]): boolean {
  if (hand.length < 21) return false
  const axisX = hand[PINKY_MCP].x - hand[INDEX_MCP].x
  const axisY = hand[PINKY_MCP].y - hand[INDEX_MCP].y
  const axisLen = Math.hypot(axisX, axisY)
  if (axisLen < 1e-6) return false
  const ux = axisX / axisLen
  const uy = axisY / axisLen
  const along = (p: LandmarkPoint, origin: LandmarkPoint): number =>
    (p.x - origin.x) * ux + (p.y - origin.y) * uy
  const knuckleGap = along(hand[MIDDLE_MCP], hand[INDEX_MCP])
  if (knuckleGap < 1e-6) return false
  // >0 once the index tip passes the middle tip along the knuckle axis.
  const tipGap = along(hand[INDEX_TIP], hand[MIDDLE_TIP])
  const palmLength = Math.max(dist(hand[WRIST], hand[MIDDLE_MCP]), 1e-6)
  // Margin past the crossing point, in both knuckle-spacing and palm
  // units, so near-parallel fingers with landmark jitter don't trip
  // it. Halved from the original (0.3 / 0.1) after camera feedback
  // that a real crossed sign did not read: a genuinely crossed pair
  // inverts the tip order by roughly a knuckle spacing, so even this
  // smaller margin (still > jitter) separates crossed from parallel,
  // whose tipGap is about -knuckleGap. Unverified on a real camera —
  // do not read this as tuned blind.
  return tipGap > Math.max(knuckleGap * 0.15, palmLength * 0.05)
}

export function extractFeature(
  hand: readonly LandmarkPoint[],
  handedness: Handedness,
  index: number,
): HandFeature | null {
  if (hand.length < 21) return null
  const palmLength = Math.max(dist(hand[WRIST], hand[MIDDLE_MCP]), 1e-6)
  const extensionRatios = FINGERS.map((f) => fingerExtensionRatio(hand, f)) as HandFeature['extensionRatios']
  const extended = FINGERS.map((f) => fingerExtended(hand, f)) as HandFeature['extended']
  const thumbRatio = dist(hand[WRIST], hand[THUMB_TIP]) / Math.max(dist(hand[WRIST], hand[2]), 1e-6)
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
    extensionRatios,
    thumbExtended: thumbRatio > 1.15,
    thumbRatio,
    palmLength,
    wrist: { x: hand[WRIST].x, y: hand[WRIST].y },
    center,
    indexTip: { x: hand[INDEX_TIP].x, y: hand[INDEX_TIP].y },
    middleTip: { x: hand[MIDDLE_TIP].x, y: hand[MIDDLE_TIP].y },
    thumbTip: { x: hand[THUMB_TIP].x, y: hand[THUMB_TIP].y },
    thumbIndexRatio: dist(hand[THUMB_TIP], hand[INDEX_TIP]) / palmLength,
    thumbMiddleRatio: dist(hand[THUMB_TIP], hand[MIDDLE_TIP]) / palmLength,
    indexUp: pointingUp(hand, FINGERS[0]),
    twoFingersHorizontal:
      extended[0] && extended[1] && !extended[2] && !extended[3] &&
      pointingSideways(hand, FINGERS[0]) && pointingSideways(hand, FINGERS[1]),
    fingersUp,
    indexMiddleCrossed: indexMiddleCrossed(hand),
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

/** Centre distance between the two hands, relative to average palm length. */
function centreGap(ctx: MatchContext): number {
  const [a, b] = ctx.hands
  return dist(a.center, b.center) / ((a.palmLength + b.palmLength) / 2)
}

/**
 * Pinch ratios (thumbTip distance / palmLength): a pinch has the thumb
 * touching the INDEX tip (thumbIndexRatio <= ~0.38) while the thumb is
 * NOT close to the middle tip (thumbMiddleRatio >= ~0.55). The second
 * clause keeps the Hollow Purple arm pose (thumb on the middle tip)
 * from reading as a pinch.
 */
export const PINCH_MAX_THUMB_INDEX_RATIO = 0.38
export const PINCH_MIN_THUMB_MIDDLE_RATIO = 0.55

function isPinch(hand: HandFeature): boolean {
  return (
    hand.thumbIndexRatio <= PINCH_MAX_THUMB_INDEX_RATIO &&
    hand.thumbMiddleRatio >= PINCH_MIN_THUMB_MIDDLE_RATIO
  )
}

/**
 * Blue+Red clasp: TWO hands close together, one closed fist resting
 * on/over the other open hand. Handedness labels are ignored (either
 * assignment passes): camera mirroring/occlusion mislabels hands, so
 * requiring right=fist/left=open loses real clasps. Proximity accepts
 * wristGap <= ~1.9 OR centreGap <= ~1.5 palm lengths — a clasp seen
 * from the side can stretch the wrist gap while the hand centres stay
 * stacked, and vice versa; a fist beside a distant open hand meets
 * neither bound. The open hand may read as few as 2 extended fingers
 * under occlusion. The fist hand stays strict: 0 extended, or at most
 * 1 extended only when the other hand is clearly open (>= 3), so a
 * generic two-hand shape cannot qualify by accident. The 1-extended
 * allowance never applies to a clean index-only-up pose: that is the
 * Blue/Red sign (indexOnlyUp), not a stray-finger fist, so an index-up
 * hand held close to an open hand stays Blue/Red instead of being
 * swallowed by the clasp.
 */
export const CLASP_MAX_WRIST_GAP = 1.9
export const CLASP_MAX_CENTRE_GAP = 1.5

function claspAssignment(fistHand: HandFeature, openHand: HandFeature): boolean {
  if (openHand.extendedCount < 2) return false
  if (fistHand.extendedCount === 0) return true
  // One stray finger tolerated against a clearly open hand — unless
  // that finger is a clean index-only-up Blue/Red pose.
  return fistHand.extendedCount <= 1 && openHand.extendedCount >= 3 && !indexOnlyUp(fistHand)
}

function isBlueRedClasp(ctx: MatchContext): boolean {
  if (ctx.hands.length < 2) return false
  if (wristGap(ctx) > CLASP_MAX_WRIST_GAP && centreGap(ctx) > CLASP_MAX_CENTRE_GAP) return false
  const [a, b] = ctx.hands
  return claspAssignment(a, b) || claspAssignment(b, a)
}

const matchers: Record<string, Matcher> = {
  // Gojo Blue: right hand, one finger raised (pointing up).
  blue: ({ hands }) => hands.some((h) => isRightHand(h.handedness) && indexOnlyUp(h)),
  // Gojo Red: left hand, one finger raised (pointing up).
  red: ({ hands }) => hands.some((h) => isLeftHand(h.handedness) && indexOnlyUp(h)),
  // Blue+Red: fist clasped on an open hand (see isBlueRedClasp). Two
  // spheres side by side (effects/blueRed.ts). Checked before
  // converge in GESTURE_CONFIG, and converge explicitly excludes the
  // clasp, so the fist in a clasp never reads as a single-fist point.
  'blue-red': (ctx) => isBlueRedClasp(ctx),
  // Convergence: a single closed fist (either hand) OR a thumb–index
  // pinch (see isPinch), held ~250ms. The whole pool gathers to one
  // tiny white point (effects/converge.ts); release disperses to
  // idle. A fist+open-hand clasp is blue-red, never converge.
  converge: (ctx) =>
    !isBlueRedClasp(ctx) && ctx.hands.some((h) => isFist(h) || isPinch(h)),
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
  // Gojo domain, primary: ONE hand, index+middle extended and crossed,
  // ring+pinky curled (the faithful Void sign). Either hand — the
  // crossing test is hand-local, so mirroring/handedness don't matter.
  // Modest relaxation for camera occlusion: at most ONE of ring/pinky
  // may read extended; both extended is an open hand, not the sign.
  // Alternative (kept): two hands with interlaced, fingers-up tips.
  'gojo-domain': (ctx) => {
    const crossed = ctx.hands.some(
      (h) => h.extended[0] && h.extended[1] && !(h.extended[2] && h.extended[3]) && h.indexMiddleCrossed,
    )
    if (crossed) return true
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
// Hold times are deliberate, not snappy: domains need ~400ms of steady
// pose so passing two-handed shapes don't trigger them, single-finger
// techniques 250ms. Release grace rides over brief tracking dropouts.
export const GESTURE_CONFIG: StaticGestureConfig[] = [
  { id: 'blue-red', matcher: matchers['blue-red'], holdMs: 300, releaseMs: 300, enabled: true },
  { id: 'sukuna-domain', matcher: matchers['sukuna-domain'], holdMs: 400, releaseMs: 350, enabled: true },
  { id: 'gojo-domain', matcher: matchers['gojo-domain'], holdMs: 400, releaseMs: 350, enabled: true },
  { id: 'blue', matcher: matchers.blue, holdMs: 250, releaseMs: 250, enabled: true },
  { id: 'red', matcher: matchers.red, holdMs: 250, releaseMs: 250, enabled: true },
  // After blue-red (priority) and blue/red: a pinch that also reads as
  // a clean index-up is Blue/Red; the typical pinch (index bent to the
  // thumb) matches only converge. The matcher itself excludes clasps.
  { id: 'converge', matcher: matchers.converge, holdMs: 250, releaseMs: 250, enabled: true },
  { id: 'bankai', matcher: matchers.bankai, holdMs: 150, releaseMs: 300, enabled: false },
  // Naruto: mapping exists, gestures undefined — enable when poses are designed.
  { id: 'rasengan', matcher: matchers.rasengan, holdMs: 150, releaseMs: 300, enabled: false },
  { id: 'rasen-shuriken', matcher: matchers['rasen-shuriken'], holdMs: 150, releaseMs: 300, enabled: false },
]

export type GestureEvent =
  | { kind: 'purple' }
  | { kind: 'getsuga'; path: Array<{ x: number; y: number }> }

/** A pose currently being held toward activation (charge-up). */
export interface CandidateInfo {
  id: TechniqueId
  /** Milliseconds the pose has been held so far. */
  holdMs: number
  /** Milliseconds required before it activates. */
  requiredHoldMs: number
  /** holdMs / requiredHoldMs, clamped to 0..1. */
  progress: number
}

/** Per-hand classification summary, for the debug panel. */
export interface FeatureSummary {
  handedness: Handedness
  extended: [boolean, boolean, boolean, boolean]
  extendedCount: number
  thumbExtended: boolean
  indexUp: boolean
  fingersUp: boolean
  indexMiddleCrossed: boolean
  /** thumbTip→middleTip / palmLength (Purple arm/debug `tm:`). */
  thumbMiddleRatio: number
  /** thumbTip→indexTip / palmLength (pinch/debug `ti:`). */
  thumbIndexRatio: number
}

export interface GestureOutput {
  /** Held technique currently active ('idle' when none). */
  technique: TechniqueId
  /** One-shot events fired this frame (Purple flick, Getsuga slash). */
  events: GestureEvent[]
  /** Pending pose + hold progress this frame, or null when none/active. */
  candidate: CandidateInfo | null
  /** Raw matcher winner this frame (debug), regardless of hold state. */
  matched: TechniqueId | null
  /** Landmarks after EMA smoothing — what the classifier actually saw. */
  smoothedHands: LandmarkPoint[][]
  /** Per-hand feature summary (debug), aligned with the input hands. */
  featureSummary: FeatureSummary[]
}

/**
 * Stateful detector: config-driven static matching with hold/release
 * debounce, plus (Stage C) flick/motion state machines. Feed it each new
 * tracked frame with a monotonic timestamp in ms.
 */
/**
 * One-shot gesture tuning (Purple flick / Getsuga slash). Tweak on camera.
 *
 * Hollow Purple is deliberately hard to fire (it misfired on any fast
 * hand motion before): a proper arm pose held continuously, then a
 * fast flick inside bounded windows. False positives are the enemy.
 */
export const SPECIAL_GESTURE_CONFIG = {
  purple: {
    closeRatio: 0.32, // thumb–middle distance / palm length counts as touching
    separateRatio: 0.75, // ...and this far apart counts as released by a flick
    armHoldMs: 200, // touching pose must HOLD this long to arm (not a brush-past)
    armWindowMs: 1200, // flick must happen within this long after arming
    flickWindowMs: 200, // ...and within this long of leaving the close band
    minVelocity: 4.5, // palm-lengths per second of separation = a deliberate flick
    minDeltaRatio: 0.35, // total separation from the held-close ratio
    cooldownMs: 4000, // rest after firing (Purple displays 3s, so >= display + rest)
    frameMin: 0.05, // hand centre must stay inside these frame margins to arm/fire
    frameMax: 0.95,
  },
  getsuga: {
    armHoldMs: 100, // two-fingers-horizontal pose must hold to arm
    minSpeed: 1.1, // normalized image units / second of blade-tip motion
    minDisplacement: 0.1, // total travel since arming
    cooldownMs: 1000,
  },
} as const

/** Stable per-hand key for smoothing/hysteresis state. */
function handKey(handedness: Handedness, index: number): string {
  return handedness !== 'Unknown' ? handedness : `hand-${index}`
}

/**
 * Hollow Purple arm pose: middle fingertip extended with the thumb
 * touching it, ring+pinky curled, and the INDEX CURLED as well. The
 * curled index is a deliberate choice: it separates the flick pose
 * from Blue/Red's index-up sign and from relaxed two-finger shapes,
 * so only the thumb–middle flick pose can arm. A fist (middle
 * curled), an open hand (ring/pinky extended), and an index-up hand
 * (middle curled) can never arm.
 */
function purplePoseOk(hand: HandFeature): boolean {
  return hand.extended[1] && !hand.extended[0] && !hand.extended[2] && !hand.extended[3]
}

/** Loose in-frame gate: hand centre inside the frame margins. */
function purpleInFrame(hand: HandFeature): boolean {
  const cfg = SPECIAL_GESTURE_CONFIG.purple
  return (
    hand.center.x >= cfg.frameMin &&
    hand.center.x <= cfg.frameMax &&
    hand.center.y >= cfg.frameMin &&
    hand.center.y <= cfg.frameMax
  )
}

export class GestureDetector {
  private active: TechniqueId = 'idle'
  private candidate: TechniqueId | null = null
  private candidateSince = 0
  private missingSince: number | null = null
  /** Smoothed landmarks per hand key (EMA state). */
  private smoothedByKey = new Map<string, LandmarkPoint[]>()
  /** Hysteresis state per hand key. */
  private extendedByKey = new Map<string, [boolean, boolean, boolean, boolean]>()
  private thumbByKey = new Map<string, boolean>()
  /** Technique id -> earliest ms it may start a new hold (after release). */
  private reactivateAfter = new Map<TechniqueId, number>()

  // One-shot state (Purple/Getsuga hold the scene for their duration).
  private oneShot: { id: TechniqueId; untilMs: number } | null = null
  private purple = {
    key: '',
    candidateSince: null as number | null, // continuous proper close pose began
    armedAt: null as number | null, // arm hold completed (arm window starts here)
    exitSince: null as number | null, // ratio first left the close band after arming
    exitSamples: 0, // frames spent outside the close band since exitSince
    minCloseRatio: Number.POSITIVE_INFINITY, // tightest ratio held while close/armed
    prevRatio: 0,
    prevTime: 0,
    blocked: false, // disarmed until this hand separates again (window/slow-flick expiry)
    cooldownUntil: 0,
  }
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
    const smoothedHands = this.smoothHands(tracked)
    const rawFeatures = extractFeatures({ hands: smoothedHands, handedness: tracked.handedness })
    const features = this.applyHysteresis(rawFeatures)
    const ctx: MatchContext = { hands: features }
    const featureSummary: FeatureSummary[] = features.map((f) => ({
      handedness: f.handedness,
      extended: [...f.extended] as FeatureSummary['extended'],
      extendedCount: f.extendedCount,
      thumbExtended: f.thumbExtended,
      indexUp: f.indexUp,
      fingersUp: f.fingersUp,
      indexMiddleCrossed: f.indexMiddleCrossed,
      thumbMiddleRatio: f.thumbMiddleRatio,
      thumbIndexRatio: f.thumbIndexRatio,
    }))
    const output = (
      technique: TechniqueId,
      matched: TechniqueId | null,
      candidate: CandidateInfo | null,
    ): GestureOutput => ({ technique, events, candidate, matched, smoothedHands, featureSummary })

    // One-shot state machines can preempt held poses (expanded in Stage C).
    const fired = this.updateSpecials(features, nowMs, events)
    if (fired) return output(fired, null, null)

    const matched = this.matchStatic(ctx)

    if (this.active !== 'idle') {
      if (matched === this.active) {
        this.missingSince = null
        return output(this.active, matched, null)
      }
      this.missingSince ??= nowMs
      const config = GESTURE_CONFIG.find((c) => c.id === this.active)
      const grace = config?.releaseMs ?? 250
      if (nowMs - this.missingSince < grace) return output(this.active, matched, null)
      this.reactivateAfter.set(this.active, nowMs + REACTIVATION_COOLDOWN_MS)
      this.active = 'idle'
      this.missingSince = null
      this.candidate = null
    }

    if (matched === null) {
      this.candidate = null
      return output('idle', null, null)
    }

    // A just-released pose must rest briefly before it can re-arm, so a
    // shaky release/re-grip doesn't immediately re-trigger the effect.
    if (nowMs < (this.reactivateAfter.get(matched) ?? 0)) {
      this.candidate = null
      return output('idle', matched, null)
    }

    if (this.candidate !== matched) {
      this.candidate = matched
      this.candidateSince = nowMs
    }

    const config = GESTURE_CONFIG.find((c) => c.id === matched)!
    const holdMs = nowMs - this.candidateSince
    if (holdMs >= config.holdMs) {
      this.active = matched
      this.candidate = null
      return output(this.active, matched, null)
    }
    return output('idle', matched, {
      id: matched,
      holdMs,
      requiredHoldMs: config.holdMs,
      progress: Math.min(Math.max(holdMs / config.holdMs, 0), 1),
    })
  }

  /**
   * EMA-smooth each hand's landmarks (keyed by handedness/slot), snapping
   * on teleports. State for hands absent this frame is dropped. Aligned
   * with `tracked.hands`.
   */
  private smoothHands(tracked: TrackedHands): LandmarkPoint[][] {
    const seen = new Set<string>()
    const smoothed = tracked.hands.map((hand, i) => {
      const key = handKey(tracked.handedness[i] ?? 'Unknown', i)
      seen.add(key)
      const prev = this.smoothedByKey.get(key)
      const snapped =
        !prev ||
        prev.length !== hand.length ||
        hand.some((p, j) => dist(prev[j], p) > LANDMARK_SNAP_DISTANCE)
      const next = snapped ? hand.map((p) => ({ ...p })) : emaLandmarks(prev, hand)
      this.smoothedByKey.set(key, next)
      return next
    })
    for (const key of this.smoothedByKey.keys()) {
      if (!seen.has(key)) this.smoothedByKey.delete(key)
    }
    return smoothed
  }

  /**
   * Re-derive each feature's extended flags through hysteresis, so a
   * finger whose ratio hovers between the enter/exit thresholds keeps its
   * previous state instead of flickering the matchers.
   */
  private applyHysteresis(features: HandFeature[]): HandFeature[] {
    const seen = new Set<string>()
    const adjusted = features.map((f) => {
      const key = handKey(f.handedness, f.index)
      seen.add(key)
      const extended = applyExtensionHysteresis(this.extendedByKey.get(key) ?? null, f.extensionRatios)
      const thumbExtended = hysteresisFlag(this.thumbByKey.get(key) ?? false, f.thumbRatio)
      this.extendedByKey.set(key, extended)
      this.thumbByKey.set(key, thumbExtended)
      return {
        ...f,
        extended,
        extendedCount: extended.filter(Boolean).length,
        thumbExtended,
        twoFingersHorizontal:
          extended[0] && extended[1] && !extended[2] && !extended[3] &&
          pointingSideways(f.landmarks, FINGERS[0]) && pointingSideways(f.landmarks, FINGERS[1]),
      }
    })
    for (const key of this.extendedByKey.keys()) {
      if (!seen.has(key)) this.extendedByKey.delete(key)
    }
    for (const key of this.thumbByKey.keys()) {
      if (!seen.has(key)) this.thumbByKey.delete(key)
    }
    return adjusted
  }

  private matchStatic(ctx: MatchContext): TechniqueId | null {
    for (const config of GESTURE_CONFIG) {
      if (config.enabled && config.matcher(ctx)) return config.id
    }
    return null
  }

  /**
   * Hollow Purple state machine. Returns true exactly once per flick.
   *
   * Phases (single tracked hand throughout — loss/switch disarms):
   *  1. Arming: purplePoseOk + in-frame + thumb–middle ratio <
   *     closeRatio, held CONTINUOUSLY for armHoldMs. Any break
   *     (pose, ratio, hand) resets the timer — a brush-past or an
   *     oscillating ratio never arms.
   *  2. Armed: the flick must begin and fire within armWindowMs of
   *     arming, else disarm (blocked until the fingers separate and
   *     a fresh hold occurs — no stale armed state).
   *  3. Flick: ratio leaves the close band; fire requires ratio >=
   *     separateRatio, separation delta >= minDeltaRatio from the
   *     held-close ratio, within flickWindowMs of leaving the band,
   *     at >= minVelocity (instantaneous or averaged since exit),
   *     on at least the SECOND frame outside the band (a one-frame
   *     spike cannot fire), with the arm pose still intact.
   *  Slow releases time out of the flick window and block re-arming
   *  until the hand closes again. Cooldown (4000ms) outlasts the 3s
   *  display. Ratios come from EMA-smoothed landmarks, so a real
   *  flick arrives as a fast multi-frame ramp, not a teleport.
   */
  private updatePurple(features: HandFeature[], nowMs: number, events: GestureEvent[]): boolean {
    const cfg = SPECIAL_GESTURE_CONFIG.purple
    const p = this.purple
    const resetArm = (): void => {
      p.key = ''
      p.candidateSince = null
      p.armedAt = null
      p.exitSince = null
      p.exitSamples = 0
      p.minCloseRatio = Number.POSITIVE_INFINITY
      p.blocked = false
    }

    if (nowMs < p.cooldownUntil) {
      resetArm()
      return false
    }

    const keyOf = (f: HandFeature): string =>
      f.handedness !== 'Unknown' ? f.handedness : `hand-${f.index}`

    // Blocked (expired arm / timed-out slow flick): no re-arm until
    // this hand's fingers separate, or the hand leaves the frame.
    if (p.blocked) {
      const blockedHand = p.key ? features.find((f) => keyOf(f) === p.key) : undefined
      if (!blockedHand || blockedHand.thumbMiddleRatio >= cfg.closeRatio) {
        resetArm()
      } else {
        return false
      }
    }

    const hand = p.key ? features.find((f) => keyOf(f) === p.key) : undefined
    if (p.key && !hand) {
      resetArm() // hand lost / switched mid-arm: disarm, never fire for another hand
    } else if (hand && (p.candidateSince !== null || p.armedAt !== null)) {
      if (!purplePoseOk(hand) || !purpleInFrame(hand)) {
        resetArm() // pose broke (or hand left the frame margins): disarm
        return false
      }
      if (p.armedAt !== null) {
        if (nowMs - p.armedAt > cfg.armWindowMs) {
          p.candidateSince = null
          p.armedAt = null
          p.exitSince = null
          p.exitSamples = 0
          p.minCloseRatio = Number.POSITIVE_INFINITY
          p.blocked = true // until the fingers separate and a fresh hold occurs
        } else if (hand.thumbMiddleRatio < cfg.closeRatio) {
          p.exitSince = null
          p.exitSamples = 0
          p.minCloseRatio = Math.min(p.minCloseRatio, hand.thumbMiddleRatio)
        } else {
          if (p.exitSince === null) {
            p.exitSince = nowMs
            p.exitSamples = 1
          } else {
            p.exitSamples += 1
          }
          const dt = (nowMs - p.prevTime) / 1000
          const instantVelocity = dt > 0 ? (hand.thumbMiddleRatio - p.prevRatio) / dt : 0
          const exitDt = (nowMs - p.exitSince) / 1000
          const avgVelocity =
            exitDt > 0 ? (hand.thumbMiddleRatio - p.minCloseRatio) / exitDt : instantVelocity
          const delta = hand.thumbMiddleRatio - p.minCloseRatio
          if (
            hand.thumbMiddleRatio >= cfg.separateRatio &&
            delta >= cfg.minDeltaRatio &&
            p.exitSamples >= 2 &&
            nowMs - p.exitSince <= cfg.flickWindowMs &&
            (instantVelocity >= cfg.minVelocity || avgVelocity >= cfg.minVelocity)
          ) {
            events.push({ kind: 'purple' })
            resetArm()
            p.cooldownUntil = nowMs + cfg.cooldownMs
            p.prevRatio = hand.thumbMiddleRatio
            p.prevTime = nowMs
            this.startOneShot('purple', nowMs)
            return true
          }
          if (nowMs - p.exitSince > cfg.flickWindowMs) {
            // Slow release: never became a flick. Block until re-close.
            p.candidateSince = null
            p.armedAt = null
            p.exitSince = null
            p.exitSamples = 0
            p.minCloseRatio = Number.POSITIVE_INFINITY
            p.blocked = true
          }
        }
      } else if (hand.thumbMiddleRatio < cfg.closeRatio) {
        p.minCloseRatio = Math.min(p.minCloseRatio, hand.thumbMiddleRatio)
        if (p.candidateSince !== null && nowMs - p.candidateSince >= cfg.armHoldMs) {
          p.armedAt = nowMs
        }
      } else {
        resetArm() // rose out of the close band before the hold completed: brush-past
        return false
      }
      p.prevRatio = hand.thumbMiddleRatio
      p.prevTime = nowMs
      return false
    }

    // No active arm for a tracked hand: start a fresh candidate only
    // from a proper, in-frame, touching pose.
    const cand = features.find(
      (f) => purplePoseOk(f) && purpleInFrame(f) && f.thumbMiddleRatio < cfg.closeRatio,
    )
    if (cand) {
      p.key = keyOf(cand)
      p.candidateSince = nowMs
      p.armedAt = null
      p.exitSince = null
      p.exitSamples = 0
      p.minCloseRatio = cand.thumbMiddleRatio
      p.prevRatio = cand.thumbMiddleRatio
      p.prevTime = nowMs
      p.blocked = false
    }
    return false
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

    // --- Hollow Purple: held thumb–middle arm pose, then a deliberate flick.
    if (this.updatePurple(features, nowMs, events)) return 'purple'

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
