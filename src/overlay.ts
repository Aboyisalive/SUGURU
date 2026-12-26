import { cappedPixelRatio } from './perf'
import type { LandmarkPoint } from './tracking'

/** Standard 21-point hand skeleton connections. */
const CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4], // thumb
  [0, 5], [5, 6], [6, 7], [7, 8], // index
  [5, 9], [9, 10], [10, 11], [11, 12], // middle
  [9, 13], [13, 14], [14, 15], [15, 16], // ring
  [13, 17], [17, 18], [18, 19], [19, 20], // pinky
  [0, 17], // palm base
]

/**
 * Draws the hand skeleton over the webcam PiP (and nothing else).
 *
 * The <video> uses object-fit: cover and is CSS-mirrored, so landmark
 * coordinates are mapped through the same cover crop and flipped on x to
 * line up with the displayed (mirrored) feed. Sizes follow the canvas's
 * own box, so it tracks the PiP dock (including when hidden).
 */
export class LandmarkOverlay {
  private readonly ctx: CanvasRenderingContext2D

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!
  }

  draw(hands: readonly (readonly LandmarkPoint[])[], video: HTMLVideoElement, enabled: boolean): void {
    const { ctx, canvas } = this
    const dpr = cappedPixelRatio(window.devicePixelRatio) // same 1.5 cap as the renderer
    const cssWidth = canvas.clientWidth
    const cssHeight = canvas.clientHeight
    if (cssWidth === 0 || cssHeight === 0) return // PiP hidden

    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr)
      canvas.height = Math.round(cssHeight * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssWidth, cssHeight)

    if (!enabled || hands.length === 0 || video.videoWidth === 0) return

    // Reproduce object-fit: cover + scaleX(-1) mapping.
    const scale = Math.max(cssWidth / video.videoWidth, cssHeight / video.videoHeight)
    const drawnWidth = video.videoWidth * scale
    const drawnHeight = video.videoHeight * scale
    const offsetX = (cssWidth - drawnWidth) / 2
    const offsetY = (cssHeight - drawnHeight) / 2
    const toScreen = (p: LandmarkPoint) => ({
      x: offsetX + (1 - p.x) * drawnWidth,
      y: offsetY + p.y * drawnHeight,
    })

    ctx.lineWidth = 2
    ctx.strokeStyle = 'rgba(245, 242, 234, 0.55)'
    ctx.fillStyle = 'rgba(245, 242, 234, 0.95)'

    for (const hand of hands) {
      const points = hand.map(toScreen)
      ctx.beginPath()
      for (const [a, b] of CONNECTIONS) {
        ctx.moveTo(points[a].x, points[a].y)
        ctx.lineTo(points[b].x, points[b].y)
      }
      ctx.stroke()

      for (const p of points) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  clear(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }
}
