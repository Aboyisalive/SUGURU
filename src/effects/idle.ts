import { BaseTechniqueEffect, type EffectContext } from './types'
import type { ParticlePool } from './pool'
import {
  IDLE_BOUND_X,
  IDLE_BOUND_Y,
  IDLE_LAYERS,
  IDLE_Z_MAX,
  IDLE_Z_MIN,
  depthBrightness,
  flowVelocity,
  idleLayerForIndex,
  idleStarTarget,
  isCentreClustered,
  wrapToRange,
  type FlowVelocity,
  type IdleStarTarget,
} from './idleLayers'

const Z_CENTRE = (IDLE_Z_MIN + IDLE_Z_MAX) / 2
const Z_HALF_RANGE = (IDLE_Z_MAX - IDLE_Z_MIN) / 2

/**
 * Idle state: the shared particle pool in free motion ("Cursed Energy"
 * at rest) — not a painted backdrop. Every particle owns a persistent
 * velocity (normalized screen space + world z) that relaxes each frame
 * toward a curl-like flow field (see idleLayers.ts) plus its own small
 * constant drift bias, so the field continuously swirls, shears, and
 * breathes in depth. Particles wrap at the normalized bounds, so the
 * motion is endless with no respawn pops. Speeds are ~25–50 px/s on a
 * desktop canvas: clearly alive within a second or two, still calm.
 *
 * Continuity both ways: on first activation the simulation is seeded
 * from the pool's home positions; on every later return from a
 * technique, init() marks a sync and the first update() adopts the
 * pool's *live* positions (wherever the technique left them) as the
 * simulation state — so particles flow out of the effect shape and
 * drift away, and flow back in the same way when a technique starts
 * (the pool eases live positions toward each technique's targets).
 *
 * Every particle renders at its own dispersed simulated position
 * (idleStarTarget) — there is NO centre accumulation in idle. The
 * earlier "core wanderers" knot at centre was removed: gathering to a
 * central point is the fist-clasp state's job, not idle's. Idle is a
 * sparse starfield: tiny hard-edged points (pool point style for the
 * idle registry entry) with per-particle brightness tiers + twinkle.
 *
 * Under reduced motion the simulation is parked: targets are the
 * static home field (no integration, constant brightness), and the
 * sim state is reset to home so motion resumes coherently if the
 * preference is lifted.
 */
export class IdleEffect extends BaseTechniqueEffect {
  readonly id = 'idle' as const
  readonly label = 'Cursed Energy'

  /** Simulated positions: [nx, ny, z] per particle (normalized x/y). */
  private readonly simPos = new Float32Array(this.count * 3)
  /** Persistent per-particle velocities: [vx, vy, vz] per particle. */
  private readonly simVel = new Float32Array(this.count * 3)
  /** Per-particle constant drift bias: [bx, by] (normalized units/sec). */
  private readonly bias = new Float32Array(this.count * 2)
  private readonly flow: FlowVelocity = { u: 0, v: 0 }
  /** Reused scratch for idleStarTarget — nothing allocated per frame. */
  private readonly starTarget: IdleStarTarget = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }
  private seeded = false
  private pendingSync = false
  private simTime = 0

  constructor(count: number) {
    super(count)
  }

  override init(pool: ParticlePool): void {
    super.init(pool)
    if (!this.seeded) {
      this.seedFromHome(pool)
      this.seeded = true
      this.pendingSync = false
    } else {
      // Returning from a technique: adopt live pool positions on the
      // next update (needs the view extents from ctx to normalize).
      this.pendingSync = true
    }
  }

  protected fillPattern(): void {
    // pattern[i*4..]: [homeZ, speedScale, phase, colourMix]
    for (let i = 0; i < this.pool.count; i++) {
      const layer = idleLayerForIndex(i)
      const def = IDLE_LAYERS[layer]
      const seed = this.seeds[i]
      const i4 = i * 4
      this.segment[i] = layer
      this.pattern[i4] = def.z + (seed - 0.5) * 2.5
      this.pattern[i4 + 1] = 0.7 + seed * 0.6
      this.pattern[i4 + 2] = seed * 40
      this.pattern[i4 + 3] = (seed * 13.73) % 1
      // Own drift bias: a per-particle heading with a gentle magnitude,
      // derived deterministically from the stable pool seed.
      const ang = seed * Math.PI * 2
      const mag = 0.008 + ((seed * 9.31) % 1) * 0.014
      this.bias[i * 2] = Math.cos(ang) * mag
      this.bias[i * 2 + 1] = Math.sin(ang) * mag
    }
  }

  /** First activation: spread the simulation over the home field. */
  private seedFromHome(pool: ParticlePool): void {
    for (let i = 0; i < pool.count; i++) {
      const i3 = i * 3
      const i2 = i * 2
      this.simPos[i3] = pool.starHome[i3]
      this.simPos[i3 + 1] = pool.starHome[i3 + 1]
      this.simPos[i3 + 2] = this.pattern[i * 4]
      this.simVel[i3] = this.bias[i2]
      this.simVel[i3 + 1] = this.bias[i2 + 1]
      this.simVel[i3 + 2] = (this.seeds[i] - 0.5) * 0.12
    }
  }

  /**
   * Adopt the pool's live positions (world units) as sim state,
   * normalized by the current view extents and each particle's depth.
   * Velocities persist — each particle keeps heading the way it was,
   * then the flow field bends it back in. No rendered pop: the first
   * targets written equal the live positions the pool is easing from.
   * Exception: a settled fist-convergence cluster (see
   * isCentreClustered) reseeds to the dispersed home field, so fist
   * release disperses through the morph instead of leaking from centre.
   */
  private syncFromPool(ctx: EffectContext): void {
    const { pool } = this
    const { halfWidth, halfHeight, cameraZ } = ctx
    const positions = pool.positions
    for (let i = 0; i < pool.count; i++) {
      const i3 = i * 3
      const z = wrapToRange(positions[i3 + 2] + Z_CENTRE, Z_HALF_RANGE) - Z_CENTRE
      const ds = Math.max((cameraZ - z) / cameraZ, 0.35)
      this.simPos[i3] = wrapToRange(positions[i3] / Math.max(halfWidth * ds, 1e-6), IDLE_BOUND_X)
      this.simPos[i3 + 1] = wrapToRange(positions[i3 + 1] / Math.max(halfHeight * ds, 1e-6), IDLE_BOUND_Y)
      this.simPos[i3 + 2] = z
    }
    // Fist release: live positions are a singular centre cluster.
    // Adopting them would strand a centre blob the flow can only leak
    // away slowly, so reseed the dispersed home field instead — the
    // pool morph then disperses the core out to the starfield.
    if (isCentreClustered(this.simPos, pool.count)) {
      this.seedFromHome(pool)
    }
  }

  update(dt: number, elapsed: number, ctx: EffectContext): void {
    if (ctx.reducedMotion) {
      this.updateReduced(ctx)
      return
    }
    if (this.pendingSync) {
      this.syncFromPool(ctx)
      this.pendingSync = false
    }
    this.simTime += dt
    const { pool, pattern, seeds, simPos, simVel, bias, flow, starTarget } = this
    const { halfWidth, halfHeight, cameraZ } = ctx
    const t = this.simTime
    for (let i = 0; i < pool.count; i++) {
      const i3 = i * 3
      const i4 = i * 4
      const i2 = i * 2
      const seed = seeds[i]
      const speed = pattern[i4 + 1]
      const phase = pattern[i4 + 2]

      let nx = simPos[i3]
      let ny = simPos[i3 + 1]
      let z = simPos[i3 + 2]
      let vx = simVel[i3]
      let vy = simVel[i3 + 1]
      let vz = simVel[i3 + 2]

      // Relax own velocity toward flow-field + bias (per-particle rate).
      flowVelocity(nx, ny, t, flow)
      const k = 1 - Math.exp(-dt * (0.55 + seed * 0.9))
      vx += (flow.u * speed + bias[i2] - vx) * k
      vy += (flow.v * speed + bias[i2 + 1] - vy) * k
      const targetVz = 0.3 * Math.sin(nx * 1.9 + ny * 1.4 + t * 0.17 + phase)
      vz += (targetVz - vz) * k

      nx = wrapToRange(nx + vx * dt, IDLE_BOUND_X)
      ny = wrapToRange(ny + vy * dt, IDLE_BOUND_Y)
      z = wrapToRange(z + vz * dt + Z_CENTRE, Z_HALF_RANGE) - Z_CENTRE

      simPos[i3] = nx
      simPos[i3 + 1] = ny
      simPos[i3 + 2] = z
      simVel[i3] = vx
      simVel[i3 + 1] = vy
      simVel[i3 + 2] = vz

      // Dispersed star target at the particle's own position (no centre
      // term): depth projection + brightness tiers + twinkle.
      const mix = pattern[i4 + 3]
      idleStarTarget(nx, ny, z, seed, phase, mix, elapsed, halfWidth, halfHeight, cameraZ, starTarget)
      pool.setTarget(i, starTarget.x, starTarget.y, starTarget.z, starTarget.r, starTarget.g, starTarget.b)
    }
  }

  /** Static fallback: home field, constant brightness, sim reset home. */
  private updateReduced(ctx: EffectContext): void {
    const { pool, pattern, seeds, simPos, simVel, bias } = this
    const { halfWidth, halfHeight, cameraZ } = ctx
    this.pendingSync = false
    for (let i = 0; i < pool.count; i++) {
      const i3 = i * 3
      const i4 = i * 4
      const z = pattern[i4]
      const ds = Math.max((cameraZ - z) / cameraZ, 0.35)
      const nx = pool.starHome[i3]
      const ny = pool.starHome[i3 + 1]
      simPos[i3] = nx
      simPos[i3 + 1] = ny
      simPos[i3 + 2] = z
      simVel[i3] = bias[i * 2]
      simVel[i3 + 1] = bias[i * 2 + 1]
      simVel[i3 + 2] = (seeds[i] - 0.5) * 0.12
      const brightness = 0.33 * depthBrightness(z, cameraZ) * (seeds[i] > 0.93 ? 1.4 : 1)
      const mix = pattern[i4 + 3]
      pool.setTarget(
        i,
        nx * halfWidth * ds,
        ny * halfHeight * ds,
        z,
        brightness * (0.72 + 0.16 * mix),
        brightness * (0.84 - 0.09 * mix),
        brightness,
      )
    }
  }
}
