// The audio analysis every visualization shares: a ring of recent mono PCM,
// an FFT over a Hann window at the playhead, and the features drawn from it
// (waveform, log-spaced bands, loudness, spectral flux, beats). Pure: no
// canvas, no timers, so it is unit-tested directly.

export const SAMPLE_RATE = 48_000
export const FFT_SIZE = 2048
export const WAVEFORM_SIZE = 1024
export const BAND_COUNT = 64
const BAND_MIN_HZ = 30
const BAND_MAX_HZ = 16_000
/** Normalized levels map this dB range (relative to full scale) to 0..1. */
const DB_FLOOR = -80
/** About 1.4 s of mono audio. */
const RING_SIZE = 1 << 16

export interface AudioFeatures {
  /** WAVEFORM_SIZE samples (-1..1), starting at a rising zero crossing when there is one. */
  waveform: Float32Array
  /** BAND_COUNT log-spaced bands, 0..1 (DB_FLOOR..0 dBFS), smoothed: fast attack, slow release. */
  bands: Float32Array
  /** RMS of the window, 0..1. */
  rms: number
  /** Average band level below 250 Hz, 250 Hz–4 kHz and above 4 kHz, 0..1. */
  bass: number
  mid: number
  treble: number
  /** Spectral flux: how much the spectrum rose since the previous call. */
  flux: number
  /** True on an onset: flux well above its recent average. */
  beat: boolean
}

/** In-place radix-2 FFT. `re` and `im` have the same power-of-two length. */
export function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  const { cos, sin, rev } = tables(n)
  for (let i = 0; i < n; i++) {
    const j = rev[i]!
    if (j > i) {
      let t = re[i]!
      re[i] = re[j]!
      re[j] = t
      t = im[i]!
      im[i] = im[j]!
      im[j] = t
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1
    const step = n / size
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]!
        const wi = -sin[k * step]!
        const a = start + k
        const b = a + half
        const xr = re[b]! * wr - im[b]! * wi
        const xi = re[b]! * wi + im[b]! * wr
        re[b] = re[a]! - xr
        im[b] = im[a]! - xi
        re[a] = re[a]! + xr
        im[a] = im[a]! + xi
      }
    }
  }
}

const tableCache = new Map<number, { cos: Float32Array; sin: Float32Array; rev: Uint32Array }>()
function tables(n: number) {
  let t = tableCache.get(n)
  if (t) return t
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`FFT size ${n} is not a power of two`)
  const cos = new Float32Array(n / 2)
  const sin = new Float32Array(n / 2)
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n)
    sin[i] = Math.sin((2 * Math.PI * i) / n)
  }
  const bits = Math.log2(n)
  const rev = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    rev[i] = r
  }
  t = { cos, sin, rev }
  tableCache.set(n, t)
  return t
}

/** Bin ranges [lo, hi] for each band, log-spaced; every band gets at least one bin. */
export function bandBins(fftSize = FFT_SIZE, count = BAND_COUNT, sampleRate = SAMPLE_RATE): Array<[number, number]> {
  const hz = sampleRate / fftSize
  const ratio = BAND_MAX_HZ / BAND_MIN_HZ
  const out: Array<[number, number]> = []
  for (let b = 0; b < count; b++) {
    const f0 = BAND_MIN_HZ * ratio ** (b / count)
    const f1 = BAND_MIN_HZ * ratio ** ((b + 1) / count)
    const lo = Math.max(1, Math.round(f0 / hz))
    const hi = Math.max(lo, Math.round(f1 / hz) - 1)
    out.push([lo, Math.min(hi, fftSize / 2 - 1)])
  }
  return out
}

/** Center frequency of a band, Hz. */
export function bandHz(b: number, count = BAND_COUNT) {
  return BAND_MIN_HZ * (BAND_MAX_HZ / BAND_MIN_HZ) ** ((b + 0.5) / count)
}

const toLevel = (amp: number) => Math.min(1, Math.max(0, (20 * Math.log10(amp + 1e-9) - DB_FLOOR) / -DB_FLOOR))

/**
 * The animation constants were tuned at 60 frames a second. These convert a
 * per-frame decay factor `k` or smoothing step `a` to a step of `dt` seconds,
 * so the look doesn't change with the frame rate.
 */
export const decay = (k: number, dt: number) => k ** (dt * 60)
export const ease = (a: number, dt: number) => 1 - (1 - a) ** (dt * 60)

export class Analyzer {
  private readonly ring = new Float32Array(RING_SIZE)
  /** Mono samples pushed so far (the sample index after the newest one). */
  private written = 0
  private readonly window = new Float32Array(FFT_SIZE)
  private readonly hann = new Float32Array(FFT_SIZE)
  private readonly re = new Float32Array(FFT_SIZE)
  private readonly im = new Float32Array(FFT_SIZE)
  private readonly levels = new Float32Array(FFT_SIZE / 2)
  private readonly prevLevels = new Float32Array(FFT_SIZE / 2)
  private readonly bins = bandBins()
  private readonly bandOf: Array<"bass" | "mid" | "treble"> = []
  private readonly smoothed = new Float32Array(BAND_COUNT)
  private readonly waveform = new Float32Array(WAVEFORM_SIZE)
  private fluxHistory: number[] = []
  private sinceBeat = Infinity
  private readonly attack: number
  private readonly release: number
  /** About a second of flux history, the shortest gap between beats (200 ms) and the history needed first, in calls. */
  private readonly historyCalls: number
  private readonly beatGapCalls: number
  private readonly minHistory: number

  /** `fps`: how often `features` is called (the frame rate). */
  constructor(fps = 60) {
    const dt = 1 / fps
    this.attack = ease(0.7, dt)
    this.release = ease(0.12, dt)
    this.historyCalls = Math.max(10, Math.round(fps))
    this.beatGapCalls = Math.max(1, Math.round(0.2 * fps))
    this.minHistory = Math.max(3, Math.round(fps / 6))
    for (let i = 0; i < FFT_SIZE; i++) this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1))
    for (let b = 0; b < BAND_COUNT; b++) {
      const f = bandHz(b)
      this.bandOf.push(f < 250 ? "bass" : f < 4000 ? "mid" : "treble")
    }
  }

  /** Samples pushed so far. */
  get position() {
    return this.written
  }

  /** Adds interleaved stereo 16-bit PCM (as the player writes it), mixed to mono. */
  pushStereo(pcm: Int16Array) {
    const mono = new Float32Array(pcm.length >> 1)
    for (let i = 0; i < mono.length; i++) mono[i] = (pcm[2 * i]! + pcm[2 * i + 1]!) / 65536
    this.push(mono)
  }

  /** Adds mono samples (-1..1). */
  push(mono: Float32Array) {
    for (let i = 0; i < mono.length; i++) this.ring[(this.written + i) & (RING_SIZE - 1)] = mono[i]!
    this.written += mono.length
  }

  /** Forgets the audio (skip, stop): the next features fall to silence. */
  reset() {
    this.ring.fill(0)
    this.written = 0
    this.prevLevels.fill(0)
    this.fluxHistory = []
    this.sinceBeat = Infinity
  }

  /**
   * Features of the FFT_SIZE samples ending at sample `at` (the playhead).
   * Samples not pushed yet, or already overwritten, count as silence.
   */
  features(at: number): AudioFeatures {
    const start = Math.round(at) - FFT_SIZE
    const oldest = this.written - RING_SIZE
    let sumSq = 0
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = start + i
      const v = s >= 0 && s >= oldest && s < this.written ? this.ring[s & (RING_SIZE - 1)]! : 0
      this.window[i] = v
      sumSq += v * v
      this.re[i] = v * this.hann[i]!
      this.im[i] = 0
    }
    fft(this.re, this.im)

    // A full-scale sine peaks at N/4 with a Hann window: scale to 0 dBFS.
    const scale = 4 / FFT_SIZE
    let flux = 0
    for (let k = 1; k < FFT_SIZE / 2; k++) {
      const level = toLevel(Math.hypot(this.re[k]!, this.im[k]!) * scale)
      const rise = level - this.prevLevels[k]!
      if (rise > 0) flux += rise
      this.prevLevels[k] = level
      this.levels[k] = level
    }
    flux /= FFT_SIZE / 2

    const sums = { bass: 0, mid: 0, treble: 0 }
    const counts = { bass: 0, mid: 0, treble: 0 }
    for (let b = 0; b < BAND_COUNT; b++) {
      const [lo, hi] = this.bins[b]!
      let peak = 0
      for (let k = lo; k <= hi; k++) peak = Math.max(peak, this.levels[k]!)
      const prev = this.smoothed[b]!
      this.smoothed[b] = peak > prev ? prev + (peak - prev) * this.attack : prev + (peak - prev) * this.release
      const group = this.bandOf[b]!
      sums[group] += this.smoothed[b]!
      counts[group]++
    }

    const rms = Math.sqrt(sumSq / FFT_SIZE)
    const beat = this.detectBeat(flux, rms)
    this.fillWaveform()
    return {
      waveform: this.waveform,
      bands: this.smoothed,
      rms,
      bass: sums.bass / Math.max(1, counts.bass),
      mid: sums.mid / Math.max(1, counts.mid),
      treble: sums.treble / Math.max(1, counts.treble),
      flux,
      beat,
    }
  }

  /** An onset: flux above mean + 1.5σ of about the last second, at most every 200 ms. */
  private detectBeat(flux: number, rms: number): boolean {
    const h = this.fluxHistory
    let beat = false
    this.sinceBeat++
    if (h.length >= this.minHistory && rms > 0.01) {
      const mean = h.reduce((a, b) => a + b, 0) / h.length
      const sd = Math.sqrt(h.reduce((a, b) => a + (b - mean) ** 2, 0) / h.length)
      if (flux > mean + 1.5 * sd + 0.005 && this.sinceBeat >= this.beatGapCalls) {
        beat = true
        this.sinceBeat = 0
      }
    }
    h.push(flux)
    if (h.length > this.historyCalls) h.shift()
    return beat
  }

  /** The last WAVEFORM_SIZE·2 window samples, starting at the first rising zero crossing. */
  private fillWaveform() {
    const from = FFT_SIZE - 2 * WAVEFORM_SIZE
    let trigger = from
    for (let i = from + 1; i < from + WAVEFORM_SIZE; i++) {
      if (this.window[i - 1]! < 0 && this.window[i]! >= 0) {
        trigger = i
        break
      }
    }
    this.waveform.set(this.window.subarray(trigger, trigger + WAVEFORM_SIZE))
  }
}
