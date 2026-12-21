import { test } from "node:test"
import assert from "node:assert/strict"
import { createCanvas } from "@napi-rs/canvas"
import { BAND_COUNT, WAVEFORM_SIZE, type AudioFeatures } from "../src/visual/analysis.ts"
import { VISUALIZATIONS, pick } from "../src/visual/visualizations.ts"

const W = 320
const H = 180

function features(level: number, beat = false): AudioFeatures {
  const waveform = new Float32Array(WAVEFORM_SIZE)
  for (let i = 0; i < WAVEFORM_SIZE; i++) waveform[i] = level * Math.sin((2 * Math.PI * 4 * i) / WAVEFORM_SIZE)
  return {
    waveform,
    bands: new Float32Array(BAND_COUNT).fill(level),
    rms: level / Math.SQRT2,
    bass: level,
    mid: level,
    treble: level,
    flux: 0,
    beat,
  }
}

/** Renders `frames` frames of the same features and returns the pixels. */
function render(name: string, f: AudioFeatures, frames = 5) {
  const viz = VISUALIZATIONS.map((make) => make()).find((v) => v.name === name)!
  viz.reset(0.3)
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext("2d")
  for (let i = 0; i < frames; i++) viz.render(ctx, f, { frame: i, time: i / 60, width: W, height: H })
  return canvas.data()
}

const brightness = (px: Uint8Array) => {
  let sum = 0
  for (let i = 0; i < px.length; i += 4) sum += px[i]! + px[i + 1]! + px[i + 2]!
  return sum / (px.length / 4)
}

for (const make of VISUALIZATIONS) {
  const name = make().name

  test(`${name}: paints every pixel opaque`, () => {
    const px = render(name, features(0.5))
    assert.equal(px.length, W * H * 4)
    for (let i = 3; i < px.length; i += 4) assert.equal(px[i], 255)
  })

  test(`${name}: loud music draws more than silence, and something is drawn`, () => {
    const loud = brightness(render(name, features(0.8, true)))
    const quiet = brightness(render(name, features(0)))
    assert.ok(loud > quiet * 1.5, `loud ${loud.toFixed(1)} vs quiet ${quiet.toFixed(1)}`)
    assert.ok(quiet > 0, "silence still draws a line")
  })
}

test("pick returns a visualization", () => {
  assert.ok(VISUALIZATIONS.length >= 1)
  assert.equal(typeof pick(() => 0.99).render, "function")
})
