import './style.css'
import { startCamera, stopCamera } from './camera'
import { GestureDetector } from './gestures'
import type { CandidateInfo } from './gestures'
import { LandmarkOverlay } from './overlay'
import { FpsMeter } from './perf'
import { Scene } from './scene'
import { TECHNIQUES, techniqueLabel } from './techniques/registry'
import type { TechniqueId } from './techniques/types'
import { HandTracker } from './tracking'

/**
 * Wiring only: camera -> tracker -> gestures -> scene, plus HUD updates.
 * The detector smooths landmarks internally; the overlay draws the
 * smoothed hands the classifier actually saw.
 */

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing required element #${id}`)
  return el as T
}

/** Short display name: "Secret Technique: Hollow Purple" -> "Hollow Purple". */
function shortLabel(id: TechniqueId): string {
  return TECHNIQUES[id].label.replace(/^[^:]+:\s*/, '')
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text
}

const video = requireElement<HTMLVideoElement>('camera-video')
const glCanvas = requireElement<HTMLCanvasElement>('gl-canvas')
const landmarkCanvas = requireElement<HTMLCanvasElement>('landmark-canvas')
const techniqueLabelEl = requireElement<HTMLElement>('technique-label')
const techniqueCharacterEl = requireElement<HTMLElement>('technique-character')
const statusLabel = requireElement<HTMLElement>('status-label')
const statusDot = requireElement<HTMLElement>('status-dot')
const renderFpsLabel = requireElement<HTMLElement>('render-fps-label')
const trackingFpsLabel = requireElement<HTMLElement>('tracking-fps-label')
const cameraDock = requireElement<HTMLElement>('camera-dock')
const cameraToggle = requireElement<HTMLButtonElement>('camera-toggle')
const guideToggle = requireElement<HTMLButtonElement>('guide-toggle')
const guidePanel = requireElement<HTMLElement>('guide-panel')
const debugToggle = requireElement<HTMLButtonElement>('debug-toggle')
const debugPanel = requireElement<HTMLElement>('debug-panel')
const debugMatched = requireElement<HTMLElement>('debug-matched')
const debugCandidate = requireElement<HTMLElement>('debug-candidate')
const debugHold = requireElement<HTMLElement>('debug-hold')
const debugHands = requireElement<HTMLElement>('debug-hands')
const debugFeatures = requireElement<HTMLElement>('debug-features')
const holdMeter = requireElement<HTMLElement>('hold-meter')
const holdProgress = requireElement<HTMLElement>('hold-progress')
const holdFill = requireElement<HTMLElement>('hold-fill')
const candidateLabel = requireElement<HTMLElement>('candidate-label')
const holdPercent = requireElement<HTMLElement>('hold-percent')
const errorPanel = requireElement<HTMLElement>('error-panel')
const errorTitle = requireElement<HTMLElement>('error-title')
const errorMessage = requireElement<HTMLElement>('error-message')
requireElement<HTMLButtonElement>('retry-button').addEventListener('click', () => {
  window.location.reload()
})

const guideRows = [...document.querySelectorAll<HTMLElement>('#guide-panel [data-technique]')]

const scene = new Scene(glCanvas)

// Dev/screenshot hook: with ?fx=1 the scene is exposed on window so
// headless captures can force technique states without a camera, and
// ?technique=<id> picks the starting one. Inert in normal use.
const fxParams = new URLSearchParams(window.location.search)
interface FxWindow {
  __suguru?: { scene: Scene }
}
if (fxParams.has('fx')) {
  ;(window as unknown as FxWindow).__suguru = { scene }
  const forced = fxParams.get('technique')
  if (forced && forced in TECHNIQUES) scene.setTechnique(forced as TechniqueId)
}

// Pointer fallback for camera parallax when no hand is tracked. The
// tick below overrides this with the hand position while tracking.
window.addEventListener('pointermove', (event) => {
  const w = Math.max(window.innerWidth, 1)
  const h = Math.max(window.innerHeight, 1)
  scene.setParallaxTarget((event.clientX / w - 0.5) * 2, (0.5 - event.clientY / h) * 2)
})
const overlay = new LandmarkOverlay(landmarkCanvas)
const tracker = new HandTracker()
const detector = new GestureDetector()
let shownTechnique: TechniqueId = scene.currentTechnique
let shownCandidate: TechniqueId | null = null
let debugOn = false

let lastVideoTime = -1
// Actual rendered frames/s (after the deliberate 60fps pacing cap in
// the scene) vs detector updates/s (new camera frames). They differ:
// render is capped at 60, tracking follows the camera (~30).
const renderFpsMeter = new FpsMeter(500)
const trackingFpsMeter = new FpsMeter(500)

function fpsText(fps: number): string {
  return fps > 0 ? `${Math.round(fps)} fps` : '—'
}

function setStatus(text: string, state: 'busy' | 'ready' | 'error'): void {
  setText(statusLabel, text)
  statusDot.dataset.state = state
}

function showError(title: string, message: string): void {
  setStatus('failed to start', 'error')
  errorTitle.textContent = title
  errorMessage.textContent = message
  errorPanel.hidden = false
}

function updateTechniqueHud(id: TechniqueId): void {
  setText(techniqueLabelEl, techniqueLabel(id))
  const character = TECHNIQUES[id].character
  setText(techniqueCharacterEl, character === '—' ? '' : character)
  document.documentElement.dataset.technique = id
  for (const row of guideRows) {
    row.classList.toggle('is-active', row.dataset.technique === id)
  }
}

function updateCandidateHud(id: TechniqueId | null): void {
  if (id === shownCandidate) return
  shownCandidate = id
  for (const row of guideRows) {
    row.classList.toggle('is-candidate', row.dataset.technique === id)
  }
}

function updateDebug(matched: TechniqueId | null, candidate: CandidateInfo | null, hands: number, featuresText: string): void {
  setText(debugMatched, matched ? techniqueLabel(matched) : '—')
  setText(debugCandidate, candidate ? shortLabel(candidate.id) : '—')
  setText(
    debugHold,
    candidate ? `${candidate.holdMs} / ${candidate.requiredHoldMs} ms (${Math.round(candidate.progress * 100)}%)` : '—',
  )
  setText(debugHands, String(hands))
  setText(debugFeatures, featuresText)
}

scene.start(() => {
  // tick runs once per rendered frame (post-cap), so this counts
  // actual render FPS. Meter text refreshes on its 500ms window;
  // setText no-ops when unchanged.
  const now = performance.now()
  setText(renderFpsLabel, fpsText(renderFpsMeter.record(now)))

  if (!tracker.ready || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
  if (video.currentTime === lastVideoTime) return
  lastVideoTime = video.currentTime

  const tracked = tracker.detect(video)
  const output = detector.update(tracked, now)
  setText(trackingFpsLabel, fpsText(trackingFpsMeter.record(now)))
  overlay.draw(output.smoothedHands, video, true)

  // Camera parallax follows the (mirrored) hand position while tracked;
  // the pointermove listener above covers the no-hand case.
  if (output.smoothedHands.length > 0) {
    let avgX = 0
    let avgY = 0
    for (const hand of output.smoothedHands) {
      avgX += hand[0].x
      avgY += hand[0].y
    }
    avgX /= output.smoothedHands.length
    avgY /= output.smoothedHands.length
    scene.setParallaxTarget((0.5 - avgX) * 2, (0.5 - avgY) * 2)
  }

  for (const event of output.events) {
    if (event.kind === 'purple') scene.setTechnique('purple')
    else if (event.kind === 'getsuga') {
      scene.setTechnique('getsuga', scene.slashPathToWorld(event.path))
    }
  }
  scene.setTechnique(output.technique)

  if (scene.currentTechnique !== shownTechnique) {
    shownTechnique = scene.currentTechnique
    updateTechniqueHud(shownTechnique)
  }

  setStatus(
    tracked.hands.length > 0
      ? `tracking — ${tracked.hands.length} hand${tracked.hands.length > 1 ? 's' : ''}`
      : 'tracking — show a hand',
    'ready',
  )

  updateCandidateHud(output.candidate?.id ?? null)
  if (output.candidate) {
    const pct = Math.round(output.candidate.progress * 100)
    holdMeter.hidden = false
    holdFill.style.width = `${pct}%`
    holdProgress.setAttribute('aria-valuenow', String(pct))
    setText(candidateLabel, `${shortLabel(output.candidate.id)} — hold steady`)
    setText(holdPercent, `${pct}%`)
  } else {
    holdMeter.hidden = true
  }

  if (debugOn) {
    const featuresText =
      output.featureSummary.length === 0
        ? 'no hands'
        : output.featureSummary
            .map(
              (f) =>
                `${f.handedness} ext ${f.extended.map((e) => (e ? '1' : '0')).join('')} ` +
                `thumb:${f.thumbExtended ? 'ext' : 'fold'} indexUp:${f.indexUp ? 'yes' : 'no'} fingersUp:${f.fingersUp ? 'yes' : 'no'} crossed:${f.indexMiddleCrossed ? 'yes' : 'no'} ` +
                `tm:${f.thumbMiddleRatio.toFixed(2)} ti:${f.thumbIndexRatio.toFixed(2)}`,
            )
            .join('\n')
    updateDebug(output.matched, output.candidate, tracked.hands.length, featuresText)
  }
})

async function bootstrap(): Promise<void> {
  setStatus('requesting camera…', 'busy')
  try {
    await startCamera(video)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not start the camera.'
    showError('Camera unavailable', message)
    return
  }

  setStatus('loading hand tracker…', 'busy')
  try {
    await tracker.init()
  } catch (error) {
    console.error('[main] hand tracker failed to load', error)
    showError(
      'Hand tracking failed to load',
      'The hand-tracking model could not be loaded. Check your connection and reload the page — if the problem persists, the model files under /mediapipe/ may be missing from the deployment.',
    )
    return
  }

  setStatus('tracking — show a hand', 'ready')
}

cameraToggle.addEventListener('click', () => {
  const hiding = !cameraDock.hidden
  cameraDock.hidden = hiding
  cameraToggle.textContent = hiding ? 'Show camera' : 'Hide camera'
  cameraToggle.setAttribute('aria-pressed', String(!hiding))
  if (hiding) overlay.clear()
})

guideToggle.addEventListener('click', () => {
  const opening = guidePanel.hidden !== false
  guidePanel.hidden = !opening
  guideToggle.setAttribute('aria-expanded', String(opening))
})

debugToggle.addEventListener('click', () => {
  const opening = debugPanel.hidden !== false
  debugPanel.hidden = !opening
  debugToggle.setAttribute('aria-pressed', String(opening))
  debugOn = opening
})

// Narrow screens start with the guide closed via the inline script in
// index.html (runs before this bundle, so there's no flash of panel).

updateTechniqueHud(shownTechnique)

window.addEventListener('beforeunload', () => {
  stopCamera(video)
  tracker.dispose()
  scene.dispose()
})

void bootstrap()
