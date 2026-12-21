import { Waveform } from "../src/visual/waveform.ts"
import { test } from "node:test"
import assert from "node:assert/strict"
import { createCanvas } from "@napi-rs/canvas"
import { BAND_COUNT, WAVEFORM_SIZE, type AudioFeatures } from "../src/visual/analysis.ts"
import { allowsLyrics, type Lyrics } from "../src/lyrics.ts"
import { Stage, inkBox, wrapRows } from "../src/visual/stage.ts"
import { NO_SONG, VISUALIZATIONS, pick, pickLyrics, type SongState } from "../src/visual/visualizations.ts"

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
function render(name: string, f: AudioFeatures, frames = 5, song: SongState = NO_SONG) {
  const viz = VISUALIZATIONS.map((make) => make()).find((v) => v.name === name)!
  viz.reset(0.3)
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext("2d")
  for (let i = 0; i < frames; i++) viz.render(ctx, f, { frame: i, time: i / 60, width: W, height: H, song })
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

test("pick returns a visualization; pickLyrics one that shows lyrics", () => {
  assert.ok(VISUALIZATIONS.length >= 2)
  assert.equal(typeof pick(() => 0.99).render, "function")
  assert.equal(pickLyrics().lyrics, true)
})

test("pick prefers a different visualization", () => {
  for (const r of [0, 0.5, 0.99]) assert.notEqual(pick(() => r, "waveform").name, "waveform")
})

// ---- stage: lyrics ----

test("wrapRows breaks before the word that doesn't fit", () => {
  assert.deepEqual(wrapRows([40, 40, 40, 40], 10, 100), [0, 2])
  assert.deepEqual(wrapRows([40, 40], 10, 100), [0])
  // A word wider than the row still gets a row of its own.
  assert.deepEqual(wrapRows([150, 20], 10, 100), [0, 1])
  assert.deepEqual(wrapRows([], 10, 100), [])
})

test("inkBox: the box around the non-transparent pixels, one pixel wider; null when there are none", () => {
  const w = 10
  const h = 6
  const px = new Uint8Array(w * h * 4)
  assert.equal(inkBox(px, w, h), null)
  const ink = (x: number, y: number) => (px[(y * w + x) * 4 + 3] = 1)
  ink(3, 2)
  ink(6, 3)
  assert.deepEqual(inkBox(px, w, h), { x: 2, y: 1, w: 6, h: 4 })
  // Clipped at the edges.
  ink(0, 0)
  ink(9, 5)
  assert.deepEqual(inkBox(px, w, h), { x: 0, y: 0, w: 10, h: 6 })
})

/** Brightness of the band where the current line is drawn. */
function textBand(song: SongState) {
  const w = 640
  const h = 360
  const viz = new Stage()
  viz.reset(0.6)
  const canvas = createCanvas(w, h)
  const ctx = canvas.getContext("2d")
  for (let i = 0; i < 3; i++) viz.render(ctx, features(0), { frame: i, time: i / 60, width: w, height: h, song })
  const px = canvas.data()
  const band = px.subarray(Math.floor(h * 0.38) * w * 4, Math.floor(h * 0.54) * w * 4)
  return brightness(band)
}

const lyricSong = (lyrics: Lyrics, ms: number): SongState => ({ title: "", author: "", lengthMs: 200_000, ms, lyrics })

test("stage, word-timed: sung words are lit, words to come are dim", () => {
  const word = (text: string, start: number) => ({ text, start, end: start + 1000 })
  const lyrics: Lyrics = {
    mode: "words",
    lines: [
      { text: "MMMM WWWW MMMM", start: 10_000, end: 13_000, words: [word("MMMM", 10_000), word("WWWW", 11_000), word("MMMM", 12_000)] },
      { text: "next", start: 30_000, end: 31_000, words: [word("next", 30_000)] },
    ],
  }
  const first = textBand(lyricSong(lyrics, 10_300))
  const all = textBand(lyricSong(lyrics, 12_990))
  assert.ok(all > first * 1.15, `all sung ${all.toFixed(1)} vs first word ${first.toFixed(1)}`)
})

test("stage, line-timed: the line lights when it starts", () => {
  const lyrics: Lyrics = {
    mode: "lines",
    lines: [
      { text: "MMMM WWWW MMMM", start: 10_000, end: 13_000 },
      { text: "next", start: 30_000, end: 31_000 },
    ],
  }
  const before = textBand(lyricSong(lyrics, 1_000))
  const during = textBand(lyricSong(lyrics, 11_000))
  assert.ok(during > before * 1.3, `during ${during.toFixed(1)} vs before ${before.toFixed(1)}`)
})

test("stage, no lyrics: shows the title", () => {
  const song = (title: string): SongState => ({ title, author: "Artist", lengthMs: 0, ms: 5000, lyrics: null })
  assert.ok(textBand(song("MMMM WWWW")) > textBand({ ...song(""), author: "" }) * 1.2)
})

test("stage, between lines: the sung line stays up; long after it, only the scene (never the title)", () => {
  const word = (text: string, start: number) => ({ text, start, end: start + 1000 })
  const lyrics: Lyrics = {
    mode: "words",
    lines: [
      { text: "MMMM WWWW MMMM", start: 10_000, end: 13_000, words: [word("MMMM", 10_000), word("WWWW", 11_000), word("MMMM", 12_000)] },
      { text: "next", start: 40_000, end: 41_000, words: [word("next", 40_000)] },
    ],
  }
  const withTitle = (ms: number): SongState => ({ ...lyricSong(lyrics, ms), title: "MMMM WWWW", author: "Artist" })
  const blank = textBand({ title: "", author: "", lengthMs: 0, ms: 0, lyrics: null })
  const sung = textBand(withTitle(12_990))
  const held = textBand(withTitle(15_000))
  const later = textBand(withTitle(25_000))
  // Held, without the shine of the word being sung.
  assert.ok(held > sung * 0.75 && held > blank * 1.2, `held ${held.toFixed(1)} vs sung ${sung.toFixed(1)}, empty ${blank.toFixed(1)}`)
  assert.ok(Math.abs(later - blank) < blank * 0.03, `12 s into the break ${later.toFixed(1)} vs an empty scene ${blank.toFixed(1)}`)
})

test("waveform resets its folds and sparks and lets a beat fade", () => {
  const viz = new Waveform()
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext("2d")
  const draw = (frame: number, beat: boolean) => {
    viz.render(ctx, features(0.35, beat), { frame, time: frame / 60, width: W, height: H, song: NO_SONG })
    return Buffer.from(canvas.data())
  }
  viz.reset(0.42)
  const quiet = draw(0, false)
  const baseline = draw(120, false)
  viz.reset(0.42)
  const hit = draw(0, true)
  assert.notDeepEqual(hit, quiet)
  for (let i = 1; i < 120; i++) draw(i, false)
  assert.ok(Math.abs(brightness(draw(120, false)) - brightness(baseline)) < 1)
  draw(121, true)
  viz.reset(0.42)
  assert.deepEqual(draw(0, false), quiet)
})

test("waveform follows sample polarity at identical band levels", () => {
  const f = features(0.5)
  const original = Buffer.from(render("waveform", f))
  f.waveform = f.waveform.map((v) => -v)
  assert.notDeepEqual(render("waveform", f), original)
})

test("waveform lights the corresponding spectrum bar without changing the ribbon", () => {
  const f = features(0)
  const before = Buffer.from(render("waveform", f))
  f.bands[0] = 1
  const after = render("waveform", f)
  const row = (H - 8) * W * 4
  assert.notDeepEqual(after.subarray(row, row + 20), before.subarray(row, row + 20))
  assert.deepEqual(after.subarray(row + 20, row + W * 4), before.subarray(row + 20, row + W * 4))
  assert.deepEqual(after.subarray(0, row / 2), before.subarray(0, row / 2))
})

test("forced waveform takes precedence over timed lyrics", () => {
  const previous = process.env.VISUALIZER_STYLE
  try {
    process.env.VISUALIZER_STYLE = "waveform"
    assert.equal(pick(() => 0.99, "waveform").name, "waveform")
    assert.equal(allowsLyrics(process.env.VISUALIZER_STYLE), false)
    for (const style of [undefined, "", "stage", "unknown"]) assert.equal(allowsLyrics(style), true)
  } finally {
    if (previous === undefined) delete process.env.VISUALIZER_STYLE
    else process.env.VISUALIZER_STYLE = previous
  }
})

test("automatic lyrics selection varies by seed and respects pinned lyric modes", () => {
  const previous = process.env.VISUALIZER_STYLE
  try {
    delete process.env.VISUALIZER_STYLE
    assert.equal(pickLyrics(0.1).name, "stage")
    assert.equal(pickLyrics(0.9).name, "vinyl")
    for (const style of ["stage", "vinyl"]) {
      process.env.VISUALIZER_STYLE = style
      assert.equal(pick(() => 0.1).name, style)
      assert.equal(pickLyrics(0.1).name, style)
      assert.equal(pickLyrics(0.9).name, style)
      // A pinned style ignores alternation.
      for (const avoid of ["stage", "vinyl"]) assert.equal(pickLyrics(0.5, avoid).name, style)
    }
  } finally {
    if (previous === undefined) delete process.env.VISUALIZER_STYLE
    else process.env.VISUALIZER_STYLE = previous
  }
})

test("lyrics songs alternate between the lyrics visualizations", () => {
  const previous = process.env.VISUALIZER_STYLE
  try {
    delete process.env.VISUALIZER_STYLE
    for (const s of [0, 0.5, 0.99]) {
      assert.equal(pickLyrics(s, "stage").name, "vinyl")
      assert.equal(pickLyrics(s, "vinyl").name, "stage")
    }
  } finally {
    if (previous === undefined) delete process.env.VISUALIZER_STYLE
    else process.env.VISUALIZER_STYLE = previous
  }
})

test("vinyl shows the title only before singing and highlights timed words", () => {
  const words = [{ text: "First", start: 1000, end: 1500 }, { text: "second", start: 1500, end: 2000 }]
  const line = { text: "First second", start: 1000, end: 2000 }
  const draw = (ms: number, lyrics: Lyrics | null) => Buffer.from(render("vinyl", features(0), 1, {
    ...NO_SONG, title: "Record sleeve", ms, lyrics,
  }))
  const timed: Lyrics = { mode: "words", lines: [{ ...line, words }] }
  assert.notDeepEqual(draw(1100, timed), draw(1600, timed))
  assert.notDeepEqual(draw(1100, { mode: "lines", lines: [line] }), draw(0, null))
  assert.deepEqual(draw(0, timed), draw(0, null))
  const blank = Buffer.from(render("vinyl", features(0), 1))
  assert.deepEqual(draw(5000, timed), blank)
  const gap: Lyrics = { mode: "lines", lines: [line, { text: "Next", start: 8000, end: 9000 }] }
  const main = Math.floor(H * 0.7) * W * 4
  assert.deepEqual(draw(5000, gap).subarray(0, main), blank.subarray(0, main))
  assert.notDeepEqual(draw(8000, gap).subarray(0, main), blank.subarray(0, main))
})
