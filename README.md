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

## Gestures (placeholders)

| Gesture     | Effect                                   |
| ----------- | ---------------------------------------- |
| Pinch       | Violet singularity collapsing inward     |
| Point       | Coral orbital ring + spiral stream       |
| Open palm   | Teal nova burst swelling from the palm   |

Adding a gesture/effect is two small steps: classify it in
[`src/gestures.ts`](src/gestures.ts), then add an effect file under
[`src/effects/`](src/effects/) implementing the shared `ParticleEffect`
interface and register it in `src/effects/index.ts`.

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
  tracking.ts         MediaPipe HandLandmarker wrapper (local WASM/model)
  gestures.ts         pure gesture classification from landmarks
  overlay.ts          toggleable landmark debug overlay
  scene.ts            Three.js setup, render loop, gesture->effect routing
  effects/
    types.ts          shared ParticleEffect interface + pooled base class
    collapse.ts       pinch effect
    orbit.ts          point effect
    burst.ts          open-palm effect
    index.ts          the effect pool (constructed once, reused)
```

Particles are preallocated and pooled: effects are created once at startup
and faded in/out by gesture, never created or destroyed per frame.

## Manual testing checklist

Camera/tracking quality can't be verified headlessly — please check:

- Camera permission prompt + mirrored feed behind the canvas
- Denied permission shows the error panel (and the retry button works)
- Each gesture triggers its effect at the correct hand position
- Landmark overlay alignment (toggle in the bottom-left)
- Frame rate (shown bottom-left) on your machine
