import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'

/** One hand landmark, in normalized image coordinates (0..1-ish). */
export interface LandmarkPoint {
  x: number
  y: number
  z: number
}

/** MediaPipe's handedness label for a hand ('Left' / 'Right' / unknown). */
export type Handedness = 'Left' | 'Right' | 'Unknown'

/** Everything the tracker reports for one video frame. */
export interface TrackedHands {
  /** One 21-point landmark array per detected hand. */
  hands: LandmarkPoint[][]
  /** Parallel to `hands`: handedness label per hand. */
  handedness: Handedness[]
}

/**
 * Thin wrapper around MediaPipe's HandLandmarker (tasks-vision build).
 *
 * The WASM fileset and the .task model are loaded from `/public/mediapipe/`
 * (see scripts/fetch-mediapipe.mjs), so nothing is fetched from a CDN at
 * runtime. Callers get plain `{x, y, z}` arrays — no MediaPipe types leak
 * into the gesture/scene code.
 */
export class HandTracker {
  private landmarker: HandLandmarker | null = null
  private lastTimestamp = -1

  /** Loads the WASM runtime + model. Tries the GPU delegate, falls back to CPU. */
  async init(basePath = `${import.meta.env.BASE_URL}mediapipe/`): Promise<void> {
    const vision = await FilesetResolver.forVisionTasks(`${basePath}wasm`)
    const options = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: `${basePath}hand_landmarker.task`, delegate },
      runningMode: 'VIDEO' as const,
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })

    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, options('GPU'))
    } catch (error) {
      console.warn('[tracking] GPU delegate unavailable, falling back to CPU', error)
      this.landmarker = await HandLandmarker.createFromOptions(vision, options('CPU'))
    }
  }

  get ready(): boolean {
    return this.landmarker !== null
  }

  /**
   * Detects hands in the current video frame. Returns one landmark array
   * (21 points) per detected hand, or [] when no frame is available yet.
   * Timestamps handed to MediaPipe must strictly increase, so repeated
   * calls within the same millisecond are nudged forward.
   */
  detect(video: HTMLVideoElement): TrackedHands {
    if (!this.landmarker) throw new Error('HandTracker used before init()')
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0) {
      return { hands: [], handedness: [] }
    }
    let timestamp = performance.now()
    if (timestamp <= this.lastTimestamp) timestamp = this.lastTimestamp + 1
    this.lastTimestamp = timestamp

    const result = this.landmarker.detectForVideo(video, timestamp)
    const handedness = (result.handednesses ?? []).map((categories): Handedness => {
      const name = categories?.[0]?.categoryName
      return name === 'Left' || name === 'Right' ? name : 'Unknown'
    })
    return {
      hands: result.landmarks.map((hand) => hand.map((p) => ({ x: p.x, y: p.y, z: p.z }))),
      handedness,
    }
  }

  dispose(): void {
    this.landmarker?.close()
    this.landmarker = null
  }
}
