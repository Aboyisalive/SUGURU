# Suguru

A browser-based, gesture-controlled particle visualizer. MediaPipe tracks
your hand in the webcam feed; gestures trigger pooled Three.js particle
effects anchored to your hand. Everything runs client-side — no backend.

**Suguru is a rebuild of [reinesana/SAT0RU](https://github.com/reinesana/SAT0RU)** —
a clean TypeScript rewrite of the original JS/HTML app, with a modular
design and its own implementation throughout.

## Licensing and credit

- **Original work:** [reinesana/SAT0RU](https://github.com/reinesana/SAT0RU),
  credited above as the project this rebuild is based on.
- **License check:** as of writing, the original repository contains no
  `LICENSE` file, and GitHub reports no license for it. With no license
  granted, the original's code, assets, and media must not be copied or
  reused without the rightsholder's permission.
- **This rebuild complies:** no code, assets, or media from the original
  are reused in Suguru. The app code (`src/`, `index.html`, styles, and
  effects) was written from scratch for this rebuild; only the high-level
  concept (MediaPipe hand tracking + Three.js particle effects) was
  referenced. If you later obtain permission — or the original repo adds
  a license — record it here and include its text/link in this repo as
  the license requires.
- Third-party components (Three.js, MediaPipe/tasks-vision and its model
  and WASM files under `public/mediapipe/`) remain under their own
  respective licenses.

## Layout & techniques

The main screen is a full black canvas. At idle the shared particle pool
is a sparse dispersed starfield: tiny hard-edged star points of varied
brightness (subtle twinkle) floating through depth — no centre
accumulation. Every particle owns a velocity and drifts through a
slow curl-like flow field (plus its own small bias), spread through depth
with wrapping at the edges — calm, continuous swirling you can see within
a couple of seconds. Gathering to a central point happens only while a
closed fist or a thumb–index pinch is held (Convergence); the Blue+Red
clasp instead shows two spheres side by side. Behind it, very faint, sit a nebula haze, an
occasional subtle shooting star, and a gentle camera sway that follows
your hand (or the pointer). When a technique activates the moving
particles flow straight into the effect shape (the pool eases between
targets, and idle resumes from the pool's live positions), and the
backdrop ambience fades down. Under `prefers-reduced-motion` the field
freezes static. The webcam sits
in a small PiP in the bottom-right corner with only the hand skeleton drawn
over it (toggle with **Hide camera**, bottom-left).

| Hand sign | Technique (full HUD title) |
| --- | --- |
| Right hand, one finger up | Gojo **Cursed Technique Lapse: Blue** — orb pulling particles inward |
| Left hand, one finger up | Gojo **Reverse Cursed Technique: Red** — burst pushing particles outward |
| Fist clasped on the open hand (two hands together) | Gojo **Lapse: Blue + Reversal: Red** — two dense spheres side by side, Blue left / Red right, white-hot cores |
| Closed fist (one hand) or pinch (thumb tip to index tip) | **Cursed Energy: Convergence** — the whole field gathers to one singular tiny white point at centre, nothing orbiting outside it; release disperses back to the starfield |
| Thumb touching middle fingertip (middle finger out, all other fingers curled), hold steady, then flick thumb away fast | Gojo **Secret Technique: Hollow Purple** — fires only on a deliberate fast flick after a held arm (~200ms hold, flick within ~1.2s); ordinary fist/open/index-up motion never fires it |
| One hand, index + middle crossed, ring + pinky curled | Gojo **Domain Expansion: Infinite Void** — full-canvas void |
| Interlaced hands, fingers up | Gojo **Domain Expansion: Infinite Void** (alternative trigger) — full-canvas void |
| Palms pressed together, fingertips up | Sukuna **Domain Expansion: Malevolent Shrine** — shrine silhouette |
| One hand, two fingers horizontal, then swing | Ichigo **Getsuga Tenshō** — slash along the hand's path |
| No hand / at rest | **Cursed Energy** — free-flowing idle particles |
| Naruto (Rasengan / Rasen Shuriken) | **Stubs** — effects exist, gestures disabled in config |

Per-technique glow (the pool material's size/opacity/colour multiplier,
damped smoothly on every switch, plus a half-resolution bloom pass in
the scene): Hollow Purple is the hottest (4), Blue/Red and the domains
sit at 2–2.5, Getsuga at 2, and idle is neutral at 1. See
`glowStrength` in [`src/techniques/registry.ts`](src/techniques/registry.ts).

**Render performance** (`src/perf.ts`, wired in `src/scene.ts`):
devicePixelRatio is capped at 1.5 (renderer, bloom composer, overlay,
point-size cap); bloom runs at half the drawing-buffer resolution
(its mip chain starts at a quarter); and rendering is deliberately
strength scaled per technique (near-off for Convergence/idle so the
tiny white point and the confirmed starfield stay untouched), and
paced to **60fps everywhere** — on a 120Hz display every other rAF is
skipped, so the local experience matches the deployed one. The debug
panel (Debug button) shows **Render FPS (60 cap)** — actual rendered
frames/s after pacing — separately from **Tracking FPS** (detector
updates/s, following the camera).

A "pinch" here means the thumb tip is close to the **index** tip
(distance / palm length ≲ 0.38) while the thumb is **not** close to the
middle tip (ratio ≳ 0.55) — so the Hollow Purple thumb–middle arm pose
never reads as a pinch. Convergence is held for ~250ms like Blue/Red;
the clasp (Blue+Red) has priority and a clasp never reads as
Convergence.

Gesture detection is config-driven (`GESTURE_CONFIG` in
[`src/gestures.ts`](src/gestures.ts)): each gesture is an entry with a
matcher over extracted hand features plus hold/release debounce timing, so
Blue/Red/Getsuga can't trigger each other. Adding a technique = add its
effect file in [`src/effects/`](src/effects/) (shared
`init`/`update(dt)`/`dispose` interface over the pooled particles),
register it in `src/techniques/registry.ts`, and add a gesture config entry.

## Prerequisites

- Node.js 18+ and a modern browser (Chrome/Edge/Firefox recommended)
- A webcam

> **Camera access requires HTTPS in production.** Browsers only expose
> `getUserMedia` in secure contexts, so in development use
> `http://localhost` (a secure context), and in production deploy to a
> domain with HTTPS (Vercel provides this automatically). Opening the
> built `dist/index.html` via `file://` or a plain-HTTP LAN address will
> fail with a clear error message in the UI.

## Install

```bash
npm install
npm run fetch:mediapipe   # vendored already under public/; re-run if deleted
```

`fetch:mediapipe` copies the MediaPipe Vision WASM fileset from
`node_modules/@mediapipe/tasks-vision` and downloads the
`hand_landmarker.task` model into `public/mediapipe/`. At runtime the app
serves both from `/mediapipe/` — it never depends on an external CDN.

## Develop

```bash
npm run dev        # http://localhost:5173 — allow camera access when prompted
```

## Build & preview

```bash
npm run build      # typechecks (tsc --noEmit) and builds to dist/
npm run preview    # serves the production build locally
```

## Deploy to Vercel

1. Push this repo to GitHub.
2. In [Vercel](https://vercel.com), **Add New → Project** and import the repo.
3. Framework preset: **Vite** (auto-detected). Leave build command
   (`npm run build`) and output directory (`dist`) at their defaults.
   No environment variables are needed — there is no backend.
4. Deploy. Vercel serves the site over HTTPS, so camera access works
   in production.

Note: `public/mediapipe/` (~35 MB: WASM fileset + model) is copied into
the deployment as-is; the browser only downloads the WASM variant it
selects and the model file once, at startup.

## Project structure

```
index.html            page shell, HUD, error panel
src/
  main.ts             wiring: camera -> tracker -> gestures -> scene
  camera.ts           webcam setup + readable permission errors
  tracking.ts         MediaPipe HandLandmarker wrapper (hands + handedness)
  gestures.ts         config-driven gesture detection (matchers, debounce,
                      Purple flick + Getsuga swing state machines)
  overlay.ts          hand skeleton drawn over the webcam PiP only
  perf.ts             DPR cap, half-res bloom sizing, 60fps frame pacer,
                      FPS meters (pure, unit-tested)
  scene.ts            black-canvas Three.js scene, one shared particle pool,
                      half-res bloom, 60fps pacing, technique switching
  techniques/
    types.ts          technique ids
    registry.ts       technique metadata (labels, characters, durations)
  effects/
    pool.ts           THE shared 14k particle pool (idle starfield lives here)
    types.ts          ParticleEffect interface: init / update(dt) / dispose
    glow.ts           per-technique glow strength → material params + damping
    idle.ts           free-flowing idle particles (own velocities + flow field)
    idleLayers.ts     pure idle math: depth layers, wrapping, shooting stars
    ambientBackdrop.ts faint nebula + shooting-star layer behind the pool
    blue.ts red.ts blueRed.ts converge.ts convergeMath.ts purple.ts
    gojoDomain.ts sukunaDomain.ts getsuga.ts naruto.ts (stubs)
    index.ts          builds all techniques over the one pool
```

Particles are preallocated and pooled: techniques morph the same pool
between the idle starfield and each form, never creating/destroying
particle systems per frame.

## Manual testing checklist

Camera/tracking quality can't be verified headlessly — please check:

- Camera permission prompt; feed appears only in the bottom-right PiP with
  the skeleton over it, and **Hide camera** hides/shows it
- Denied permission shows the error panel (and the retry button works)
- Blue (right ☝) vs Red (left ☝) — if they come out swapped, flip
  `SWAP_HANDEDNESS_LABELS` in `src/gestures.ts`
- Blue+Red clasp (fist clasped on the open hand, two hands close
  together) vs Convergence (single closed fist, or a thumb–index pinch
  with the thumb well away from the middle tip) — the debug panel's
  `tm:`/`ti:` per-hand ratios show why a sign did or did not read
- The Purple thumb–middle flick: middle finger out with every other
  finger curled, thumb on the middle tip held ~200ms, then flicked
  away fast (watch `tm:` in the debug panel fall below ~0.32 while
  held, then jump past ~0.75). Tune `SPECIAL_GESTURE_CONFIG.purple`
  only against camera evidence — fist/open/index-up motion must
  never fire it
- Sukuna shrine pose vs Gojo domain: crossed index+middle on one hand
  (primary; check the debug panel's `crossed:` flag), interlaced hands as
  the alternative — and that uncrossed parallel fingers don't trigger it
- Idle motion: particles visibly drifting/swirling within 2–3s (not a
  static starfield), faint nebula/shooting star behind, camera sway
  following your hand — and that it all dims under a technique and
  freezes with `prefers-reduced-motion` enabled
- Getsuga swing: two fingers sideways, held, then swung
- Frame rate (shown bottom-left) on your machine
