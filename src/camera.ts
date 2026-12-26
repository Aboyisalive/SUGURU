/**
 * Webcam setup. Owns the <video> element's stream and turns the various
 * ways camera access can fail into a single, user-readable error.
 */

export class CameraError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CameraError'
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
        return 'Camera permission was denied. Allow camera access in your browser settings, then try again.'
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'No usable camera was found on this device.'
      case 'NotReadableError':
        return 'The camera is busy or blocked by another application. Close other apps using it, then try again.'
      case 'SecurityError':
        return 'Camera access is blocked by the browser security policy for this page.'
      default:
        return `Could not start the camera (${error.name}).`
    }
  }
  return 'Could not start the camera.'
}

/**
 * Requests webcam access and attaches the stream to `video` (muted,
 * playsinline, mirrored via CSS by the caller). Rejects with CameraError.
 */
export async function startCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new CameraError(
      'Camera access needs a secure context: serve the page over HTTPS, or use http://localhost for development.',
    )
  }

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    })
  } catch (error) {
    throw new CameraError(describeFailure(error))
  }

  video.srcObject = stream
  try {
    await video.play()
  } catch {
    // A rejected play() (e.g. interrupted by a newer load) is harmless —
    // frames still arrive once playback starts. Detection guards on
    // readyState/videoWidth, so we don't need to fail here.
  }
  return stream
}

/** Stops all tracks and detaches the stream from the element. */
export function stopCamera(video: HTMLVideoElement): void {
  const stream = video.srcObject
  if (stream instanceof MediaStream) {
    for (const track of stream.getTracks()) track.stop()
  }
  video.srcObject = null
}
