import * as THREE from 'three'
import { IDLE_STAR_SIZE, MAX_POINT_SIZE_PX, glowMaterialState, type GlowMaterialState } from './glow'
import { clamp01, dampFactor, morphWeight, TRANSITION_SECONDS } from './transition'
import { cappedPixelRatio } from '../perf'

/**
 * Soft round sprite so points look like glowing motes, not squares.
 * Still used directly by the ambient backdrop (nebula/shooting star);
 * the pool blends this gradient with a procedural hard disc in its
 * shader (see ParticlePool), so the soft-sprite techniques (domains,
 * Getsuga, stubs) keep the gradient while idle and the sharp-point
 * techniques (Blue/Red/Purple/Blue+Red/Converge) sharpen it into stars.
 */
let sharedSprite: THREE.Texture | null = null
export function spriteTexture(): THREE.Texture {
  if (sharedSprite) return sharedSprite
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.35, 'rgba(255,255,255,0.6)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  sharedSprite = new THREE.CanvasTexture(canvas)
  return sharedSprite
}

/**
 * The one shared particle pool for the whole app.
 *
 * A single THREE.Points with preallocated buffers. The idle starfield
 * lives here; each technique takes over by writing per-particle *target*
 * positions/colours every frame, and the pool eases the live buffers
 * toward those targets — so switching techniques morphs the same
 * particles instead of swapping systems. Nothing is allocated per frame.
 */
export class ParticlePool {
  readonly points: THREE.Points
  readonly count: number

  /** Live buffers (rendered). */
  readonly positions: Float32Array
  /** Live colours (rendered). */
  readonly colors: Float32Array
  /** Where techniques want particles to be; eased toward each frame. */
  readonly targetPositions: Float32Array
  readonly targetColors: Float32Array
  /** Per-particle random phase (0..1) + starfield home position (unit space). */
  readonly seeds: Float32Array
  readonly starHome: Float32Array

  private readonly geometry: THREE.BufferGeometry
  private readonly material: THREE.PointsMaterial
  /** Reused scratch for glow mapping — setGlowStrength allocates nothing. */
  private readonly glowScratch: GlowMaterialState = { size: 0, opacity: 0, colorScale: 0 }
  /**
   * Shader uniforms injected via onBeforeCompile (shared objects, so
   * setPointStyle updates stay live before/after first compile):
   * uHardEdge blends the soft sprite gradient into a hard-edged star
   * disc; uMaxPointSize caps gl_PointSize in device pixels.
   */
  private readonly pointUniforms = {
    uHardEdge: { value: 1 },
    uMaxPointSize: {
      value:
        MAX_POINT_SIZE_PX *
        (typeof window !== 'undefined' ? cappedPixelRatio(window.devicePixelRatio) : 1),
    },
  }

  /** Snapshot of live buffers at a technique switch (morph start). */
  private readonly fromPositions: Float32Array
  private readonly fromColors: Float32Array
  private transitionAge = TRANSITION_SECONDS
  private transitionDuration = 0

  constructor(count = 14000) {
    this.count = count
    this.positions = new Float32Array(count * 3)
    this.colors = new Float32Array(count * 3)
    this.targetPositions = new Float32Array(count * 3)
    this.targetColors = new Float32Array(count * 3)
    this.seeds = new Float32Array(count)
    this.starHome = new Float32Array(count * 3)
    this.fromPositions = new Float32Array(count * 3)
    this.fromColors = new Float32Array(count * 3)

    for (let i = 0; i < count; i++) {
      this.seeds[i] = Math.random()
      // Unit-space starfield home (-1..1 x/y, spread z); the idle effect
      // scales it to the current view each frame.
      this.starHome.set(
        [(Math.random() * 2 - 1) * 1.3, (Math.random() * 2 - 1) * 1.15, (Math.random() - 0.5) * 10],
        i * 3,
      )
      this.targetPositions.set([this.starHome[i * 3], this.starHome[i * 3 + 1] * 7, this.starHome[i * 3 + 2]], i * 3)
      this.positions.set([this.targetPositions[i * 3], this.targetPositions[i * 3 + 1], this.targetPositions[i * 3 + 2]], i * 3)
    }

    // Per-particle point-size multiplier (0.7..1.3 from the stable seed):
    // varied star sizes at idle, mild grain in dense forms.
    const pointSizes = new Float32Array(count)
    for (let i = 0; i < count; i++) pointSizes[i] = 0.7 + this.seeds[i] * 0.6

    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3))
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3))
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(pointSizes, 1))

    this.material = new THREE.PointsMaterial({
      size: IDLE_STAR_SIZE,
      map: spriteTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.95, // == glowMaterialState(1); setGlowStrength drives it from there
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    })
    // Star-sharp ↔ soft-glow sprite blend + per-particle size + point cap,
    // injected into the built-in Points shader so the pool keeps Three's
    // size-attenuation scale handling. uHardEdge=0 reproduces the original
    // soft gradient exactly (domains/Getsuga/stubs); =1 is a hard-edged
    // disc (idle stars and the sharp Blue/Red/Purple/Blue+Red/Converge
    // states). The scene damps both size and hardness per technique.
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.pointUniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aSize;\nuniform float uMaxPointSize;')
        .replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;')
        .replace(
          '#include <worldpos_vertex>',
          'gl_PointSize = clamp(gl_PointSize, 1.0, uMaxPointSize);\n#include <worldpos_vertex>',
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uHardEdge;')
        .replace(
          '#include <map_particle_fragment>',
          [
            '#ifdef USE_MAP',
            'vec2 spCoord = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y);',
            'float spSoft = texture2D(map, spCoord).a;',
            'float spDist = length(gl_PointCoord - vec2(0.5)) * 2.0;',
            'float spHard = 1.0 - smoothstep(0.55, 0.72, spDist);',
            'diffuseColor.a *= mix(spSoft, spHard, uHardEdge);',
            '#endif',
          ].join('\n'),
        )
    }
    this.material.customProgramCacheKey = () => 'suguru-shared-points-v1'

    this.points = new THREE.Points(this.geometry, this.material)
    this.points.frustumCulled = false
  }

  /** Technique write API: set particle i's target position + colour. */
  setTarget(i: number, x: number, y: number, z: number, r: number, g: number, b: number): void {
    const i3 = i * 3
    this.targetPositions[i3] = x
    this.targetPositions[i3 + 1] = y
    this.targetPositions[i3 + 2] = z
    this.targetColors[i3] = r
    this.targetColors[i3 + 1] = g
    this.targetColors[i3 + 2] = b
  }

  /**
   * Drives the material's opacity/colour multiplier from a glow strength
   * (the bloom-equivalent; see glow.ts). Point size/hardness are driven
   * separately by setPointStyle (per-technique registry values, damped
   * in the scene), so idle and the sharp-point techniques can be tiny
   * sharp stars while the domains/Getsuga/stubs stay large soft sprites.
   * The scene damps the strength value itself, so
   * this just applies the current frame's value — no allocation, no
   * popping.
   */
  setGlowStrength(strength: number): void {
    const s = glowMaterialState(strength, this.glowScratch)
    this.material.opacity = s.opacity
    this.material.color.setScalar(s.colorScale)
  }

  /**
   * Applies the current (already damped) point size + sprite hardness:
   * size in world units (material.size, per-particle aSize and
   * sizeAttenuation do the rest, capped in-shader), hardness 0..1
   * (0 soft gradient sprite, 1 hard-edged star disc).
   */
  setPointStyle(size: number, hardEdge: number): void {
    this.material.size = size
    this.pointUniforms.uHardEdge.value = clamp01(hardEdge)
  }

  /**
   * Starts a timed morph: snapshot the live buffers so the next update()
   * calls can blend from exactly what is on screen to the new technique's
   * (moving) targets over `durationSeconds`, per particle (staggered,
   * eased — see transition.ts). Called on every technique switch, so a
   * switch mid-morph simply re-snapshots the current frame. Duration 0
   * disables the morph (damping still applies) — the reduced-motion path.
   * Copies preallocated buffers only; nothing is allocated.
   */
  beginTransition(durationSeconds: number = TRANSITION_SECONDS): void {
    this.fromPositions.set(this.positions)
    this.fromColors.set(this.colors)
    this.transitionAge = 0
    this.transitionDuration = durationSeconds > 0 ? durationSeconds : 0
  }

  /**
   * Eases live buffers toward targets. During a morph window (see
   * beginTransition) each particle is placed at its eased blend between
   * the snapshot and the current target; afterwards the live buffers damp
   * exponentially toward targets at `rate` (higher = snappier, lower =
   * dreamier drift). Zero allocation either way.
   */
  update(dt: number, rate = 4): void {
    const { positions, targetPositions, colors, targetColors, fromPositions, fromColors, seeds } = this

    if (this.transitionDuration > 0 && this.transitionAge < this.transitionDuration) {
      if (dt > 0) this.transitionAge += dt
      const age = this.transitionAge
      const duration = this.transitionDuration
      for (let i = 0; i < this.count; i++) {
        const w = morphWeight(age, seeds[i], duration)
        if (w <= 0) continue // still at the snapshot (== live at switch time)
        const i3 = i * 3
        if (w >= 1) {
          positions[i3] = targetPositions[i3]
          positions[i3 + 1] = targetPositions[i3 + 1]
          positions[i3 + 2] = targetPositions[i3 + 2]
          colors[i3] = targetColors[i3]
          colors[i3 + 1] = targetColors[i3 + 1]
          colors[i3 + 2] = targetColors[i3 + 2]
        } else {
          positions[i3] = fromPositions[i3] + (targetPositions[i3] - fromPositions[i3]) * w
          positions[i3 + 1] = fromPositions[i3 + 1] + (targetPositions[i3 + 1] - fromPositions[i3 + 1]) * w
          positions[i3 + 2] = fromPositions[i3 + 2] + (targetPositions[i3 + 2] - fromPositions[i3 + 2]) * w
          colors[i3] = fromColors[i3] + (targetColors[i3] - fromColors[i3]) * w
          colors[i3 + 1] = fromColors[i3 + 1] + (targetColors[i3 + 1] - fromColors[i3 + 1]) * w
          colors[i3 + 2] = fromColors[i3 + 2] + (targetColors[i3 + 2] - fromColors[i3 + 2]) * w
        }
      }
      this.geometry.attributes.position!.needsUpdate = true
      this.geometry.attributes.color!.needsUpdate = true
      return
    }

    const k = dampFactor(dt, rate)
    const n = this.count * 3
    for (let i = 0; i < n; i++) {
      positions[i] += (targetPositions[i] - positions[i]) * k
      colors[i] += (targetColors[i] - colors[i]) * k
    }
    this.geometry.attributes.position!.needsUpdate = true
    this.geometry.attributes.color!.needsUpdate = true
  }

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}
