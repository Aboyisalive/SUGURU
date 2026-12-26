import './style.css'
import { startCamera, stopCamera } from './camera'
import { classifyGesture, type GestureName } from './gestures'
import { LandmarkOverlay } from './overlay'
import { Scene } from './scene'
import { HandTracker } from './tracking'

/**
 * Wiring only: camera -> tracker -> gestures -> scene, plus HUD updates.
 * All real logic lives in the modules imported above.
 */

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing required element #${id}`)
  return el as T
}

const video = requireElement<HTMLVideoElement>('camera-video')
const glCanvas = requireElement<HTMLCanvasElement>('gl-canvas')
const landmarkCanvas = requireElement<HTMLCanvasElement>('landmark-canvas')
const gestureLabel = requireElement<HTMLElement>('gesture-label')
const statusLabel = requireElement<HTMLElement>('status-label')
const fpsLabel = requireElement<HTMLElement>('fps-label')
const landmarksToggle = requireElement<HTMLInputElement>('landmarks-toggle')
const errorPanel = requireElement<HTMLElement>('error-panel')
const errorTitle = requireElement<HTMLElement>('error-title')
const errorMessage = requireElement<HTMLElement>('error-message')
requireElement<HTMLButtonElement>('retry-button').addEventListener('click', () => {
  window.location.reload()
})

const scene = new Scene(glCanvas)
const overlay = new LandmarkOverlay(landmarkCanvas)
const tracker = new HandTracker()

let lastGesture: GestureName = 'none'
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

// The render loop drives detection: run the tracker once per *new* video
// frame, classify, push the result into the scene, then redraw the overlay.
scene.start(() => {
  frames++
  const now = performance.now()
  if (now - fpsWindowStart >= 500) {
    const fps = Math.round((frames * 1000) / (now - fpsWindowStart))
    fpsLabel.textContent = `${fps} fps`
    frames = 0
    fpsWindowStart = now
  }

  if (!tracker.ready || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
  if (video.currentTime === lastVideoTime) return // no new frame yet
  lastVideoTime = video.currentTime

  const hands = tracker.detect(video)
  const result = classifyGesture(hands)
  scene.setGesture(result)
  overlay.draw(hands, video, landmarksToggle.checked)

  if (result.name !== lastGesture) {
    lastGesture = result.name
    gestureLabel.textContent = result.name === 'none' ? '—' : result.name.replace('-', ' ')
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

  setStatus('tracking — show a gesture')
}

landmarksToggle.addEventListener('change', () => {
  if (!landmarksToggle.checked) overlay.clear()
})

window.addEventListener('beforeunload', () => {
  stopCamera(video)
  tracker.dispose()
  scene.dispose()
})

void bootstrap()
