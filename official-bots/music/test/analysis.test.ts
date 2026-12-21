import { test } from "node:test"
import assert from "node:assert/strict"
import { Analyzer, BAND_COUNT, FFT_SIZE, SAMPLE_RATE, WAVEFORM_SIZE, bandBins, bandHz, fft } from "../src/visual/analysis.ts"

/** `secs` of a mono sine at `hz` with amplitude `amp`, from sample `from`. */
function sine(hz: number, secs: number, amp = 0.5, from = 0) {
  const out = new Float32Array(Math.round(secs * SAMPLE_RATE))
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * (from + i)) / SAMPLE_RATE)
  return out
}

/** Interleaved stereo 16-bit, as the player writes it. */
function stereo(mono: Float32Array) {
  const out = new Int16Array(mono.length * 2)
  for (let i = 0; i < mono.length; i++) out[2 * i] = out[2 * i + 1] = Math.round(mono[i]! * 32767)
  return out
}

/** Feeds 20 ms chunks and calls features() once per chunk; returns the last. */
function feed(a: Analyzer, mono: Float32Array) {
  let last = a.features(0)
  for (let i = 0; i + 960 <= mono.length; i += 960) {
    a.push(mono.subarray(i, i + 960))
    last = a.features(a.position)
  }
  return last
}

test("fft finds the frequency of a sine", () => {
  const n = 1024
  const re = new Float32Array(n)
  const im = new Float32Array(n)
  for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * 37 * i) / n)
  fft(re, im)
  let best = 0
  for (let k = 1; k < n / 2; k++) if (Math.hypot(re[k]!, im[k]!) > Math.hypot(re[best]!, im[best]!)) best = k
  assert.equal(best, 37)
  assert.ok(Math.abs(Math.hypot(re[37]!, im[37]!) - n / 2) < 1e-2 * n)
})

test("fft rejects a size that isn't a power of two", () => {
  assert.throws(() => fft(new Float32Array(100), new Float32Array(100)), /power of two/)
})

test("bands cover the range in order, each with at least one bin", () => {
  const bins = bandBins()
  assert.equal(bins.length, BAND_COUNT)
  for (const [lo, hi] of bins) assert.ok(lo >= 1 && hi >= lo && hi < FFT_SIZE / 2)
  for (let b = 1; b < BAND_COUNT; b++) assert.ok(bins[b]![0] >= bins[b - 1]![0])
})

test("a 1 kHz tone lights the 1 kHz band and counts as mid", () => {
  const a = new Analyzer()
  const f = feed(a, sine(1000, 0.5))
  let best = 0
  for (let b = 0; b < BAND_COUNT; b++) if (f.bands[b]! > f.bands[best]!) best = b
  assert.ok(Math.abs(Math.log2(bandHz(best) / 1000)) < 0.25, `peak band at ${bandHz(best).toFixed(0)} Hz`)
  assert.ok(f.mid > f.bass && f.mid > f.treble)
  assert.ok(Math.abs(f.rms - 0.5 / Math.SQRT2) < 0.02)
})

test("a bass tone counts as bass", () => {
  const f = feed(new Analyzer(), sine(80, 0.5))
  assert.ok(f.bass > f.mid && f.bass > f.treble)
})

test("silence gives silent features", () => {
  const a = new Analyzer()
  const f = feed(a, new Float32Array(SAMPLE_RATE / 2))
  assert.equal(f.rms, 0)
  assert.ok(f.bands.every((v) => v === 0))
  assert.equal(f.beat, false)
  assert.ok(f.waveform.every((v) => v === 0))
})

test("a playhead past the written audio falls to silence (pause), and reset forgets it", () => {
  const a = new Analyzer()
  feed(a, sine(440, 0.5))
  assert.equal(a.features(a.position + FFT_SIZE).rms, 0)
  assert.ok(a.features(a.position).rms > 0.3)
  a.reset()
  assert.equal(a.position, 0)
  assert.equal(a.features(FFT_SIZE).rms, 0)
})

test("pushStereo mixes to mono", () => {
  const a = new Analyzer()
  const tone = sine(440, 0.1)
  for (let i = 0; i + 960 <= tone.length; i += 960) a.pushStereo(stereo(tone.subarray(i, i + 960)))
  assert.equal(a.position, Math.floor(tone.length / 960) * 960)
  assert.ok(Math.abs(a.features(a.position).rms - 0.5 / Math.SQRT2) < 0.02)
})

test("the ring wraps: old audio is overwritten, recent audio is kept", () => {
  const a = new Analyzer()
  feed(a, sine(440, 3)) // longer than the ring
  assert.ok(a.features(a.position).rms > 0.3)
  assert.equal(a.features(FFT_SIZE).rms, 0) // overwritten long ago: silence, not stale data
})

test("the waveform starts at a rising zero crossing, so a steady tone doesn't drift", () => {
  const a = new Analyzer()
  const tone = sine(440, 1)
  const starts: number[] = []
  for (let i = 0; i + 800 <= tone.length; i += 800) {
    a.push(tone.subarray(i, i + 800)) // 60 fps worth of samples per frame
    const f = a.features(a.position)
    if (a.position < FFT_SIZE) continue
    assert.equal(f.waveform.length, WAVEFORM_SIZE)
    assert.ok(f.waveform[0]! >= 0 && f.waveform[0]! < 0.05, `starts at ${f.waveform[0]}`)
    assert.ok(f.waveform[1]! > f.waveform[0]!, "rising")
    starts.push(f.waveform[10]!)
  }
  const spread = Math.max(...starts) - Math.min(...starts)
  assert.ok(spread < 0.05, `the 10th sample moves by ${spread}`)
})

test("kicks trigger beats; a steady tone doesn't", () => {
  // 120 BPM: a short noisy burst every 500 ms over a quiet tone.
  const secs = 4
  const mono = sine(220, secs, 0.05)
  let seed = 1
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
  for (let beat = 0.5; beat < secs; beat += 0.5) {
    const at = Math.round(beat * SAMPLE_RATE)
    for (let i = 0; i < 2400; i++) mono[at + i] = (mono[at + i] ?? 0) + noise() * 0.8 * (1 - i / 2400)
  }
  const a = new Analyzer()
  let beats = 0
  for (let i = 0; i + 800 <= mono.length; i += 800) {
    a.push(mono.subarray(i, i + 800))
    if (a.features(a.position).beat) beats++
  }
  assert.ok(beats >= 5 && beats <= 8, `${beats} beats for 7 kicks`)

  const steady = new Analyzer()
  const tone = sine(220, secs, 0.5)
  let steadyBeats = 0
  for (let i = 0; i + 800 <= tone.length; i += 800) {
    steady.push(tone.subarray(i, i + 800))
    // The first window ramps up from silence; count only after it is full.
    if (steady.features(steady.position).beat && steady.position > 2 * FFT_SIZE) steadyBeats++
  }
  assert.equal(steadyBeats, 0)
})

test("beats land at the same times at 30 and 60 fps", () => {
  // 120 BPM kicks over a quiet tone, as above.
  const secs = 4
  const mono = sine(220, secs, 0.05)
  let seed = 7
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
  for (let beat = 0.5; beat < secs; beat += 0.5) {
    const at = Math.round(beat * SAMPLE_RATE)
    for (let i = 0; i < 2400; i++) mono[at + i] = (mono[at + i] ?? 0) + noise() * 0.8 * (1 - i / 2400)
  }
  const beatTimes = (fps: number) => {
    const a = new Analyzer(fps)
    const step = SAMPLE_RATE / fps
    const times: number[] = []
    for (let i = 0; i + step <= mono.length; i += step) {
      a.push(mono.subarray(i, i + step))
      if (a.features(a.position).beat) times.push(a.position / SAMPLE_RATE)
    }
    return times
  }
  const at60 = beatTimes(60)
  const at30 = beatTimes(30)
  assert.ok(at60.length >= 5, `${at60.length} beats at 60 fps`)
  assert.equal(at30.length, at60.length, `30 fps: ${at30.join(", ")}; 60 fps: ${at60.join(", ")}`)
  for (let i = 0; i < at30.length; i++) assert.ok(Math.abs(at30[i]! - at60[i]!) <= 1 / 30 + 1e-9, `beat ${i}: ${at30[i]} vs ${at60[i]}`)
})
