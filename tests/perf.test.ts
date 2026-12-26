import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  BLOOM_BASE_STRENGTH,
  FRAME_INTERVAL_MS,
  FpsMeter,
  FramePacer,
  MAX_PIXEL_RATIO,
  bloomSize,
  bloomStrengthFor,
  cappedPixelRatio,
} from '../src/perf.ts'

/**
 * Synthetic-cadence tests for the render-performance primitives: the
 * deliberate 60fps pacing cap must render ~60/s on a 120Hz display,
 * every frame on 60Hz (jitter included) and 30Hz, and never burst
 * after a stall. The FPS meter measures without capping.
 */

function rendersAt(timestamps: number[]): number {
  const pacer = new FramePacer()
  return timestamps.filter((t) => pacer.shouldRender(t)).length
}

function cadence(hz: number, seconds: number, jitterMs = 0): number[] {
  const stamps: number[] = []
  const step = 1000 / hz
  for (let i = 0; i * step < seconds * 1000; i++) {
    stamps.push(i * step + (jitterMs ? ((i % 3) - 1) * jitterMs : 0))
  }
  return stamps
}

describe('cappedPixelRatio', () => {
  it('caps at 1.5, floors at 1, NaN-safe', () => {
    assert.equal(MAX_PIXEL_RATIO, 1.5)
    assert.equal(cappedPixelRatio(2), 1.5)
    assert.equal(cappedPixelRatio(3), 1.5)
    assert.equal(cappedPixelRatio(1.25), 1.25)
    assert.equal(cappedPixelRatio(1), 1)
    assert.equal(cappedPixelRatio(0.5), 1)
    assert.equal(cappedPixelRatio(Number.NaN), 1)
    assert.equal(cappedPixelRatio(undefined), 1)
    assert.equal(cappedPixelRatio(null), 1)
  })
})

describe('bloomSize (half the drawing buffer)', () => {
  it('halves CSS x capped DPR per axis, floored, min 1', () => {
    assert.deepEqual(bloomSize(1920, 1080, 1), { width: 960, height: 540 })
    assert.deepEqual(bloomSize(1920, 1080, 2), { width: 1440, height: 810 }) // DPR capped 1.5
    assert.deepEqual(bloomSize(1280, 720, 1.5), { width: 960, height: 540 })
    assert.deepEqual(bloomSize(1, 1, 1), { width: 1, height: 1 })
    assert.deepEqual(bloomSize(Number.NaN, -5, Number.NaN), { width: 1, height: 1 })
  })
})

describe('FramePacer (deliberate 60fps cap)', () => {
  it('interval is 1000/60', () => {
    assert.ok(Math.abs(FRAME_INTERVAL_MS - 1000 / 60) < 1e-9)
  })

  it('120Hz rAF renders ~60/s (every other frame)', () => {
    const stamps = cadence(120, 2)
    const rendered = rendersAt(stamps)
    assert.ok(rendered >= 118 && rendered <= 122, `rendered ${rendered} in 2s at 120Hz`)
  })

  it('60Hz rAF renders every frame, jitter included (no drop to 30)', () => {
    const clean = cadence(60, 2)
    assert.equal(rendersAt(clean), clean.length)
    const jittered = cadence(60, 2, 0.6)
    assert.equal(rendersAt(jittered), jittered.length)
  })

  it('30Hz rAF renders every frame, no catch-up burst', () => {
    const stamps = cadence(30, 2)
    assert.equal(rendersAt(stamps), stamps.length)
  })

  it('even pacing at 120Hz: rendered gaps stay ~16.7ms, no judder pattern', () => {
    const pacer = new FramePacer()
    const rendered = cadence(120, 2).filter((t) => pacer.shouldRender(t))
    for (let i = 1; i < rendered.length; i++) {
      const gap = rendered[i] - rendered[i - 1]
      assert.ok(gap > 15 && gap < 18.5, `gap ${gap}ms at frame ${i}`)
    }
  })

  it('a long stall renders once and rebases (no burst)', () => {
    const pacer = new FramePacer()
    assert.equal(pacer.shouldRender(0), true)
    assert.equal(pacer.shouldRender(5000), true) // stall: render, rebase
    assert.equal(pacer.shouldRender(5008), false) // next 120Hz rAF: capped
    assert.equal(pacer.shouldRender(5017), true)
    // Backwards clock also rebases instead of locking up.
    assert.equal(pacer.shouldRender(100), true)
    assert.equal(pacer.shouldRender(108), false)
  })
})

describe('FpsMeter (measures, never caps)', () => {
  function measuredFps(hz: number, seconds = 2): number {
    const meter = new FpsMeter(500)
    let fps = 0
    for (const t of cadence(hz, seconds)) fps = meter.record(t)
    return fps
  }

  it('reports ~60 for 60 events/s and ~30 for 30/s', () => {
    assert.ok(Math.abs(measuredFps(60) - 60) < 2, `60Hz read ${measuredFps(60)}`)
    assert.ok(Math.abs(measuredFps(30) - 30) < 2, `30Hz read ${measuredFps(30)}`)
  })

  it('reports ~120 for 120 events/s (the pacer caps, the meter does not)', () => {
    assert.ok(Math.abs(measuredFps(120) - 120) < 3, `120Hz read ${measuredFps(120)}`)
  })

  it('starts at 0 until the first window completes', () => {
    const meter = new FpsMeter(500)
    assert.equal(meter.record(0), 0)
    assert.equal(meter.record(100), 0)
    assert.equal(meter.fps, 0)
  })
})

describe('per-technique bloom strength', () => {
  it('Convergence and idle stay near-unbloomed; dense forms get full bloom', () => {
    assert.ok(bloomStrengthFor('converge') < 0.03, `converge ${bloomStrengthFor('converge')}`)
    assert.ok(bloomStrengthFor('idle') < bloomStrengthFor('blue') * 0.5)
    assert.equal(bloomStrengthFor('blue'), BLOOM_BASE_STRENGTH)
    assert.equal(bloomStrengthFor('red'), BLOOM_BASE_STRENGTH)
    assert.ok(bloomStrengthFor('purple') >= BLOOM_BASE_STRENGTH)
    assert.equal(bloomStrengthFor('unknown-id'), BLOOM_BASE_STRENGTH)
  })
})
