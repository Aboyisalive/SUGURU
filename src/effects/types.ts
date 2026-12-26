import * as THREE from 'three'
import type { GestureName } from '../gestures'

/** Gesture names that have a particle effect ('none' has none). */
export type EffectId = Exclude<GestureName, 'none'>

/**
 * Common interface for particle effects. Effects are created once, pooled
 * by the scene, and toggled active/inactive by gesture — never created or
 * destroyed per frame. Buffers are preallocated; update() only writes into
 * the existing Float32Arrays.
 *
 * To add an effect: implement this interface (usually by extending
 * BaseParticleEffect), then register it in src/effects/index.ts.
 */
export interface ParticleEffect {
  readonly id: EffectId
  readonly label: string
  readonly points: THREE.Points
  /** Fade this effect in/out. Inactive effects are hidden once faded. */
  setActive(active: boolean): void
  /**
   * Advances the animation. `anchor` is the world-space position the effect
   * is centred on (derived from the hand by the scene). Allocation-free.
   */
  update(dt: number, elapsed: number, anchor: THREE.Vector3): void
  dispose(): void
}

/** Soft round sprite so points look like glowing motes, not squares. */
let sharedSprite: THREE.Texture | null = null
function spriteTexture(): THREE.Texture {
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

export interface ParticleSeed {
  x: number
  y: number
  z: number
  r: number
  g: number
  b: number
  seed: number
}

/**
 * Base class handling buffer/geometry/material setup, activation fades and
 * per-particle data. Subclasses define a static particle pattern via
 * `fillParticle` and per-frame motion via `animateParticle`.
 */
export abstract class BaseParticleEffect implements ParticleEffect {
  abstract readonly id: EffectId
  abstract readonly label: string

  readonly points: THREE.Points

  /** Current positions (written every frame) and the static target pattern. */
  protected readonly positions: Float32Array
  protected readonly basePositions: Float32Array
  /** Per-particle random phase, 0..1. */
  protected readonly seeds: Float32Array
  protected readonly count: number

  private readonly geometry: THREE.BufferGeometry
  private readonly material: THREE.PointsMaterial
  private active = false
  protected activity = 0 // eased 0 (off) .. 1 (fully on)

  protected constructor(
    count: number,
    options: { size: number; opacity: number },
    fillParticle: (i: number, out: ParticleSeed) => void,
  ) {
    this.count = count
    this.positions = new Float32Array(count * 3)
    this.basePositions = new Float32Array(count * 3)
    this.seeds = new Float32Array(count)
    const colors = new Float32Array(count * 3)

    const seed: ParticleSeed = { x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, seed: 0 }
    for (let i = 0; i < count; i++) {
      fillParticle(i, seed)
      this.basePositions.set([seed.x, seed.y, seed.z], i * 3)
      this.positions.set([seed.x, seed.y, seed.z], i * 3)
      colors.set([seed.r, seed.g, seed.b], i * 3)
      this.seeds[i] = seed.seed
    }

    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3))
    this.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))

    this.material = new THREE.PointsMaterial({
      size: options.size,
      map: spriteTexture(),
      vertexColors: true,
      transparent: true,
      opacity: options.opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    })

    this.points = new THREE.Points(this.geometry, this.material)
    this.points.visible = false
    this.points.frustumCulled = false
  }

  setActive(active: boolean): void {
    this.active = active
    if (active) this.points.visible = true
  }

  update(dt: number, elapsed: number, anchor: THREE.Vector3): void {
    const target = this.active ? 1 : 0
    this.activity += (target - this.activity) * Math.min(1, dt * 5)
    if (Math.abs(target - this.activity) < 0.003) this.activity = target

    this.points.visible = this.activity > 0.02
    if (!this.points.visible) return

    this.points.position.copy(anchor)
    this.animateParticle(elapsed)
    this.geometry.attributes.position!.needsUpdate = true
  }

  /** Writes `positions` from `basePositions`/`seeds` for time `elapsed`. */
  protected abstract animateParticle(elapsed: number): void

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}

/** Random point on a sphere shell of the given radius. */
export function randomOnShell(radius: number, out: ParticleSeed): void {
  const theta = Math.random() * Math.PI * 2
  const u = Math.random() * 2 - 1
  const ring = Math.sqrt(Math.max(0, 1 - u * u))
  out.x = radius * ring * Math.cos(theta)
  out.y = radius * ring * Math.sin(theta)
  out.z = radius * u
}
