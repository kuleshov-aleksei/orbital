// Checks a built dfn3.wasm before it is uploaded:
//   node check.mjs <dfn3.wasm> <model.tar.gz> <noisy.wav>
// The clip is upstream's assets/noisy_snr0.wav: speech with equally loud noise.
import fs from "node:fs"

const LIMIT_DB = 45
const MAX_P95_MS = 1.3 // half of one 128-sample audio block
const MAX_SPEECH_CHANGE_DB = 4
const MAX_VOICE_DAMAGE_DB = -15
const DELAY = 1440 // samples the model adds: one frame of overlap, two of lookahead

const [wasmPath, modelPath, wavPath] = process.argv.slice(2)

/** 16-bit PCM WAV, first channel, as floats. */
function readWav(path) {
  const b = fs.readFileSync(path)
  const channels = b.readUInt16LE(22)
  let at = 12
  while (b.toString("latin1", at, at + 4) !== "data") at += 8 + b.readUInt32LE(at + 4)
  const samples = Math.floor(b.readUInt32LE(at + 4) / 2 / channels)
  return Float32Array.from({ length: samples }, (_, i) => b.readInt16LE(at + 8 + i * 2 * channels) / 32768)
}

const db = (ratio) => 10 * Math.log10(ratio)
const energy = (a) => a.reduce((sum, x) => sum + x * x, 0)

const module = await WebAssembly.compile(fs.readFileSync(wasmPath))
const imports = WebAssembly.Module.imports(module)
const { exports: wasm } = await WebAssembly.instantiate(module, {})

const model = fs.readFileSync(modelPath)
const started = performance.now()
const modelPtr = wasm.dfn3_alloc(model.length)
new Uint8Array(wasm.memory.buffer).set(model, modelPtr)
let denoiser = wasm.dfn3_create(modelPtr, model.length, LIMIT_DB)
if (!denoiser) throw new Error("model not usable")
const initMs = performance.now() - started

const size = wasm.dfn3_frame_size(denoiser)
const input = readWav(wavPath)
const times = []
function denoise(samples) {
  const result = new Float32Array(Math.floor(samples.length / size) * size)
  for (let at = 0; at < result.length; at += size) {
    const t = performance.now()
    new Float32Array(wasm.memory.buffer, wasm.dfn3_input(denoiser), size).set(samples.subarray(at, at + size))
    if (wasm.dfn3_process(denoiser) !== 1) throw new Error(`frame at ${at} failed`)
    result.set(new Float32Array(wasm.memory.buffer, wasm.dfn3_output(denoiser), size), at)
    times.push(performance.now() - t)
  }
  return result
}
const output = denoise(input)

// A good microphone: the speech from above with a little of the noise. It must come
// out nearly unchanged. Skipped filter stages (lib.rs) damage it, and it crackles.
const nearlyClean = output.map((x, i) => x + 0.2 * input[i])
const modelCopy = wasm.dfn3_alloc(model.length)
new Uint8Array(wasm.memory.buffer).set(model, modelCopy)
denoiser = wasm.dfn3_create(modelCopy, model.length, LIMIT_DB)
const cleaned = denoise(nearlyClean)
// The part of the clip mixed in is speech too, DELAY samples earlier than in the output.
const expected = output.map((x, i) => x + 0.2 * (output[i + DELAY] ?? 0))
const damage = cleaned.subarray(DELAY).map((x, i) => x - expected[i])

// The quietest tenth of the frames is background noise, the loudest tenth is speech.
const frames = (a) =>
  Array.from({ length: output.length / size }, (_, i) => energy(a.subarray(i * size, (i + 1) * size)))
const firstTenth = (sorted) => sorted.slice(0, sorted.length / 10).reduce((x, y) => x + y, 0)
const background = (a) => firstTenth(frames(a).sort((x, y) => x - y))
const speech = (a) => firstTenth(frames(a).sort((x, y) => y - x))

const speechChangeDb = db(speech(output) / speech(input))
const voiceDamageDb = db(energy(damage) / energy(expected))
const sorted = times.toSorted((a, b) => a - b)
const p95 = sorted[Math.floor(sorted.length * 0.95)]

const checks = {
  "no JavaScript imports": [imports.length === 0, imports.map((i) => i.name).join()],
  "speech kept": [Math.abs(speechChangeDb) <= MAX_SPEECH_CHANGE_DB, `${speechChangeDb.toFixed(1)} dB change`],
  "good microphone unharmed": [voiceDamageDb <= MAX_VOICE_DAMAGE_DB, `error ${voiceDamageDb.toFixed(1)} dB`],
  "background reduced": [
    db(background(input) / background(output)) > 20,
    `${db(background(input) / background(output)).toFixed(1)} dB`,
  ],
  "fast enough": [
    p95 < MAX_P95_MS,
    `median ${sorted[sorted.length >> 1].toFixed(2)} ms, p95 ${p95.toFixed(2)} ms per 10 ms frame`,
  ],
}
console.log(`model loaded in ${initMs.toFixed(0)} ms, memory ${(wasm.memory.buffer.byteLength / 2 ** 20).toFixed(0)} MB`)
for (const [name, [ok, detail]] of Object.entries(checks)) console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`)
process.exitCode = Object.values(checks).every(([ok]) => ok) ? 0 : 1
