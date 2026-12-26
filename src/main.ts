import './style.css'
import { startCamera, stopCamera } from './camera'
import { GestureDetector } from './gestures'
import { LandmarkOverlay } from './overlay'
import { Scene } from './scene'
import { techniqueLabel } from './techniques/registry'
import { HandTracker } from './tracking'

/**
 * Wiring only: camera -> tracker -> gestures -> scene, plus HUD updates.
 * Stage A: layout + idle starfield + PiP skeleton (techniques next).
 */

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing required element #${id}`)
  return el as T
}

const video = requireElement<HTMLVideoElement>('camera-video')
const glCanvas = requireElement<HTMLCanvasElement>('gl-canvas')
const landmarkCanvas = requireElement<HTMLCanvasElement>('landmark-canvas')
const techniqueLabelEl = requireElement<HTMLElement>('technique-label')
const statusLabel = requireElement<HTMLElement>('status-label')
const fpsLabel = requireElement<HTMLElement>('fps-label')
const cameraDock = requireElement<HTMLElement>('camera-dock')
const cameraToggle = requireElement<HTMLButtonElement>('camera-toggle')
const errorPanel = requireElement<HTMLElement>('error-panel')
const errorTitle = requireElement<HTMLElement>('error-title')
const errorMessage = requireElement<HTMLElement>('error-message')
requireElement<HTMLButtonElement>('retry-button').addEventListener('click', () => {
  window.location.reload()
})

const scene = new Scene(glCanvas)
const overlay = new LandmarkOverlay(landmarkCanvas)
const tracker = new HandTracker()
const detector = new GestureDetector()
let shownTechnique = scene.currentTechnique

let lastVideoTime = -1
let frames = 0
let fpsWindowStart = performance.now()

function setStatus(text: string): void {
  statusLabel.textContent = text
}

function showError(title: string, message: string): void {
  setStatus('failed to start')
  errorTitle.textContent = title
  errorMessage.textContent = message
  errorPanel.hidden = false
}

scene.start(() => {
  frames++
  const now = performance.now()
  if (now - fpsWindowStart >= 500) {
    fpsLabel.textContent = `${Math.round((frames * 1000) / (now - fpsWindowStart))} fps`
    frames = 0
    fpsWindowStart = now
  }

  if (!tracker.ready || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
  if (video.currentTime === lastVideoTime) return
  lastVideoTime = video.currentTime

  const tracked = tracker.detect(video)
  overlay.draw(tracked.hands, video, true)

  const output = detector.update(tracked, now)
  for (const event of output.events) {
    if (event.kind === 'purple') scene.setTechnique('purple')
    else if (event.kind === 'getsuga') {
      scene.setTechnique('getsuga', scene.slashPathToWorld(event.path))
    }
  }
  scene.setTechnique(output.technique)

  if (scene.currentTechnique !== shownTechnique) {
    shownTechnique = scene.currentTechnique
    techniqueLabelEl.textContent = techniqueLabel(shownTechnique)
  }
})

async function bootstrap(): Promise<void> {
  setStatus('requesting camera…')
  try {
    await startCamera(video)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not start the camera.'
    showError('Camera unavailable', message)
    return
  }

  setStatus('loading hand tracker…')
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

  setStatus('tracking — show a hand sign')
}

cameraToggle.addEventListener('click', () => {
  const hiding = !cameraDock.hidden
  cameraDock.hidden = hiding
  cameraToggle.textContent = hiding ? 'Show camera' : 'Hide camera'
  cameraToggle.setAttribute('aria-pressed', String(!hiding))
  if (hiding) overlay.clear()
})

window.addEventListener('beforeunload', () => {
  stopCamera(video)
  tracker.dispose()
  scene.dispose()
})

void bootstrap()
