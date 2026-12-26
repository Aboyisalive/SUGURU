import * as THREE from 'three'
import { createTechniques, ParticlePool, type EffectContext, type ParticleEffect } from './effects'
import { dampGlowStrength } from './effects/glow'
import { TECHNIQUES } from './techniques/registry'
import type { TechniqueId } from './techniques/types'

const CAMERA_Z = 14
const CAMERA_FOV = 58

/**
 * Three.js scene on a full black canvas.
 *
 * Owns the single shared ParticlePool + technique effects. The active
 * technique writes pool targets each frame; the pool eases the rendered
 * particles toward them, so techniques morph out of (and back into) the
 * idle starfield. The caller-supplied `tick` runs before each render
 * (camera/tracking/gesture work happens there).
 */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer
  private readonly threeScene = new THREE.Scene()
  private readonly camera: THREE.PerspectiveCamera
  private readonly pool: ParticlePool
  private readonly techniques: Map<TechniqueId, ParticleEffect>
  private readonly clock = new THREE.Clock()
  private raf = 0
  private elapsed = 0

  private active: ParticleEffect
  private activeAge = 0
  /** Live (damped) glow strength, eased toward the active technique's target. */
  private glowStrength = TECHNIQUES.idle.glowStrength

  /** Getsuga slash path in world coords, fed to the active technique. */
  private slashPath: ReadonlyArray<{ x: number; y: number }> | null = null
  private slashAge = 0

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x000000, 1) // full black canvas

    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 100)
    this.camera.position.z = CAMERA_Z

    this.pool = new ParticlePool()
    this.threeScene.add(this.pool.points)
    this.techniques = createTechniques(this.pool)
    this.active = this.techniques.get('idle')!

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

  get currentTechnique(): TechniqueId {
    return this.active.id
  }

  /**
   * Switches to a technique (no-op if already active, unless a new slash
   * path is supplied for Getsuga). Unknown ids fall back to idle.
   */
  setTechnique(id: TechniqueId, slashPath?: ReadonlyArray<{ x: number; y: number }>): void {
    if (slashPath) {
      this.slashPath = slashPath
      this.slashAge = 0
    }
    if (id === this.active.id && !slashPath) return
    const next = this.techniques.get(id) ?? this.techniques.get('idle')!
    if (next !== this.active) {
      this.active = next
      this.activeAge = 0
      next.init(this.pool)
      if (id !== 'getsuga') this.slashPath = null
    }
  }

  /**
   * Maps a normalized camera-space path (e.g. tracked fingertip motion)
   * into world coordinates on the z=0 plane, mirroring x to match the
   * mirrored webcam view. Returns a fresh array (gesture events are rare).
   */
  slashPathToWorld(points: ReadonlyArray<{ x: number; y: number }>): Array<{ x: number; y: number }> {
    const { halfWidth, halfHeight } = this.viewHalfExtents()
    return points.map((p) => ({
      x: (0.5 - p.x) * 2 * halfWidth,
      y: (0.5 - p.y) * 2 * halfHeight,
    }))
  }

  /** Starts the render loop. `tick(dt)` runs before each render. */
  start(tick?: (dt: number) => void): void {
    this.clock.start()
    const loop = (): void => {
      this.raf = requestAnimationFrame(loop)
      const dt = Math.min(this.clock.getDelta(), 0.05)
      this.elapsed += dt
      this.activeAge += dt
      this.slashAge += dt
      tick?.(dt)

      // One-shot techniques (Purple, Getsuga) return to idle on their own.
      const duration = TECHNIQUES[this.active.id].durationSeconds
      if (duration !== undefined && this.activeAge >= duration) {
        this.setTechnique('idle')
      }

      const { halfWidth, halfHeight } = this.viewHalfExtents()
      const ctx: EffectContext = {
        age: this.activeAge,
        halfWidth,
        halfHeight,
        slashPath: this.slashPath,
        slashAge: this.slashAge,
      }
      this.active.update(dt, this.elapsed, ctx)
      // Per-technique glow: ease the live strength toward the active
      // technique's target so brightness/size never pop on a switch.
      this.glowStrength = dampGlowStrength(this.glowStrength, TECHNIQUES[this.active.id].glowStrength, dt)
      this.pool.setGlowStrength(this.glowStrength)
      const rate = this.active.id === 'idle' ? 1.6 : 4.5
      this.pool.update(dt, rate)
      this.renderer.render(this.threeScene, this.camera)
    }
    loop()
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.resize)
    for (const effect of this.techniques.values()) effect.dispose()
    this.techniques.clear()
    this.pool.dispose()
    this.renderer.dispose()
  }

  /** Half-width/height of the view frustum at z=0, where effects live. */
  private viewHalfExtents(): { halfWidth: number; halfHeight: number } {
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) * CAMERA_Z
    return { halfHeight, halfWidth: halfHeight * this.camera.aspect }
  }
}
