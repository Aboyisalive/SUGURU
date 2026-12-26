import type { LandmarkPoint } from './tracking'

/**
 * Gesture classification from hand landmarks. Pure functions over plain
 * landmark arrays — no DOM, no MediaPipe, no Three.js — so this module is
 * trivially unit-testable with synthetic landmark sets.
 *
 * To add a gesture:
 *   1. add its name to GestureName,
 *   2. add a check in classifyHand() (priority is top-to-bottom),
 *   3. map it to a particle effect in src/effects/index.ts.
 */

export type GestureName = 'none' | 'pinch' | 'open-palm' | 'point'

export interface GestureResult {
  name: GestureName
  /** Index into the hands array of the hand that triggered, or -1 for 'none'. */
  handIndex: number
  /**
   * Where the effect should anchor, in normalized *camera* coordinates
   * (0..1, unmirrored like the raw landmarks). Scene maps it to world space.
   */
  anchor: { x: number; y: number }
  /** Thumb-tip to index-tip distance relative to palm length (pinch proximity). */
  pinchDistance: number
}

const NO_GESTURE: GestureResult = {
  name: 'none',
  handIndex: -1,
  anchor: { x: 0.5, y: 0.5 },
  pinchDistance: Number.POSITIVE_INFINITY,
}

// MediaPipe hand landmark indices.
const WRIST = 0
const THUMB_TIP = 4
const INDEX_MCP = 5
const MIDDLE_MCP = 9
const PINKY_MCP = 17

/** Finger joints: [mcp, pip, tip] for index..pinky. */
const FINGERS = [
  { tip: 8, pip: 6, mcp: INDEX_MCP },
  { tip: 12, pip: 10, mcp: MIDDLE_MCP },
  { tip: 16, pip: 14, mcp: 13 },
  { tip: 20, pip: 18, mcp: PINKY_MCP },
] as const

function dist(a: LandmarkPoint, b: LandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function midpoint(a: LandmarkPoint, b: LandmarkPoint): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** Scale reference so thresholds don't depend on how close the hand is. */
function palmLength(hand: readonly LandmarkPoint[]): number {
  return Math.max(dist(hand[WRIST], hand[MIDDLE_MCP]), 1e-6)
}

/**
 * A finger counts as extended when its tip is clearly farther from the
 * wrist than its middle joint. Ratio-based (not y-based), so it works
 * however the hand is oriented in frame.
 */
function isExtended(hand: readonly LandmarkPoint[], finger: (typeof FINGERS)[number]): boolean {
  return dist(hand[WRIST], hand[finger.tip]) > dist(hand[WRIST], hand[finger.pip]) * 1.12
}

function palmCenter(hand: readonly LandmarkPoint[]): { x: number; y: number } {
  const points = [hand[WRIST], hand[INDEX_MCP], hand[MIDDLE_MCP], hand[PINKY_MCP]]
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  }
}

interface HandGesture {
  name: Exclude<GestureName, 'none'>
  anchor: { x: number; y: number }
}

function classifyHand(hand: readonly LandmarkPoint[]): HandGesture | null {
  if (hand.length < 21) return null
  const palm = palmLength(hand)

  // 1. Pinch: thumb tip touching/near index tip.
  if (dist(hand[THUMB_TIP], hand[8]) < palm * 0.4) {
    return { name: 'pinch', anchor: midpoint(hand[THUMB_TIP], hand[8]) }
  }

  // 2. Point: index extended, the rest folded.
  const extended = FINGERS.map((f) => isExtended(hand, f))
  if (extended[0] && !extended[1] && !extended[2] && !extended[3]) {
    return { name: 'point', anchor: { x: hand[8].x, y: hand[8].y } }
  }

  // 3. Open palm: all four fingers extended.
  if (extended.every(Boolean)) {
    return { name: 'open-palm', anchor: palmCenter(hand) }
  }

  return null
}

/** Priority when several hands/gestures are visible at once. */
const PRIORITY: Record<Exclude<GestureName, 'none'>, number> = {
  pinch: 0,
  point: 1,
  'open-palm': 2,
}

/** Classifies every detected hand and returns the winning gesture. */
export function classifyGesture(hands: readonly (readonly LandmarkPoint[])[]): GestureResult {
  let best: GestureResult = NO_GESTURE
  let bestPriority = Number.POSITIVE_INFINITY

  hands.forEach((hand, handIndex) => {
    const gesture = classifyHand(hand)
    if (!gesture) return
    const priority = PRIORITY[gesture.name]
    if (priority < bestPriority) {
      bestPriority = priority
      best = {
        name: gesture.name,
        handIndex,
        anchor: gesture.anchor,
        pinchDistance: dist(hand[THUMB_TIP], hand[8]) / palmLength(hand),
      }
    }
  })

  return best
}
