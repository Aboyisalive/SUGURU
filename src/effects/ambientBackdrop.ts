import * as THREE from 'three'
import { spriteTexture } from './pool'
import { shootingStarPose, wrapToRange, type ShootingStarPose } from './idleLayers'

const NEBULA_COUNT = 48
const SHOOTING_TRAIL = 26
/** Faint indigo/teal/violet tints (multiplied by material opacity). */
const NEBULA_TINTS: ReadonlyArray<readonly [number, number, number]> = [
  [0.3, 0.38, 0.95],
  [0.12, 0.6, 0.72],
  [0.52, 0.28, 0.88],
  [0.2, 0.3, 0.75],
]

/**
 * Secondary ambient backdrop behind the shared particle pool: very
 * faint coloured nebula motes plus an occasional subtle shooting
 * star. Deliberately understated — the idle pool's own particle
 * motion is the show; this only adds depth haze behind it.
 *
 * Separate from the pool on purpose — techniques morph the pool, so
 * this layer's `level` (1 at idle, damped toward ~0.1 under a
 * technique) fades it away instead of competing with the effect.
 * All buffers are preallocated; update() writes scalars into them and
 * takes no context object, so the render loop allocates nothing here.
 * Under reduced motion the nebula is pinned still and no shooting
 * star spawns.
 */
export class AmbientBackdrop {
  readonly group = new THREE.Group()

  private readonly nebulaGeometry = new THREE.BufferGeometry()
  private readonly nebulaMaterial: THREE.PointsMaterial
  private readonly nebulaPositions = new Float32Array(NEBULA_COUNT * 3)
  /** Normalized home positions (-1..1) + z + drift speed + phase per mote. */
  private readonly nebulaBase = new Float32Array(NEBULA_COUNT * 4)

  private readonly shootingGeometry = new THREE.BufferGeometry()
  private readonly shootingMaterial: THREE.PointsMaterial
  private readonly shootingPositions = new Float32Array(SHOOTING_TRAIL * 3)
  private readonly shootingColors = new Float32Array(SHOOTING_TRAIL * 3)
  private readonly shootingPose: ShootingStarPose = { active: false, x: 0, y: 0, dx: 0, dy: 0, intensity: 0 }

  constructor() {
    // --- Nebula motes: large, very faint, deep behind everything. ---
    const colors = new Float32Array(NEBULA_COUNT * 3)
    for (let i = 0; i < NEBULA_COUNT; i++) {
      const i3 = i * 3
      const i4 = i * 4
      this.nebulaBase[i4] = Math.random() * 2 - 1
      this.nebulaBase[i4 + 1] = Math.random() * 2 - 1
      this.nebulaBase[i4 + 2] = -14 + Math.random() * 9 // z: -14..-5
      this.nebulaBase[i4 + 3] = Math.random() // phase / drift jitter
      const tint = NEBULA_TINTS[i % NEBULA_TINTS.length]
      const dim = 0.18 + Math.random() * 0.18
      colors[i3] = tint[0] * dim
      colors[i3 + 1] = tint[1] * dim
      colors[i3 + 2] = tint[2] * dim
    }
    this.nebulaGeometry.setAttribute('position', new THREE.BufferAttribute(this.nebulaPositions, 3))
    this.nebulaGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    this.nebulaMaterial = new THREE.PointsMaterial({
      size: 13,
      map: spriteTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.035,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    })
    const nebulaPoints = new THREE.Points(this.nebulaGeometry, this.nebulaMaterial)
    nebulaPoints.frustumCulled = false
    this.group.add(nebulaPoints)

    // --- Shooting star: one pooled trail of points, reused every pass. ---
    this.shootingGeometry.setAttribute('position', new THREE.BufferAttribute(this.shootingPositions, 3))
    this.shootingGeometry.setAttribute('color', new THREE.BufferAttribute(this.shootingColors, 3))
    this.shootingMaterial = new THREE.PointsMaterial({
      size: 0.14,
      map: spriteTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    })
    const shootingPoints = new THREE.Points(this.shootingGeometry, this.shootingMaterial)
    shootingPoints.frustumCulled = false
    this.group.add(shootingPoints)
  }

  /**
   * `level` is the scene's damped ambience level (1 idle → ~0.1 under a
   * technique). Scalar args only — no per-frame allocation.
   */
  update(elapsed: number, halfWidth: number, halfHeight: number, cameraZ: number, level: number, reducedMotion: boolean): void {
    const t = reducedMotion ? 0 : elapsed
    const wrapX = halfWidth * 1.4
    const wrapY = halfHeight * 1.3
    const pos = this.nebulaPositions
    for (let i = 0; i < NEBULA_COUNT; i++) {
      const i3 = i * 3
      const i4 = i * 4
      const phase = this.nebulaBase[i4 + 3]
      const drift = 0.02 + phase * 0.03
      const z = this.nebulaBase[i4 + 2]
      // Depth-scale like the star layers so motes cover the full frame.
      const depthScale = (cameraZ - z) / cameraZ
      pos[i3] = wrapToRange(this.nebulaBase[i4] * halfWidth * depthScale + t * drift, wrapX * depthScale)
      pos[i3 + 1] = wrapToRange(
        this.nebulaBase[i4 + 1] * halfHeight * depthScale + t * drift * 0.4 + (reducedMotion ? 0 : Math.sin(elapsed * 0.016 + phase * 20) * 0.25) * depthScale,
        wrapY * depthScale,
      )
      pos[i3 + 2] = z
    }
    this.nebulaGeometry.attributes.position!.needsUpdate = true
    this.nebulaMaterial.opacity = 0.035 * level

    const pose = shootingStarPose(elapsed, halfWidth, halfHeight, this.shootingPose)
    const visible = pose.active && !reducedMotion
    const intensity = visible ? pose.intensity * level * 0.7 : 0
    for (let j = 0; j < SHOOTING_TRAIL; j++) {
      const j3 = j * 3
      const behind = j * 0.09
      const fade = 1 - j / SHOOTING_TRAIL
      this.shootingPositions[j3] = pose.x - pose.dx * behind
      this.shootingPositions[j3 + 1] = pose.y - pose.dy * behind
      this.shootingPositions[j3 + 2] = 2
      const b = intensity * fade * fade
      this.shootingColors[j3] = b * 0.75
      this.shootingColors[j3 + 1] = b * 0.85
      this.shootingColors[j3 + 2] = b
    }
    this.shootingGeometry.attributes.position!.needsUpdate = true
    this.shootingGeometry.attributes.color!.needsUpdate = true
    this.shootingMaterial.opacity = 0.8 * level
  }

  dispose(): void {
    this.nebulaGeometry.dispose()
    this.nebulaMaterial.dispose()
    this.shootingGeometry.dispose()
    this.shootingMaterial.dispose()
  }
}
