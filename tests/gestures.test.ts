import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  GESTURE_CONFIG,
  GestureDetector,
  SPECIAL_GESTURE_CONFIG,
  applyExtensionHysteresis,
  emaLandmarks,
  extractFeature,
  hysteresisFlag,
  indexMiddleCrossed,
} from '../src/gestures.ts'
import { TECHNIQUES } from '../src/techniques/registry.ts'
import { BASE_PARTICLE_SIZE, IDLE_STAR_SIZE, MAX_POINT_SIZE_PX, clampGlowStrength, dampGlowStrength, glowMaterialState } from '../src/effects/glow.ts'
import {
  TRANSITION_SECONDS,
  TRANSITION_STAGGER,
  clamp01,
  dampFactor,
  easeInOutCubic,
  morphWeight,
} from '../src/effects/transition.ts'
import {
  CONVERGE_MAX_RADIUS_FRACTION,
  convergeTarget,
} from '../src/effects/convergeMath.ts'
import {
  SHOOTING_ACTIVE_SECONDS,
  SHOOTING_PERIOD_SECONDS,
  IDLE_LAYERS,
  depthBrightness,
  flowVelocity,
  idleLayerForIndex,
  idleStarTarget,
  isCentreClustered,
  shootingStarPose,
  wrapToRange,
} from '../src/effects/idleLayers.ts'

/**
 * Synthetic-landmark tests for the gesture classifier. Hands are built
 * from the MediaPipe 21-point layout (see src/gestures.ts) with generous
 * margins around every threshold, so a failure means the classifier
 * logic moved — not that a coordinate drifted.
 */

interface Pt {
  x: number
  y: number
  z: number
}

const MCP_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-0.055, -0.2], // index
  [0, -0.22], // middle
  [0.055, -0.2], // ring
  [0.105, -0.17], // pinky
]
// Towards-palm offset x for curled (folded) fingertips.
const CURL_X = [0.03, 0, -0.03, -0.04]
const FINGER_BASES = [5, 9, 13, 17]

interface HandOptions {
  wrist?: readonly [number, number]
  extended?: readonly [boolean, boolean, boolean, boolean]
  sideways?: readonly [boolean, boolean, boolean, boolean]
  thumbTip?: readonly [number, number]
  thumbExtended?: boolean
  /** Bend index+middle so their tips swap sides (crossed fingers). */
  crossTips?: boolean
}

function makeHand(opts: HandOptions = {}): Pt[] {
  const [wx, wy] = opts.wrist ?? [0.4, 0.75]
  const extended = opts.extended ?? [true, true, true, true]
  const sideways = opts.sideways ?? [false, false, false, false]
  const pts: Pt[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }))
  const at = (i: number, x: number, y: number): void => {
    pts[i] = { x, y, z: 0 }
  }
  at(0, wx, wy)
  // Thumb: joint 2 is what the extension ratio measures against.
  at(1, wx + 0.045, wy - 0.045)
  at(2, wx + 0.07, wy - 0.085)
  at(3, wx + 0.05, wy - 0.105)
  if (opts.thumbTip) at(4, opts.thumbTip[0], opts.thumbTip[1])
  else if (opts.thumbExtended) at(4, wx + 0.19, wy - 0.13)
  else at(4, wx + 0.015, wy - 0.095)

  for (let f = 0; f < 4; f++) {
    const [ox, oy] = MCP_OFFSETS[f]
    const mx = wx + ox
    const my = wy + oy
    const base = FINGER_BASES[f]
    at(base, mx, my)
    if (sideways[f]) {
      at(base + 1, mx + 0.085, my)
      at(base + 2, mx + 0.15, my)
      at(base + 3, mx + 0.21, my)
    } else if (extended[f]) {
      at(base + 1, mx, my - 0.085)
      at(base + 2, mx, my - 0.155)
      at(base + 3, mx, my - 0.215)
    } else {
      at(base + 1, mx, my - 0.05)
      at(base + 2, mx + CURL_X[f] * 0.6, my - 0.005)
      at(base + 3, mx + CURL_X[f], my + 0.055)
    }
  }
  if (opts.crossTips) {
    // Re-aim index (base 5) and middle (base 9) at swapped tips, lerping
    // the joints so the fingers read straight-but-crossed, still extended.
    const targets: Array<readonly [number, number, readonly [number, number]]> = [
      [0, 5, [wx + MCP_OFFSETS[1][0] + 0.035, wy + MCP_OFFSETS[1][1] - 0.205]],
      [1, 9, [wx + MCP_OFFSETS[0][0] - 0.02, wy + MCP_OFFSETS[0][1] - 0.215]],
    ]
    for (const [f, base, [tx, ty]] of targets) {
      if (!extended[f]) continue // a curled finger stays curled
      const [mx, my] = [pts[base].x, pts[base].y]
      at(base + 1, mx + (tx - mx) / 3, my + (ty - my) / 3)
      at(base + 2, mx + (2 * (tx - mx)) / 3, my + (2 * (ty - my)) / 3)
      at(base + 3, tx, ty)
    }
  }
  return pts
}

type Handedness = 'Left' | 'Right' | 'Unknown'

function tracked(hands: Pt[][], handedness: Handedness[]) {
  return { hands, handedness }
}

const indexUp = (wrist: readonly [number, number] = [0.4, 0.75]) =>
  makeHand({ wrist, extended: [true, false, false, false] })
/** The Void sign: index+middle extended and crossed, ring+pinky curled. */
const crossedVoid = (wrist: readonly [number, number] = [0.4, 0.75]) =>
  makeHand({ wrist, extended: [true, true, false, false], crossTips: true })
/** Same finger extension as the Void sign, but tips parallel (uncrossed). */
const parallelTwo = (wrist: readonly [number, number] = [0.4, 0.75]) =>
  makeHand({ wrist, extended: [true, true, false, false] })
const openUp = (wrist: readonly [number, number]) => makeHand({ wrist })
const fist = (wrist: readonly [number, number]) =>
  makeHand({ wrist, extended: [false, false, false, false] })
/** Pinch: thumb tip on the (bent) index tip, middle finger away from the thumb. */
const pinchHand = (wrist: readonly [number, number] = [0.4, 0.75]) => {
  const probe = makeHand({ wrist, extended: [false, true, false, false] })
  return makeHand({
    wrist,
    extended: [false, true, false, false],
    thumbTip: [probe[8].x, probe[8].y],
  })
}
/**
 * Hollow Purple synthetic hands (default wrist): middle extended with
 * index+ring+pinky curled; thumbTip displaced dx from the middle tip.
 * dx=0 is the touching arm pose, dx~0.28 the flicked-away pose.
 */
function purpleHandAt(
  dx: number,
  extended: readonly [boolean, boolean, boolean, boolean] = [false, true, false, false],
  wrist: readonly [number, number] = [0.4, 0.75],
): Pt[] {
  const probe = makeHand({ wrist, extended: [false, true, false, false] })
  const tip = probe[12]
  return makeHand({ wrist, extended, thumbTip: [tip.x + dx, tip.y] })
}
function purpleTouching(handedness: Handedness = 'Right') {
  return tracked([purpleHandAt(0)], [handedness])
}
function purpleFlicked(handedness: Handedness = 'Right') {
  return tracked([purpleHandAt(0.28)], [handedness])
}
/** Thumb midway between extended index+middle tips: close to BOTH. */
const pinchBothTips = (wrist: readonly [number, number] = [0.4, 0.75]) => {
  const probe = makeHand({ wrist, extended: [true, true, false, false] })
  return makeHand({
    wrist,
    extended: [true, true, false, false],
    thumbTip: [(probe[8].x + probe[12].x) / 2, (probe[8].y + probe[12].y) / 2],
  })
}

function config(id: string) {
  const c = GESTURE_CONFIG.find((g) => g.id === id)
  assert.ok(c, `missing gesture config for ${id}`)
  return c
}

describe('extractFeature', () => {
  it('reads an open hand as four extended, fingers-up fingers', () => {
    const f = extractFeature(openUp([0.4, 0.75]), 'Right', 0)
    assert.ok(f)
    assert.deepEqual([...f.extended], [true, true, true, true])
    assert.equal(f.extendedCount, 4)
    assert.equal(f.fingersUp, true)
  })

  it('reads a fist as zero extended fingers', () => {
    const f = extractFeature(fist([0.4, 0.75]), 'Left', 0)
    assert.ok(f)
    assert.equal(f.extendedCount, 0)
  })

  it('reads a single raised index finger pointing up', () => {
    const f = extractFeature(indexUp(), 'Right', 0)
    assert.ok(f)
    assert.deepEqual([...f.extended], [true, false, false, false])
    assert.equal(f.indexUp, true)
  })

  it('reads two sideways fingers as the sword posture', () => {
    const hand = makeHand({ extended: [true, true, false, false], sideways: [true, true, false, false] })
    const f = extractFeature(hand, 'Right', 0)
    assert.ok(f)
    assert.equal(f.twoFingersHorizontal, true)
  })

  it('rejects short landmark arrays', () => {
    assert.equal(extractFeature(makeHand().slice(0, 10), 'Right', 0), null)
  })
})

describe('matchers', () => {
  it('Blue needs a right index-up, Red a left one', () => {
    const right = { hands: [extractFeature(indexUp(), 'Right', 0)!] }
    const left = { hands: [extractFeature(indexUp(), 'Left', 0)!] }
    assert.equal(config('blue').matcher(right), true)
    assert.equal(config('blue').matcher(left), false)
    assert.equal(config('red').matcher(left), true)
    assert.equal(config('red').matcher(right), false)
  })

  it('Blue+Red clasp: fist on open hand close together (either handedness)', () => {
    const matcher = config('blue-red').matcher
    const converge = config('converge').matcher
    // Classic clasp: right fist on open left hand, wrists close.
    const clasp = {
      hands: [extractFeature(fist([0.42, 0.6]), 'Right', 0)!, extractFeature(openUp([0.5, 0.65]), 'Left', 1)!],
    }
    assert.equal(matcher(clasp), true)
    // A clasp is blue-red ONLY: converge explicitly excludes it.
    assert.equal(converge(clasp), false)
    // Swapped handedness labels (mirroring/occlusion mislabels): still a clasp.
    const swapped = {
      hands: [extractFeature(fist([0.42, 0.6]), 'Left', 0)!, extractFeature(openUp([0.5, 0.65]), 'Right', 1)!],
    }
    assert.equal(matcher(swapped), true)
    assert.equal(converge(swapped), false)
    // Open hand reading only 2 extended fingers (occlusion) still clasps.
    const occludedOpen = {
      hands: [
        extractFeature(fist([0.42, 0.6]), 'Right', 0)!,
        extractFeature(makeHand({ wrist: [0.5, 0.65], extended: [true, true, false, false] }), 'Left', 1)!,
      ],
    }
    assert.equal(matcher(occludedOpen), true)
    // A clean index-only-up hand close to an open hand is Blue/Red, NOT
    // the clasp: the 1-extended allowance excludes indexOnlyUp poses.
    const rightIndexUpOnOpen = {
      hands: [extractFeature(indexUp([0.42, 0.6]), 'Right', 0)!, extractFeature(openUp([0.5, 0.65]), 'Left', 1)!],
    }
    assert.equal(matcher(rightIndexUpOnOpen), false)
    assert.equal(config('blue').matcher(rightIndexUpOnOpen), true)
    assert.equal(config('red').matcher(rightIndexUpOnOpen), false)
    // Mirror: left index-up close to a right open hand reads Red, not Blue+Red.
    const leftIndexUpOnOpen = {
      hands: [extractFeature(indexUp([0.42, 0.6]), 'Left', 0)!, extractFeature(openUp([0.5, 0.65]), 'Right', 1)!],
    }
    assert.equal(matcher(leftIndexUpOnOpen), false)
    assert.equal(config('red').matcher(leftIndexUpOnOpen), true)
    assert.equal(config('blue').matcher(leftIndexUpOnOpen), false)
    // A fist with ONE stray non-index finger extended still counts as a
    // clasp against a clearly open hand (>=3 extended).
    const strayFingerOnOpen = {
      hands: [
        extractFeature(makeHand({ wrist: [0.42, 0.6], extended: [false, true, false, false] }), 'Right', 0)!,
        extractFeature(openUp([0.5, 0.65]), 'Left', 1)!,
      ],
    }
    assert.equal(matcher(strayFingerOnOpen), true)
    const oneUpOnTwoUp = {
      hands: [
        extractFeature(indexUp([0.42, 0.6]), 'Right', 0)!,
        extractFeature(makeHand({ wrist: [0.5, 0.65], extended: [true, true, false, false] }), 'Left', 1)!,
      ],
    }
    assert.equal(matcher(oneUpOnTwoUp), false)
  })

  it('Blue+Red clasp: proximity by wrist gap OR centre gap', () => {
    const matcher = config('blue-red').matcher
    // Larger wrist gap but close centres (matcher-level features: the
    // wrist landmarks sit far apart, e.g. forearm angle, while the
    // hand centres are stacked as in a real clasp).
    const fistF = extractFeature(fist([0.3, 0.7]), 'Right', 0)!
    const openF = extractFeature(openUp([0.55, 0.7]), 'Left', 1)!
    const wideWristsCloseCentres = {
      hands: [
        { ...fistF, wrist: { x: 0.1, y: 0.85 }, center: { x: 0.45, y: 0.55 } },
        { ...openF, wrist: { x: 0.75, y: 0.85 }, center: { x: 0.5, y: 0.58 } },
      ],
    }
    assert.equal(matcher(wideWristsCloseCentres), true)
    // Close wrists but far-apart centres also qualifies (either bound).
    const closeWristsFarCentres = {
      hands: [
        { ...fistF, wrist: { x: 0.4, y: 0.7 }, center: { x: 0.2, y: 0.55 } },
        { ...openF, wrist: { x: 0.55, y: 0.7 }, center: { x: 0.7, y: 0.55 } },
      ],
    }
    assert.equal(matcher(closeWristsFarCentres), true)
    // Fist beside a distant open hand: neither bound met — not a clasp.
    const apart = {
      hands: [extractFeature(fist([0.2, 0.6]), 'Right', 0)!, extractFeature(openUp([0.7, 0.65]), 'Left', 1)!],
    }
    assert.equal(matcher(apart), false)
    // ...but the lone fist still converges.
    assert.equal(config('converge').matcher(apart), true)
  })

  it('single fist / pinch converge; clasp, open hands, and two fists are not blue-red', () => {
    const blueRed = config('blue-red').matcher
    const converge = config('converge').matcher
    // A single closed fist, either hand: converge, never blue-red.
    for (const handedness of ['Right', 'Left', 'Unknown'] as const) {
      const ctx = { hands: [extractFeature(fist([0.5, 0.6]), handedness, 0)!] }
      assert.equal(blueRed(ctx), false, handedness)
      assert.equal(converge(ctx), true, handedness)
    }
    // Pinch (thumb on bent index tip, middle far from thumb): converge.
    const pinchF = extractFeature(pinchHand(), 'Right', 0)!
    assert.ok(pinchF.thumbIndexRatio <= 0.38, `ti ${pinchF.thumbIndexRatio}`)
    assert.ok(pinchF.thumbMiddleRatio >= 0.55, `tm ${pinchF.thumbMiddleRatio}`)
    assert.equal(converge({ hands: [pinchF] }), true)
    assert.equal(blueRed({ hands: [pinchF] }), false)
    // Thumb close to BOTH index and middle tips: not a pinch (Purple arm guard).
    const bothF = extractFeature(pinchBothTips(), 'Right', 0)!
    assert.ok(bothF.thumbIndexRatio <= 0.38, `ti ${bothF.thumbIndexRatio}`)
    assert.ok(bothF.thumbMiddleRatio < 0.55, `tm ${bothF.thumbMiddleRatio}`)
    assert.equal(converge({ hands: [bothF] }), false)
    // Two open hands and two fists never read as the clasp.
    const twoOpen = {
      hands: [extractFeature(openUp([0.42, 0.6]), 'Right', 0)!, extractFeature(openUp([0.5, 0.65]), 'Left', 1)!],
    }
    assert.equal(blueRed(twoOpen), false)
    assert.equal(converge(twoOpen), false)
    const twoFists = {
      hands: [extractFeature(fist([0.42, 0.6]), 'Right', 0)!, extractFeature(fist([0.5, 0.65]), 'Left', 1)!],
    }
    assert.equal(blueRed(twoFists), false)
    // Open hands / a raised index alone never converge.
    assert.equal(converge({ hands: [extractFeature(openUp([0.4, 0.75]), 'Right', 0)!] }), false)
    assert.equal(converge({ hands: [extractFeature(indexUp(), 'Right', 0)!] }), false)
    assert.equal(blueRed({ hands: [extractFeature(indexUp(), 'Right', 0)!] }), false)
    // And a fist does not trip the finger-up techniques.
    const fistCtx = { hands: [extractFeature(fist([0.5, 0.6]), 'Right', 0)!] }
    for (const id of ['blue', 'red', 'gojo-domain', 'sukuna-domain']) {
      assert.equal(config(id).matcher(fistCtx), false, id)
    }
  })

  it('Sukuna domain: grouped fingertips; Gojo domain: interleaved', () => {
    const grouped = {
      hands: [
        extractFeature(openUp([0.3, 0.72]), 'Unknown', 0)!,
        extractFeature(openUp([0.5, 0.72]), 'Unknown', 1)!,
      ],
    }
    assert.equal(config('sukuna-domain').matcher(grouped), true)
    assert.equal(config('gojo-domain').matcher(grouped), false)

    const interleaved = {
      hands: [
        extractFeature(openUp([0.38, 0.72]), 'Unknown', 0)!,
        extractFeature(openUp([0.47, 0.72]), 'Unknown', 1)!,
      ],
    }
    assert.equal(config('gojo-domain').matcher(interleaved), true)
    assert.equal(config('sukuna-domain').matcher(interleaved), false)
  })

  it('Gojo Void: one crossed-hand sign fires (either hand, mirrored too)', () => {
    for (const handedness of ['Right', 'Left', 'Unknown'] as const) {
      const f = extractFeature(crossedVoid(), handedness, 0)!
      assert.equal(f.indexMiddleCrossed, true, handedness)
      assert.deepEqual([...f.extended], [true, true, false, false], handedness)
      assert.equal(config('gojo-domain').matcher({ hands: [f] }), true, handedness)
    }
    // Mirrored landmarks (camera flip): the hand-local axis flips with the
    // hand, so crossing still reads — no handedness label needed.
    const mirrored = crossedVoid().map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }))
    assert.equal(indexMiddleCrossed(mirrored), true)
    assert.equal(
      config('gojo-domain').matcher({ hands: [extractFeature(mirrored, 'Left', 0)!] }),
      true,
    )
  })

  it('Gojo Void: uncrossed parallel fingers and open hands do not fire', () => {
    const parallel = extractFeature(parallelTwo(), 'Right', 0)!
    assert.equal(parallel.indexMiddleCrossed, false)
    assert.equal(config('gojo-domain').matcher({ hands: [parallel] }), false)
    // Sideways "sword" pair (Getsuga pose) is not crossed either.
    const sword = extractFeature(
      makeHand({ extended: [true, true, false, false], sideways: [true, true, false, false] }),
      'Right',
      0,
    )!
    assert.equal(sword.indexMiddleCrossed, false)
    assert.equal(config('gojo-domain').matcher({ hands: [sword] }), false)
  })

  it('Gojo Void: at most one of ring/pinky up (occlusion); both up still rejects', () => {
    const ringUp = extractFeature(
      makeHand({ extended: [true, true, true, false], crossTips: true }),
      'Right',
      0,
    )!
    assert.equal(ringUp.indexMiddleCrossed, true)
    assert.equal(config('gojo-domain').matcher({ hands: [ringUp] }), true) // one up tolerated
    const pinkyUp = extractFeature(
      makeHand({ extended: [true, true, false, true], crossTips: true }),
      'Left',
      0,
    )!
    assert.equal(pinkyUp.indexMiddleCrossed, true)
    assert.equal(config('gojo-domain').matcher({ hands: [pinkyUp] }), true)
    const bothUp = extractFeature(
      makeHand({ extended: [true, true, true, true], crossTips: true }),
      'Right',
      0,
    )!
    assert.equal(bothUp.indexMiddleCrossed, true) // geometry crossed...
    assert.equal(config('gojo-domain').matcher({ hands: [bothUp] }), false) // ...open hand rejected
    const middleDown = extractFeature(
      makeHand({ extended: [true, false, false, false], crossTips: true }),
      'Right',
      0,
    )!
    assert.equal(config('gojo-domain').matcher({ hands: [middleDown] }), false)
  })

  it('Gojo Void: a barely-crossed pair passes the relaxed margin, parallel still fails', () => {
    // Index tip nudged just past the middle tip along the knuckle axis:
    // tipGap ~0.017 palm units — past the halved margin, inside the old one.
    const barely = parallelTwo()
    barely[8] = { x: barely[8].x + 0.072, y: barely[8].y, z: 0 }
    const f = extractFeature(barely, 'Right', 0)!
    assert.equal(f.indexMiddleCrossed, true)
    assert.equal(config('gojo-domain').matcher({ hands: [f] }), true)
    // Uncrossed parallel pair: tipGap stays negative, no fire.
    const parallel = extractFeature(parallelTwo(), 'Right', 0)!
    assert.equal(parallel.indexMiddleCrossed, false)
    assert.equal(config('gojo-domain').matcher({ hands: [parallel] }), false)
  })

  it('Naruto/Bankai placeholders stay disabled and never match', () => {
    const ctx = { hands: [extractFeature(openUp([0.4, 0.75]), 'Right', 0)!] }
    for (const id of ['bankai', 'rasengan', 'rasen-shuriken']) {
      assert.equal(config(id).enabled, false, id)
      assert.equal(config(id).matcher(ctx), false, id)
    }
  })

  it('hold times: domains 400ms, blue-red 300ms, blue/red/converge 250ms; blue-red outranks converge', () => {
    assert.equal(config('sukuna-domain').holdMs, 400)
    assert.equal(config('gojo-domain').holdMs, 400)
    assert.equal(config('blue-red').holdMs, 300)
    assert.equal(config('blue').holdMs, 250)
    assert.equal(config('red').holdMs, 250)
    assert.equal(config('converge').holdMs, 250)
    const ids = GESTURE_CONFIG.filter((c) => c.enabled).map((c) => c.id)
    assert.ok(ids.indexOf('blue-red') < ids.indexOf('converge'), `priority order ${ids.join(',')}`)
  })
})

describe('technique titles (full HUD names)', () => {
  it('main HUD titles are the full technique names', () => {
    assert.equal(TECHNIQUES.idle.label, 'Cursed Energy')
    assert.equal(TECHNIQUES.blue.label, 'Cursed Technique Lapse: Blue')
    assert.equal(TECHNIQUES.red.label, 'Reverse Cursed Technique: Red')
    assert.equal(TECHNIQUES.purple.label, 'Secret Technique: Hollow Purple')
    assert.equal(TECHNIQUES['gojo-domain'].label, 'Domain Expansion: Infinite Void')
    assert.equal(TECHNIQUES['sukuna-domain'].label, 'Domain Expansion: Malevolent Shrine')
    assert.equal(TECHNIQUES['blue-red'].label, 'Lapse: Blue + Reversal: Red')
    assert.equal(TECHNIQUES.converge.label, 'Cursed Energy: Convergence')
    assert.equal(TECHNIQUES.converge.character, '—')
    assert.match(TECHNIQUES.getsuga.label, /^Getsuga Tensh/)
  })
})

describe('per-technique glow', () => {
  it('relative strengths: Purple hottest, Blue/Red/domains ~2-2.5, idle 1', () => {
    assert.equal(TECHNIQUES.idle.glowStrength, 1)
    assert.equal(TECHNIQUES.blue.glowStrength, 2.5)
    assert.equal(TECHNIQUES.red.glowStrength, 2.5)
    assert.equal(TECHNIQUES.purple.glowStrength, 4)
    for (const id of ['gojo-domain', 'sukuna-domain'] as const) {
      assert.ok(TECHNIQUES[id].glowStrength >= 2 && TECHNIQUES[id].glowStrength <= 2.5, id)
    }
    const all = Object.values(TECHNIQUES).map((t) => t.glowStrength)
    assert.equal(Math.max(...all), TECHNIQUES.purple.glowStrength)
  })

  it('material state at strength 1 matches the original pool look; hotter is bigger/brighter', () => {
    const idle = glowMaterialState(1)
    assert.equal(idle.size, BASE_PARTICLE_SIZE)
    assert.equal(idle.opacity, 0.95)
    assert.equal(idle.colorScale, 1)
    const mid = glowMaterialState(2.5)
    const hot = glowMaterialState(4)
    assert.ok(mid.size > idle.size && hot.size > mid.size)
    assert.ok(mid.colorScale > idle.colorScale && hot.colorScale > mid.colorScale)
    assert.ok(hot.size < BASE_PARTICLE_SIZE * 4) // sqrt growth, not linear blow-up
    // Gains saturate so dense additive stacking cannot blow out white.
    assert.ok(hot.opacity <= 1.05 && hot.colorScale < 1.6, `hot ${hot.opacity}/${hot.colorScale}`)
    assert.ok(glowMaterialState(99).opacity <= 1.05)
    assert.equal(clampGlowStrength(Number.NaN), 1)
    assert.equal(clampGlowStrength(99), 5)
  })

  it('damping eases toward the target without overshoot or popping', () => {
    assert.equal(dampGlowStrength(1, 4, 0), 1) // no dt, no jump
    let v = 1
    for (let i = 0; i < 600; i++) {
      v = dampGlowStrength(v, 4, 1 / 60)
      assert.ok(v >= 1 && v <= 4, `overshoot at step ${i}: ${v}`)
    }
    assert.ok(Math.abs(v - 4) < 1e-3, `should converge, got ${v}`)
    // One frame at 60fps moves only a fraction of the gap (no pop).
    const oneFrame = dampGlowStrength(1, 4, 1 / 60)
    assert.ok(oneFrame > 1 && oneFrame < 1.3, `one frame moved to ${oneFrame}`)
  })
})

describe('star point style (sharp for idle/blue/red/purple/blue-red/converge)', () => {
  it('idle values are unchanged exactly; sharp techniques are tiny + hard-edged', () => {
    assert.equal(TECHNIQUES.idle.pointSize, 0.075)
    assert.equal(TECHNIQUES.idle.pointSize, IDLE_STAR_SIZE)
    assert.equal(TECHNIQUES.idle.hardEdge, 1)
    assert.equal(TECHNIQUES.idle.glowStrength, 1)
    for (const id of ['blue', 'red', 'purple', 'blue-red', 'converge'] as const) {
      const def = TECHNIQUES[id]
      assert.ok(def.hardEdge >= 0.9, `${id} hardEdge ${def.hardEdge}`)
      assert.ok(def.pointSize <= 0.14, `${id} pointSize ${def.pointSize}`)
      assert.ok(def.pointSize > 0, id)
    }
    // Converge is the tiniest sharp point; glow stays modest.
    assert.ok(TECHNIQUES.converge.pointSize <= 0.09, `converge ${TECHNIQUES.converge.pointSize}`)
    assert.ok(TECHNIQUES.converge.glowStrength >= 1.5 && TECHNIQUES.converge.glowStrength <= 2)
    // Colours/glow of the sharpened techniques are unchanged.
    assert.equal(TECHNIQUES.blue.glowStrength, 2.5)
    assert.equal(TECHNIQUES.red.glowStrength, 2.5)
    assert.equal(TECHNIQUES['blue-red'].glowStrength, 2.5)
    assert.equal(TECHNIQUES.purple.glowStrength, 4)
  })

  it('domains/getsuga/naruto point style unchanged (large soft sprites)', () => {
    assert.equal(TECHNIQUES['gojo-domain'].pointSize, 0.253)
    assert.equal(TECHNIQUES['gojo-domain'].hardEdge, 0)
    assert.equal(TECHNIQUES['sukuna-domain'].pointSize, 0.226)
    assert.equal(TECHNIQUES['sukuna-domain'].hardEdge, 0)
    assert.equal(TECHNIQUES.getsuga.pointSize, 0.226)
    assert.equal(TECHNIQUES.getsuga.hardEdge, 0)
    for (const id of ['bankai', 'rasengan', 'rasen-shuriken'] as const) {
      assert.equal(TECHNIQUES[id].pointSize, 0.196, id)
      assert.equal(TECHNIQUES[id].hardEdge, 0, id)
    }
    for (const def of Object.values(TECHNIQUES)) {
      assert.ok(def.pointSize > 0 && def.hardEdge >= 0 && def.hardEdge <= 1, def.id)
    }
    assert.ok(MAX_POINT_SIZE_PX >= 32 && MAX_POINT_SIZE_PX <= 96, `point cap ${MAX_POINT_SIZE_PX}px`)
    assert.ok(BASE_PARTICLE_SIZE > 0)
  })

  it('idle targets are dispersed across the canvas, not centre-concentrated', () => {
    const halfWidth = 14
    const halfHeight = 8
    const out = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }
    let total = 0
    let nearCentre = 0
    let radiusSum = 0
    const brightnesses: number[] = []
    // Uniform grid over the normalized idle bounds (z=0 plane).
    for (let gx = 0; gx <= 40; gx++) {
      for (let gy = 0; gy <= 40; gy++) {
        const nx = -1.35 + (gx / 40) * 2.7
        const ny = -1.25 + (gy / 40) * 2.5
        const seed = ((gx * 31 + gy * 17) % 997) / 997
        idleStarTarget(nx, ny, 0, seed, seed * 40, seed, 2.5, halfWidth, halfHeight, 14, out)
        const radius = Math.hypot(out.x, out.y)
        radiusSum += radius
        total++
        if (radius < 0.12 * halfHeight) nearCentre++
        brightnesses.push(out.r + out.g + out.b)
      }
    }
    // A uniform field puts well under 1% of stars in a 0.12*halfHeight
    // centre disc; centre accumulation (the removed core-wanderer bug)
    // would put a visible knot there. Mean radius must span the frame.
    assert.ok(nearCentre / total < 0.02, `${nearCentre}/${total} idle targets near centre`)
    assert.ok(radiusSum / total > 0.5 * halfHeight, `mean idle radius ${radiusSum / total}`)
    // Varied brightness + twinkle: tiers span a wide range at one
    // instant, and the same star changes brightness over time.
    assert.ok(Math.max(...brightnesses) > Math.min(...brightnesses) * 3, 'idle brightness tiers too flat')
    idleStarTarget(0.5, 0.3, 0, 0.42, 7, 0.5, 0, halfWidth, halfHeight, 14, out)
    const early = out.b
    idleStarTarget(0.5, 0.3, 0, 0.42, 7, 0.5, 6, halfWidth, halfHeight, 14, out)
    assert.ok(Math.abs(out.b - early) > 0.02, `no twinkle: ${early} -> ${out.b}`)
    // Reused out-object contract.
    assert.equal(idleStarTarget(0, 0, 0, 0.5, 0, 0, 0, halfWidth, halfHeight, 14, out), out)
  })
})

describe('converge targets (single tiny white point, no streams)', () => {
  const out = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }

  it('every target within the max radius, mean radius tiny, colours near-white balanced', () => {
    assert.ok(CONVERGE_MAX_RADIUS_FRACTION >= 0.04 && CONVERGE_MAX_RADIUS_FRACTION <= 0.05)
    const halfHeight = 8
    const maxR = CONVERGE_MAX_RADIUS_FRACTION * halfHeight
    let maxRadius = 0
    let radiusSum = 0
    let n = 0
    for (let k = 0; k < 200; k++) {
      const hash = k / 199
      const theta = hash * Math.PI * 2 * 7
      const uy = (k % 17) / 8 - 1
      const ring = Math.sqrt(Math.max(0, 1 - uy * uy))
      for (const t of [0, 3.7]) {
        convergeTarget(ring * Math.cos(theta), uy, ring * Math.sin(theta), hash, (k % 13) / 13, t, halfHeight, out)
        const radius = Math.hypot(out.x, out.y, out.z)
        maxRadius = Math.max(maxRadius, radius)
        radiusSum += radius
        n++
        assert.ok(Number.isFinite(out.x + out.y + out.z + out.r + out.g + out.b))
        // No blue/red side colouring: every particle near-white, balanced.
        assert.ok(
          Math.min(out.r, out.g, out.b) > Math.max(out.r, out.g, out.b) * 0.8,
          `unbalanced colour ${out.r},${out.g},${out.b}`,
        )
      }
    }
    assert.ok(maxRadius <= maxR, `max radius ${maxRadius} vs bound ${maxR}`)
    assert.ok(radiusSum / n < maxR * 0.55, `mean radius ${radiusSum / n} should be tiny vs ${maxR}`)
    // Brightness rises toward the middle (innerness), same direction/seed/time.
    convergeTarget(-1, 0, 0, 1, 0, 0, halfHeight, out)
    const edge = { ...out }
    convergeTarget(-1, 0, 0, 0, 0, 0, halfHeight, out)
    assert.ok(out.b > edge.b, `centre ${out.b} should beat edge ${edge.b}`)
    // Oversized directions are normalized: the bound still holds.
    convergeTarget(37, -91, 12, 1, 0.5, 1.3, halfHeight, out)
    assert.ok(Math.hypot(out.x, out.y, out.z) <= maxR, 'bound must hold for non-unit directions')
    // NaN/degenerate inputs stay finite; reused out-object identity.
    convergeTarget(Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN, out)
    assert.ok(Number.isFinite(out.x + out.y + out.z + out.r + out.g + out.b))
    assert.equal(convergeTarget(1, 0, 0, 0.5, 0.5, 0, halfHeight, out), out)
  })

  it('settled converge positions read as centre-clustered (idle reseeds + disperses), dispersed field does not', () => {
    const halfWidth = 14
    const halfHeight = 8
    const cameraZ = 14
    const count = 200
    const normalized = new Float32Array(count * 3)
    const target = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }
    for (let k = 0; k < count; k++) {
      const theta = k * 1.7
      const uy = ((k % 17) / 8) - 1
      const ring = Math.sqrt(Math.max(0, 1 - uy * uy))
      const dx = ring * Math.cos(theta)
      const dz = ring * Math.sin(theta)
      const seed = (k % 23) / 23
      convergeTarget(dx, uy, dz, seed, seed, 2.3, halfHeight, target)
      const ds = Math.max((cameraZ - target.z) / cameraZ, 0.35)
      normalized[k * 3] = target.x / (halfWidth * ds)
      normalized[k * 3 + 1] = target.y / (halfHeight * ds)
      normalized[k * 3 + 2] = target.z
    }
    assert.equal(isCentreClustered(normalized, count), true)
    const dispersed = new Float32Array(count * 3)
    for (let k = 0; k < count; k++) {
      dispersed[k * 3] = -1.3 + (k % 20) * (2.6 / 19)
      dispersed[k * 3 + 1] = -1.25 + Math.floor(k / 20) * (2.5 / 9)
    }
    assert.equal(isCentreClustered(dispersed, count), false)
    assert.equal(isCentreClustered(dispersed, 0), false)
  })
})

describe('technique-switch morph transition', () => {
  it('transition window is 600-900ms with a bounded per-particle stagger', () => {
    assert.ok(TRANSITION_SECONDS >= 0.6 && TRANSITION_SECONDS <= 0.9, TRANSITION_SECONDS)
    assert.ok(TRANSITION_STAGGER > 0 && TRANSITION_STAGGER < 0.5)
  })

  it('easeInOutCubic: endpoints, midpoint, monotonic, symmetric, clamped', () => {
    assert.equal(easeInOutCubic(0), 0)
    assert.equal(easeInOutCubic(1), 1)
    assert.equal(easeInOutCubic(0.5), 0.5)
    assert.equal(easeInOutCubic(-2), 0)
    assert.equal(easeInOutCubic(7), 1)
    assert.equal(clamp01(Number.NaN), 0)
    let prev = -Infinity
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const v = easeInOutCubic(t)
      assert.ok(v >= prev && v >= 0 && v <= 1, `t=${t} v=${v}`)
      assert.ok(Math.abs(v + easeInOutCubic(1 - t) - 1) < 1e-9, `symmetry at ${t}`)
      prev = v
    }
  })

  it('morphWeight: 0 at switch, 1 by duration for every seed, higher seeds lag', () => {
    for (const seed of [0, 0.25, 0.5, 0.999, 1]) {
      assert.equal(morphWeight(0, seed), 0)
      assert.equal(morphWeight(TRANSITION_SECONDS, seed), 1)
      assert.equal(morphWeight(TRANSITION_SECONDS * 3, seed), 1)
    }
    // Mid-window: a late (high-seed) particle trails an early one.
    assert.ok(morphWeight(0.3, 0) > morphWeight(0.3, 1))
    // Monotonic in age, and never jumps a whole step in one 60fps frame.
    let prev = 0
    for (let age = 0; age <= TRANSITION_SECONDS; age += 1 / 60) {
      const w = morphWeight(age, 0.42)
      assert.ok(w >= prev && w <= 1, `age ${age} weight ${w}`)
      assert.ok(w - prev < 0.2, `one frame moved weight by ${w - prev}`)
      prev = w
    }
    assert.equal(prev, 1)
    // Zero/degenerate duration = settled (reduced-motion path); NaN seed is safe.
    assert.equal(morphWeight(0, 0.5, 0), 1)
    const nanSeed = morphWeight(0.3, Number.NaN)
    assert.ok(Number.isFinite(nanSeed) && nanSeed >= 0 && nanSeed <= 1)
  })

  it('dampFactor: no dt/rate means no movement; otherwise a partial step', () => {
    assert.equal(dampFactor(0, 4), 0)
    assert.equal(dampFactor(-1, 4), 0)
    assert.equal(dampFactor(1 / 60, 0), 0)
    const k = dampFactor(1 / 60, 4.5)
    assert.ok(k > 0 && k < 0.15, `one 60fps frame factor ${k}`)
    assert.ok(Math.abs(dampFactor(10, 4.5) - 1) < 1e-9)
  })
})

describe('idle ambience math', () => {
  it('three layers: far dim/slow/deep, near bright/fast/shallow, all used', () => {
    assert.equal(IDLE_LAYERS.length, 3)
    const [far, mid, near] = IDLE_LAYERS
    assert.ok(far.z < mid.z && mid.z < near.z)
    assert.ok(Math.abs(far.driftX) < Math.abs(mid.driftX) && Math.abs(mid.driftX) < Math.abs(near.driftX))
    assert.ok(far.brightness < mid.brightness && mid.brightness < near.brightness)
    const counts = [0, 0, 0]
    for (let i = 0; i < 14000; i++) counts[idleLayerForIndex(i)]++
    assert.ok(counts[0] > counts[1] && counts[1] > counts[2], `mix ${counts}`)
    assert.equal(idleLayerForIndex(42), idleLayerForIndex(42)) // deterministic
  })

  it('flow field is bounded, alive (nonzero, varying), and calm', () => {
    const out = { u: 0, v: 0 }
    let maxSpeed = 0
    let moving = 0
    const samples: Array<readonly [number, number]> = []
    for (let gx = -1.2; gx <= 1.2; gx += 0.24) {
      for (let gy = -1.1; gy <= 1.1; gy += 0.22) {
        flowVelocity(gx, gy, 3.7, out)
        const sp = Math.hypot(out.u, out.v)
        maxSpeed = Math.max(maxSpeed, sp)
        if (sp > 0.02) moving++
        samples.push([out.u, out.v] as const)
        assert.ok(Number.isFinite(out.u) && Number.isFinite(out.v))
      }
    }
    // Calm: nowhere faster than 0.12 normalized units/s (~70px/s peak).
    assert.ok(maxSpeed <= 0.12, `max flow speed ${maxSpeed}`)
    // Alive: most of the field is moving at a clearly visible rate.
    assert.ok(moving > samples.length / 2, `${moving}/${samples.length} samples moving`)
    // It swirls rather than blowing one way: signs occur in all quadrants.
    assert.ok(samples.some(([u, v]) => u > 0.01 && v > 0.01))
    assert.ok(samples.some(([u, v]) => u < -0.01 && v < -0.01))
    assert.ok(samples.some(([u, v]) => u > 0.01 && v < -0.01))
    assert.ok(samples.some(([u, v]) => u < -0.01 && v > 0.01))
    // And it evolves with time (same point, different velocity).
    const a = flowVelocity(0.3, -0.4, 0)
    const b = flowVelocity(0.3, -0.4, 10)
    assert.ok(Math.abs(a.u - b.u) + Math.abs(a.v - b.v) > 0.01)
    // Reused out-object contract (render loop allocates nothing).
    assert.equal(flowVelocity(0, 0, 0, out), out)
  })

  it('depth brightness: near brighter than far, 1 at z=0, clamped', () => {
    assert.equal(depthBrightness(0, 14), 1)
    assert.ok(depthBrightness(4, 14) > 1)
    assert.ok(depthBrightness(-13, 14) < 0.6)
    assert.ok(depthBrightness(4, 14) > depthBrightness(-5, 14))
    assert.ok(depthBrightness(-5, 14) > depthBrightness(-13, 14))
    assert.equal(depthBrightness(99, 14), 1.35) // degenerate depth clamps
  })

  it('wrapToRange keeps values in [-range, range] and is identity inside', () => {
    assert.equal(wrapToRange(2, 10), 2)
    assert.equal(wrapToRange(-9.5, 10), -9.5)
    assert.equal(wrapToRange(10, 10), -10)
    assert.equal(wrapToRange(25, 10), 5)
    assert.equal(wrapToRange(-25, 10), -5)
    assert.equal(wrapToRange(123, 0), 123) // degenerate range: unchanged
    for (let v = -500; v <= 500; v += 0.37) {
      const w = wrapToRange(v, 7)
      assert.ok(w >= -7 && w < 7, `${v} -> ${w}`)
    }
  })

  it('shooting star is active only in its window, fading in and out', () => {
    const hw = 14
    const hh = 8
    const inactive = shootingStarPose(SHOOTING_ACTIVE_SECONDS + 1, hw, hh)
    assert.equal(inactive.active, false)
    assert.equal(inactive.intensity, 0)

    const mid = shootingStarPose(SHOOTING_ACTIVE_SECONDS / 2, hw, hh)
    assert.equal(mid.active, true)
    assert.ok(mid.intensity > 0.95, `mid intensity ${mid.intensity}`)
    assert.ok(Math.abs(Math.hypot(mid.dx, mid.dy) - 1) < 1e-9)

    const late = shootingStarPose(SHOOTING_PERIOD_SECONDS + SHOOTING_ACTIVE_SECONDS * 0.9, hw, hh)
    assert.equal(late.active, true)
    assert.ok(late.intensity < mid.intensity) // fading out

    // Reused out-object: same identity back, no allocation contract.
    const scratch = { active: false, x: 0, y: 0, dx: 0, dy: 0, intensity: 0 }
    assert.equal(shootingStarPose(0.2, hw, hh, scratch), scratch)
    assert.equal(shootingStarPose(0, 0, hh, scratch).active, false) // bad extents
  })
})

describe('hysteresis + smoothing primitives', () => {
  it('sticks in the enter/exit band, switches outside it', () => {
    assert.equal(hysteresisFlag(false, 1.12), false)
    assert.equal(hysteresisFlag(true, 1.12), true)
    assert.equal(hysteresisFlag(false, 1.3), true)
    assert.equal(hysteresisFlag(true, 1.0), false)
  })

  it('applies hysteresis per finger', () => {
    assert.deepEqual(
      applyExtensionHysteresis([true, false, true, false], [1.12, 1.12, 0.9, 1.3]),
      [true, false, false, true],
    )
    assert.deepEqual(applyExtensionHysteresis(null, [1.3, 0.5, 1.3, 0.5]), [true, false, true, false])
  })

  it('EMA moves halfway to the next sample at alpha 0.5', () => {
    const prev = makeHand()
    const next = makeHand({ wrist: [0.6, 0.75] })
    const smoothed = emaLandmarks(prev, next, 0.5)
    assert.ok(Math.abs(smoothed[0].x - 0.5) < 1e-9)
  })
})

describe('GestureDetector', () => {
  it('activates Blue only after a 250ms hold, reporting progress', () => {
    const d = new GestureDetector()
    const frame = () => tracked([indexUp()], ['Right'])

    let out = d.update(frame(), 0)
    assert.equal(out.technique, 'idle')
    assert.equal(out.matched, 'blue')
    assert.equal(out.candidate?.progress, 0)
    assert.equal(out.candidate?.requiredHoldMs, 250)

    out = d.update(frame(), 125)
    assert.equal(out.technique, 'idle')
    assert.equal(out.candidate?.progress, 0.5)

    out = d.update(frame(), 249)
    assert.equal(out.technique, 'idle')

    out = d.update(frame(), 250)
    assert.equal(out.technique, 'blue')
    assert.equal(out.candidate, null)
    assert.deepEqual([...out.featureSummary[0].extended], [true, false, false, false])
  })

  it('still activates under per-frame landmark jitter (EMA)', () => {
    const d = new GestureDetector()
    const base = indexUp()
    let out = d.update(tracked([base], ['Right']), 0)
    for (let frame = 1; frame <= 20; frame++) {
      const jittered = base.map((p, i) => ({
        x: p.x + ((i + frame) % 2 === 0 ? 0.006 : -0.006),
        y: p.y,
        z: p.z,
      }))
      out = d.update(tracked([jittered], ['Right']), frame * 16)
    }
    assert.equal(out.technique, 'blue')
  })

  it('activates Gojo domain from a single crossed hand after 400ms', () => {
    const d = new GestureDetector()
    const frame = () => tracked([crossedVoid()], ['Right'])

    assert.equal(d.update(frame(), 0).candidate?.id, 'gojo-domain')
    assert.equal(d.update(frame(), 399).technique, 'idle')
    const out = d.update(frame(), 400)
    assert.equal(out.technique, 'gojo-domain')
    assert.equal(out.featureSummary[0].indexMiddleCrossed, true)
  })

  it('holds Gojo domain for the full 400ms', () => {
    const d = new GestureDetector()
    const frame = () =>
      tracked([openUp([0.38, 0.72]), openUp([0.47, 0.72])], ['Unknown', 'Unknown'])

    assert.equal(d.update(frame(), 0).candidate?.id, 'gojo-domain')
    assert.equal(d.update(frame(), 200).technique, 'idle')
    assert.equal(d.update(frame(), 399).technique, 'idle')
    assert.equal(d.update(frame(), 400).technique, 'gojo-domain')
  })

  it('rides over a short dropout, then needs a cooldown before re-arming', () => {
    const d = new GestureDetector()
    const blue = () => tracked([indexUp()], ['Right'])
    const none = () => tracked([], [])

    d.update(blue(), 0)
    assert.equal(d.update(blue(), 250).technique, 'blue')
    // Release grace (250ms): pose lost at 300, still Blue until 550.
    assert.equal(d.update(none(), 300).technique, 'blue')
    assert.equal(d.update(none(), 549).technique, 'blue')
    assert.equal(d.update(none(), 550).technique, 'idle')
    // Cooldown runs to 750: re-presenting Blue cannot start a hold yet.
    const blocked = d.update(blue(), 600)
    assert.equal(blocked.technique, 'idle')
    assert.equal(blocked.matched, 'blue')
    assert.equal(blocked.candidate, null)
    assert.equal(d.update(blue(), 740).candidate, null)
    // After cooldown a fresh 250ms hold is required.
    assert.equal(d.update(blue(), 760).candidate?.progress, 0)
    assert.equal(d.update(blue(), 1009).technique, 'idle')
    assert.equal(d.update(blue(), 1010).technique, 'blue')
  })

  it('converges on a held fist after 250ms and disperses on release', () => {
    const d = new GestureDetector()
    const closed = () => tracked([fist([0.5, 0.65])], ['Right'])
    const none = () => tracked([], [])

    assert.equal(d.update(closed(), 0).candidate?.id, 'converge')
    assert.equal(d.update(closed(), 249).technique, 'idle')
    assert.equal(d.update(closed(), 250).technique, 'converge')
    // Release grace (250ms): fist gone at 300, still converged until 550.
    assert.equal(d.update(none(), 300).technique, 'converge')
    assert.equal(d.update(none(), 549).technique, 'converge')
    assert.equal(d.update(none(), 550).technique, 'idle')
  })

  it('converges on a held pinch after 250ms, with tm/ti in the feature summary', () => {
    const d = new GestureDetector()
    const pinch = () => tracked([pinchHand()], ['Right'])

    const first = d.update(pinch(), 0)
    assert.equal(first.candidate?.id, 'converge')
    assert.ok(first.featureSummary[0].thumbIndexRatio <= 0.38)
    assert.ok(first.featureSummary[0].thumbMiddleRatio >= 0.55)
    assert.equal(d.update(pinch(), 249).technique, 'idle')
    assert.equal(d.update(pinch(), 250).technique, 'converge')
  })

  it('activates Blue+Red (not converge) on a held clasp after 300ms', () => {
    const d = new GestureDetector()
    const clasp = () =>
      tracked([fist([0.42, 0.6]), openUp([0.5, 0.65])], ['Right', 'Left'])

    assert.equal(d.update(clasp(), 0).candidate?.id, 'blue-red')
    assert.equal(d.update(clasp(), 299).technique, 'idle')
    assert.equal(d.update(clasp(), 300).technique, 'blue-red')
  })

  it('Hollow Purple config is tightened (held arm, bounded flick, long cooldown)', () => {
    const cfg = SPECIAL_GESTURE_CONFIG.purple
    assert.ok(cfg.closeRatio <= 0.32, `closeRatio ${cfg.closeRatio}`)
    assert.ok(cfg.separateRatio >= 0.75, `separateRatio ${cfg.separateRatio}`)
    assert.ok(cfg.armHoldMs >= 200, `armHoldMs ${cfg.armHoldMs}`)
    assert.ok(cfg.armWindowMs <= 1200, `armWindowMs ${cfg.armWindowMs}`)
    assert.ok(cfg.minVelocity >= 4.5, `minVelocity ${cfg.minVelocity}`)
    assert.ok(cfg.minDeltaRatio >= 0.35, `minDeltaRatio ${cfg.minDeltaRatio}`)
    assert.ok(cfg.flickWindowMs <= 200, `flickWindowMs ${cfg.flickWindowMs}`)
    assert.ok(cfg.cooldownMs >= 4000, `cooldownMs ${cfg.cooldownMs}`)
  })

  it('fires Hollow Purple once on a proper held arm + fast flick, not twice', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let out = d.update(purpleTouching(), 1000)
    for (let t = 1016; t <= 1240; t += 16) out = d.update(purpleTouching(), t)
    assert.deepEqual(events, [])
    for (const t of [1256, 1272, 1288]) {
      out = d.update(purpleFlicked(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, ['purple'])
    assert.equal(out.technique, 'purple')
    // Flicking again during display/cooldown does not refire.
    const again = d.update(purpleFlicked(), 1304)
    assert.equal(again.events.length, 0)
    assert.equal(again.technique, 'purple')
  })

  it('Hollow Purple: brush-past (close shorter than the arm hold) then fast separation does not fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let out = d.update(purpleTouching(), 1000)
    for (let t = 1016; t <= 1048; t += 16) out = d.update(purpleTouching(), t)
    for (const t of [1064, 1080, 1096, 1112]) {
      out = d.update(purpleFlicked(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
    assert.equal(out.technique, 'idle')
  })

  it('Hollow Purple: fist close then fast open does not fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let out = d.update(tracked([fist([0.4, 0.75])], ['Right']), 1000)
    for (let t = 1016; t <= 1320; t += 16) {
      out = d.update(tracked([fist([0.4, 0.75])], ['Right']), t)
      for (const e of out.events) events.push(e.kind)
    }
    for (let t = 1336; t <= 1420; t += 16) {
      out = d.update(tracked([openUp([0.4, 0.75])], ['Right']), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
  })

  it('Hollow Purple: open-hand thumb-to-middle touch + flick (ring/pinky extended) does not fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    const openTouch = () => tracked([purpleHandAt(0, [true, true, true, true])], ['Right'])
    const openFlick = () => tracked([purpleHandAt(0.28, [true, true, true, true])], ['Right'])
    let out = d.update(openTouch(), 1000)
    for (let t = 1016; t <= 1320; t += 16) out = d.update(openTouch(), t)
    for (const t of [1336, 1352, 1368]) {
      out = d.update(openFlick(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
  })

  it('Hollow Purple: index-up hand moving fast does not fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    const probe = makeHand({ extended: [true, false, false, false] })
    const midTip = probe[12]
    const touch = () =>
      tracked([makeHand({ extended: [true, false, false, false], thumbTip: [midTip.x, midTip.y] })], ['Right'])
    const flick = () =>
      tracked(
        [makeHand({ extended: [true, false, false, false], thumbTip: [midTip.x + 0.28, midTip.y] })],
        ['Right'],
      )
    let out = d.update(touch(), 1000)
    for (let t = 1016; t <= 1320; t += 16) out = d.update(touch(), t)
    for (const t of [1336, 1352, 1368]) {
      out = d.update(flick(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
  })

  it('Hollow Purple: slow separation after a proper arm does not fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let out = d.update(purpleTouching(), 1000)
    for (let t = 1016; t <= 1240; t += 16) out = d.update(purpleTouching(), t)
    // Thumb drifts away 0.008/frame (~2.3 palm-lengths/s after the palm
    // scaling, well under the flick velocity) for ~650ms.
    for (let s = 1; s <= 40; s++) {
      out = d.update(tracked([purpleHandAt(s * 0.008)], ['Right']), 1240 + s * 16)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
    assert.equal(out.technique, 'idle')
  })

  it('Hollow Purple: flick after the arm window expires does not fire; a fresh hold re-arms', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let out = d.update(purpleTouching(), 1000)
    // Hold the touch well past arm(1208)+1200ms window.
    for (let t = 1016; t <= 2440; t += 16) {
      out = d.update(purpleTouching(), t)
      for (const e of out.events) events.push(e.kind)
    }
    for (const t of [2456, 2472, 2488]) {
      out = d.update(purpleFlicked(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
    // Fingers separated above, so a fresh held arm + flick fires again.
    for (let t = 2504; t <= 2900; t += 16) {
      out = d.update(purpleTouching(), t)
      for (const e of out.events) events.push(e.kind)
    }
    for (const t of [2916, 2932, 2948]) {
      out = d.update(purpleFlicked(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, ['purple'])
  })

  it('Hollow Purple: hand disappears or switches hand after arming does not fire', () => {
    const collect = (d: GestureDetector, make: () => ReturnType<typeof tracked>, times: number[]): string[] => {
      const events: string[] = []
      for (const t of times) {
        const out = d.update(make(), t)
        for (const e of out.events) events.push(e.kind)
      }
      return events
    }
    // Disappears, then the same hand reappears already separated.
    const d1 = new GestureDetector()
    let events = collect(d1, () => purpleTouching(), [1000, 1100, 1200, 1300])
    events.push(...collect(d1, () => tracked([], []), [1316, 1332]))
    events.push(...collect(d1, () => purpleFlicked(), [1348, 1364, 1380]))
    assert.deepEqual(events, [])
    // Arm right hand, then only a separated left hand is present.
    const d2 = new GestureDetector()
    events = collect(d2, () => purpleTouching(), [1000, 1100, 1200, 1300])
    events.push(...collect(d2, () => purpleFlicked('Left'), [1316, 1332, 1348]))
    assert.deepEqual(events, [])
  })

  it('Hollow Purple: random oscillation (never a held pose) does not fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let out = d.update(purpleTouching(), 1000)
    // Alternate touching/flicked targets every 3 frames (~48ms each):
    // the ratio crosses the close band constantly, never holding 200ms.
    for (let i = 1; i <= 72; i++) {
      const flickPhase = Math.floor(i / 3) % 2 === 1
      out = d.update(flickPhase ? purpleFlicked() : purpleTouching(), 1000 + i * 16)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
    assert.equal(out.technique, 'idle')
  })

  it('Hollow Purple: a one-frame separation spike does not fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let out = d.update(purpleTouching(), 1000)
    for (let t = 1016; t <= 1320; t += 16) out = d.update(purpleTouching(), t)
    // Single frame far out (EMA ratio crosses separateRatio once), then back.
    out = d.update(tracked([purpleHandAt(0.34)], ['Right']), 1336)
    for (const e of out.events) events.push(e.kind)
    for (let t = 1352; t <= 1420; t += 16) {
      out = d.update(purpleTouching(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
  })

  it('Hollow Purple: second flick during the 4000ms cooldown does not refire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    let fireT = -1
    d.update(purpleTouching(), 1000)
    for (let t = 1016; t <= 1240; t += 16) d.update(purpleTouching(), t)
    for (const t of [1256, 1272, 1288, 1304]) {
      const out = d.update(purpleFlicked(), t)
      for (const e of out.events) {
        events.push(e.kind)
        fireT = t
      }
      if (fireT >= 0) break
    }
    assert.ok(fireT > 0, 'first flick should have fired')
    // Hold a fresh proper touch through the display and into cooldown,
    // then flick again well before cooldown expiry (fireT+4000).
    for (let t = fireT + 16; t <= fireT + 3504; t += 16) {
      const out = d.update(purpleTouching(), t)
      for (const e of out.events) events.push(e.kind)
    }
    for (const t of [fireT + 3520, fireT + 3536, fireT + 3552]) {
      const out = d.update(purpleFlicked(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, ['purple'])
  })

  it('Hollow Purple: hand centre outside the frame margins cannot arm or fire', () => {
    const d = new GestureDetector()
    const events: string[] = []
    // Wrist x=0.02 puts the hand centre at x~0.03, outside the 0.05 margin.
    const edgeTouch = () => tracked([purpleHandAt(0, [false, true, false, false], [0.02, 0.75])], ['Right'])
    const edgeFlick = () => tracked([purpleHandAt(0.28, [false, true, false, false], [0.02, 0.75])], ['Right'])
    let out = d.update(edgeTouch(), 1000)
    for (let t = 1016; t <= 1320; t += 16) out = d.update(edgeTouch(), t)
    for (const t of [1336, 1352, 1368]) {
      out = d.update(edgeFlick(), t)
      for (const e of out.events) events.push(e.kind)
    }
    assert.deepEqual(events, [])
    assert.equal(out.technique, 'idle')
  })

  it('fires Getsuga on a sideways two-finger swing', () => {
    const d = new GestureDetector()
    const pose = (x: number) =>
      tracked(
        [makeHand({ wrist: [x, 0.7], extended: [true, true, false, false], sideways: [true, true, false, false] })],
        ['Right'],
      )
    // Start at 1000ms like a real monotonic clock (armedSince=0 is the
    // "not armed" sentinel in the state machine).
    d.update(pose(0.3), 1000)
    d.update(pose(0.3), 1050)
    d.update(pose(0.3), 1100)
    let out = d.update(pose(0.55), 1116)
    if (out.events.length === 0) out = d.update(pose(0.6), 1132)
    assert.equal(out.technique, 'getsuga')
    const evt = out.events.find((e) => e.kind === 'getsuga')
    assert.ok(evt && evt.kind === 'getsuga')
    assert.ok(evt.path.length >= 2)
  })

  it('never activates a disabled placeholder through the detector', () => {
    const d = new GestureDetector()
    let out = d.update(tracked([openUp([0.4, 0.75])], ['Right']), 0)
    out = d.update(tracked([openUp([0.4, 0.75])], ['Right']), 1000)
    assert.equal(out.technique, 'idle')
    assert.equal(out.matched, null)
  })
})
