import * as THREE from 'three'
import { BASE_PARTICLE_SIZE, glowMaterialState, type GlowMaterialState } from './glow'

/** Soft round sprite so points look like glowing motes, not squares. */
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

  constructor(count = 14000) {
    this.count = count
    this.positions = new Float32Array(count * 3)
    this.colors = new Float32Array(count * 3)
    this.targetPositions = new Float32Array(count * 3)
    this.targetColors = new Float32Array(count * 3)
    this.seeds = new Float32Array(count)
    this.starHome = new Float32Array(count * 3)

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

    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3))
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3))

    this.material = new THREE.PointsMaterial({
      size: BASE_PARTICLE_SIZE,
      map: spriteTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.95, // == glowMaterialState(1); setGlowStrength drives it from there
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    })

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
   * Drives the material's size/opacity/colour multiplier from a glow
   * strength (the bloom-equivalent; see glow.ts). The scene damps the
   * strength value itself, so this just applies the current frame's
   * value — no allocation, no popping.
   */
  setGlowStrength(strength: number): void {
    const s = glowMaterialState(strength, this.glowScratch)
    this.material.size = s.size
    this.material.opacity = s.opacity
    this.material.color.setScalar(s.colorScale)
  }

  /**
   * Eases live buffers toward targets. `rate` is the morph responsiveness
   * (higher = snappier convergence, lower = dreamier drift).
   */
  update(dt: number, rate = 4): void {
    const k = 1 - Math.exp(-dt * rate)
    const { positions, targetPositions, colors, targetColors } = this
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
