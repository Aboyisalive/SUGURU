// Vendors the MediaPipe Vision WASM fileset and the hand-landmarker model
// into public/mediapipe/ so the app makes no external CDN requests at runtime.
//
//   npm run fetch:mediapipe
//
// The WASM files come from the installed @mediapipe/tasks-vision package
// (only the vision_* pair the loader uses, not the mask-tracker duplicates).
// The .task model is not shipped in the npm package, so it is downloaded once
// from Google's model storage and then committed/served from /public.
import { cpSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const publicDir = join(root, 'public', 'mediapipe')
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm')
const wasmDest = join(publicDir, 'wasm')
const modelDest = join(publicDir, 'hand_landmarker.task')
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

const wasmFiles = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
]

mkdirSync(wasmDest, { recursive: true })
for (const file of wasmFiles) {
  const src = join(wasmSrc, file)
  if (!existsSync(src)) {
    console.error(`Missing ${src} — run "npm install" first.`)
    process.exit(1)
  }
  cpSync(src, join(wasmDest, file))
  console.log(`wasm  ${file}`)
}

if (existsSync(modelDest) && statSync(modelDest).size > 1_000_000) {
  console.log(`model already present (${(statSync(modelDest).size / 1e6).toFixed(1)} MB), skipping download`)
} else {
  console.log(`Downloading hand_landmarker.task from ${MODEL_URL} …`)
  const res = await fetch(MODEL_URL)
  if (!res.ok) throw new Error(`Model download failed: HTTP ${res.status}`)
  const { writeFileSync } = await import('node:fs')
  writeFileSync(modelDest, Buffer.from(await res.arrayBuffer()))
  console.log(`model hand_landmarker.task (${(statSync(modelDest).size / 1e6).toFixed(1)} MB)`)
}

console.log('Done. MediaPipe assets are served from /public/mediapipe/.')
