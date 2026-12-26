import * as THREE from 'three'
import { createEffects, type EffectId, type ParticleEffect } from './effects'
import type { GestureResult } from './gestures'

const CAMERA_Z = 14
const CAMERA_FOV = 58

/**
 * Three.js setup + render loop.
 *
 * The renderer is transparent (video shows through) and owns a fixed pool
 * of particle effects created once via createEffects(). Each frame the
 * caller-supplied `tick` runs first (camera/tracking/gesture work happens
 * there), then effects are updated and the scene rendered.
 */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer
  private readonly threeScene = new THREE.Scene()
  private readonly camera: THREE.PerspectiveCamera
  private readonly effects = new Map<EffectId, ParticleEffect>()
  private readonly clock = new THREE.Clock()
  private raf = 0
  private elapsed = 0

  /** World-space anchor the active effect is centred on (eased toward target). */
  private readonly anchorTarget = new THREE.Vector3()
  private readonly anchorCurrent = new THREE.Vector3()
  private hasAnchorTarget = false

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x000000, 0)

    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 100)
    this.camera.position.z = CAMERA_Z

    for (const effect of createEffects()) {
      this.effects.set(effect.id, effect)
      this.threeScene.add(effect.points)
    }

    this.resize()
    window.addEventListener('resize', this.resize)
  }

  private resize = (): void => {
    const width = window.innerWidth
    const height = window.innerHeight
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
  }

  /**
   * Points the scene at a new gesture result: activates the matching
   * effect (all others fade out) and sets where it should anchor.
   * `result.anchor` is in normalized camera coordinates; the video is
   * displayed mirrored, so x is flipped when mapping to world space.
   */
  setGesture(result: GestureResult): void {
    for (const effect of this.effects.values()) {
      effect.setActive(effect.id === result.name)
    }
    if (result.name === 'none') return

    const { halfWidth, halfHeight } = this.viewHalfExtents()
    this.anchorTarget.set(
      (0.5 - result.anchor.x) * 2 * halfWidth,
      (0.5 - result.anchor.y) * 2 * halfHeight,
      0,
    )
    if (!this.hasAnchorTarget) {
      this.anchorCurrent.copy(this.anchorTarget)
      this.hasAnchorTarget = true
    }
  }

  /** Starts the render loop. `tick(dt)` runs before each render. */
  start(tick?: (dt: number) => void): void {
    this.clock.start()
    const loop = (): void => {
      this.raf = requestAnimationFrame(loop)
      const dt = Math.min(this.clock.getDelta(), 0.05)
      this.elapsed += dt
      tick?.(dt)

      // Ease the anchor toward the hand so effects glide instead of jump.
      this.anchorCurrent.lerp(this.anchorTarget, Math.min(1, dt * 10))
      for (const effect of this.effects.values()) {
        effect.update(dt, this.elapsed, this.anchorCurrent)
      }
      this.renderer.render(this.threeScene, this.camera)
    }
    loop()
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.resize)
    for (const effect of this.effects.values()) effect.dispose()
    this.effects.clear()
    this.renderer.dispose()
  }

  /** Half-width/height of the view frustum at z=0, where effects live. */
  private viewHalfExtents(): { halfWidth: number; halfHeight: number } {
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) * CAMERA_Z
    return { halfHeight, halfWidth: halfHeight * this.camera.aspect }
  }
}
