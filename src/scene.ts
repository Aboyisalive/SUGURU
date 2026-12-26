import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { createTechniques, ParticlePool, type EffectContext, type ParticleEffect } from './effects'
import { dampGlowStrength } from './effects/glow'
import { TRANSITION_SECONDS } from './effects/transition'
import { AmbientBackdrop } from './effects/ambientBackdrop'
import {
  BLOOM_RADIUS,
  BLOOM_THRESHOLD,
  FramePacer,
  bloomSize,
  bloomStrengthFor,
  cappedPixelRatio,
} from './perf'
import { TECHNIQUES } from './techniques/registry'
import type { TechniqueId } from './techniques/types'

const CAMERA_Z = 14
const CAMERA_FOV = 58

// Half-resolution bloom tuning lives in perf.ts (per-technique strength
// scaling: near-off for Convergence/idle, full for Blue/Red/Purple).

/**
 * Three.js scene on a full black canvas.
 *
 * Owns the single shared ParticlePool + technique effects. The active
 * technique writes pool targets each frame; the pool eases the rendered
 * particles toward them, so techniques morph out of (and back into) the
 * idle starfield. The caller-supplied `tick` runs before each render
 * (camera/tracking/gesture work happens there).
 *
 * Render performance (src/perf.ts): devicePixelRatio capped at 1.5,
 * bloom at half the drawing-buffer resolution, and a deliberate 60fps
 * frame-pacing cap — rAF keeps running, but frames render at most
 * 60/s even on 120Hz displays, so local matches deployed everywhere.
 */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer
  private readonly composer: EffectComposer
  private readonly bloomPass: UnrealBloomPass
  private readonly pixelRatio: number
  private readonly pacer = new FramePacer()
  private readonly threeScene = new THREE.Scene()
  private readonly camera: THREE.PerspectiveCamera
  private readonly pool: ParticlePool
  private readonly techniques: Map<TechniqueId, ParticleEffect>
  private readonly backdrop = new AmbientBackdrop()
  private readonly clock = new THREE.Clock()
  private raf = 0
  private elapsed = 0

  private reducedMotion = false
  private readonly reducedMotionQuery: MediaQueryList | null
  private readonly onReducedMotionChange = (e: MediaQueryListEvent): void => {
    this.reducedMotion = e.matches
  }

  /** Reused per-frame effect context — no allocation in the render loop. */
  private readonly effectCtx: EffectContext = {
    age: 0,
    halfWidth: 1,
    halfHeight: 1,
    slashPath: null,
    slashAge: 0,
    reducedMotion: false,
    cameraZ: CAMERA_Z,
  }

  /** Damped ambience level: 1 at idle, ~0.1 while a technique owns the pool. */
  private ambienceLevel = 1
  /** Parallax target (normalized -1..1) from hand position, else pointer. */
  private parallaxTargetX = 0
  private parallaxTargetY = 0
  private parallaxX = 0
  private parallaxY = 0

  private active: ParticleEffect
  private activeAge = 0
  /** Live (damped) glow strength, eased toward the active technique's target. */
  private glowStrength = TECHNIQUES.idle.glowStrength
  /** Live (damped) bloom strength, eased toward the active technique's scale. */
  private bloomStrength = bloomStrengthFor('idle')
  /** Live (damped) point size/hardness, eased toward the active technique's registry values. */
  private pointSize = TECHNIQUES.idle.pointSize
  private hardEdge = TECHNIQUES.idle.hardEdge

  /** Getsuga slash path in world coords, fed to the active technique. */
  private slashPath: ReadonlyArray<{ x: number; y: number }> | null = null
  private slashAge = 0

  constructor(canvas: HTMLCanvasElement) {
    this.pixelRatio = cappedPixelRatio(window.devicePixelRatio)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.setClearColor(0x000000, 1) // full black canvas

    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 100)
    this.camera.position.z = CAMERA_Z

    this.pool = new ParticlePool()
    this.threeScene.add(this.pool.points)
    this.threeScene.add(this.backdrop.group)
    this.techniques = createTechniques(this.pool)

    // Post chain: scene -> half-resolution bloom -> output. OutputPass
    // owns the final sRGB conversion (no tone mapping is set, matching
    // the previous direct render). resize() sizes everything; the
    // bloom pass is re-sized to half the drawing buffer after the
    // composer, which would otherwise reset it to full size.
    this.composer = new EffectComposer(this.renderer)
    this.composer.setPixelRatio(this.pixelRatio)
    this.composer.addPass(new RenderPass(this.threeScene, this.camera))
    const bloom = bloomSize(window.innerWidth, window.innerHeight, this.pixelRatio)
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(bloom.width, bloom.height),
      bloomStrengthFor('idle'),
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    )
    this.composer.addPass(this.bloomPass)
    this.composer.addPass(new OutputPass())

    this.reducedMotionQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null
    this.reducedMotion = this.reducedMotionQuery?.matches ?? false
    this.reducedMotionQuery?.addEventListener?.('change', this.onReducedMotionChange)
    this.active = this.techniques.get('idle')!

    this.resize()
    window.addEventListener('resize', this.resize)
  }

  /** Half-extents of the view at z=0, kept current by resize(). */
  private halfWidth = 1
  private halfHeight = 1

  private resize = (): void => {
    const width = window.innerWidth
    const height = window.innerHeight
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
    this.composer.setSize(width, height)
    // Half-resolution bloom: composer.setSize just sized every pass to
    // the full drawing buffer, so shrink the bloom pass back to half
    // (its internal mip chain then starts at a quarter — see perf.ts).
    const bloom = bloomSize(width, height, this.pixelRatio)
    this.bloomPass.setSize(bloom.width, bloom.height)
    this.halfHeight = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) * CAMERA_Z
    this.halfWidth = this.halfHeight * this.camera.aspect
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
      // Timed morph from whatever is on screen now to the new technique's
      // targets (~750ms eased, staggered per particle). Reduced motion
      // gets a short 150ms fade instead of the full sweep.
      this.pool.beginTransition(this.reducedMotion ? 0.15 : TRANSITION_SECONDS)
    } else if (slashPath) {
      // Re-triggered Getsuga: morph smoothly onto the new crescent too.
      this.pool.beginTransition(this.reducedMotion ? 0.15 : TRANSITION_SECONDS)
    }
  }

  /**
   * Maps a normalized camera-space path (e.g. tracked fingertip motion)
   * into world coordinates on the z=0 plane, mirroring x to match the
   * mirrored webcam view. Returns a fresh array (gesture events are rare).
   */
  slashPathToWorld(points: ReadonlyArray<{ x: number; y: number }>): Array<{ x: number; y: number }> {
    return points.map((p) => ({
      x: (0.5 - p.x) * 2 * this.halfWidth,
      y: (0.5 - p.y) * 2 * this.halfHeight,
    }))
  }

  /**
   * Parallax target in normalized units (-1..1): hand position when a
   * hand is tracked (fed from main), otherwise the pointer. The scene
   * damps toward it and combines it with a gentle autonomous sway, so
   * the camera drifts a little even with no input. Pure scalars — the
   * caller can invoke this every frame without allocating.
   */
  setParallaxTarget(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    this.parallaxTargetX = Math.min(1, Math.max(-1, x))
    this.parallaxTargetY = Math.min(1, Math.max(-1, y))
  }

  /**
   * Starts the render loop. `tick(dt)` runs before each RENDERED frame.
   * Deliberate 60fps pacing cap (FramePacer): rAF fires at the display
   * rate, but tick+render run at most 60/s — on a 120Hz display every
   * other rAF is skipped, so the experience matches a 60Hz panel and
   * the deployed build. dt is the real time between rendered frames.
   */
  start(tick?: (dt: number) => void): void {
    this.clock.start()
    const loop = (nowMs: number): void => {
      this.raf = requestAnimationFrame(loop)
      if (!this.pacer.shouldRender(nowMs)) return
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

      const halfWidth = this.halfWidth
      const halfHeight = this.halfHeight
      const ctx = this.effectCtx
      ctx.age = this.activeAge
      ctx.halfWidth = halfWidth
      ctx.halfHeight = halfHeight
      ctx.slashPath = this.slashPath
      ctx.slashAge = this.slashAge
      ctx.reducedMotion = this.reducedMotion
      ctx.cameraZ = CAMERA_Z
      this.active.update(dt, this.elapsed, ctx)
      // Per-technique glow: ease the live strength toward the active
      // technique's target so brightness/size never pop on a switch.
      this.glowStrength = dampGlowStrength(this.glowStrength, TECHNIQUES[this.active.id].glowStrength, dt)
      this.pool.setGlowStrength(this.glowStrength)
      // Point style (size + sprite hardness) damps the same way, so
      // sharp star points ease into/out of the soft-sprite techniques
      // and back — no pop.
      this.pointSize = dampGlowStrength(this.pointSize, TECHNIQUES[this.active.id].pointSize, dt)
      this.hardEdge = dampGlowStrength(this.hardEdge, TECHNIQUES[this.active.id].hardEdge, dt)
      this.pool.setPointStyle(this.pointSize, this.hardEdge)
      // Bloom strength damps per technique too: Convergence/idle stay
      // near-unbloomed (tiny point / confirmed starfield), dense forms
      // get the full halo. No pop on switches.
      this.bloomStrength = dampGlowStrength(this.bloomStrength, bloomStrengthFor(this.active.id), dt)
      this.bloomPass.strength = this.bloomStrength
      // Idle ambience (nebula/shooting star/sway) fades down under a
      // technique so it never competes with the effect.
      const ambienceTarget = this.active.id === 'idle' ? 1 : 0.1
      this.ambienceLevel = dampGlowStrength(this.ambienceLevel, ambienceTarget, dt, 2.5)
      this.backdrop.update(this.elapsed, halfWidth, halfHeight, CAMERA_Z, this.ambienceLevel, this.reducedMotion)
      this.updateCamera(dt)
      const rate = this.active.id === 'idle' ? 1.6 : 4.5
      this.pool.update(dt, rate)
      this.composer.render()
    }
    this.raf = requestAnimationFrame(loop)
  }

  /**
   * Gentle camera life: a slow autonomous sway plus a damped offset
   * toward the parallax target (hand, else pointer). Amplitude is
   * small, scales down under a technique, and is zero under reduced
   * motion (camera parked at the default position).
   */
  private updateCamera(dt: number): void {
    const k = 1 - Math.exp(-dt * 2.2)
    this.parallaxX += (this.parallaxTargetX - this.parallaxX) * k
    this.parallaxY += (this.parallaxTargetY - this.parallaxY) * k
    if (this.reducedMotion) {
      this.camera.position.set(0, 0, CAMERA_Z)
      this.camera.lookAt(0, 0, 0)
      return
    }
    const swayAmp = 0.25 + 0.75 * this.ambienceLevel
    const autoX = (Math.sin(this.elapsed * 0.11) * 0.22 + Math.sin(this.elapsed * 0.043 + 1.7) * 0.14) * swayAmp
    const autoY = (Math.cos(this.elapsed * 0.09) * 0.16 + Math.sin(this.elapsed * 0.037 + 0.6) * 0.1) * swayAmp
    this.camera.position.set(
      autoX + this.parallaxX * 0.55 * swayAmp,
      autoY + this.parallaxY * 0.38 * swayAmp,
      CAMERA_Z,
    )
    this.camera.lookAt(0, 0, 0)
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.resize)
    this.reducedMotionQuery?.removeEventListener?.('change', this.onReducedMotionChange)
    for (const effect of this.techniques.values()) effect.dispose()
    this.techniques.clear()
    this.backdrop.dispose()
    this.pool.dispose()
    this.bloomPass.dispose()
    this.composer.dispose()
    this.renderer.dispose()
  }
}
