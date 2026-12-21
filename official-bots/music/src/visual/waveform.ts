// An oscilloscope-style waveform with glowing trails. The line follows the
// time-domain samples; the FFT features drive it: bass widens the line, a
// beat kicks the hue, treble lights a faint mirrored echo, and the bands
// draw a low spectrum strip along the bottom.

import type { SKRSContext2D } from "@napi-rs/canvas"
import { BAND_COUNT, decay, ease, type AudioFeatures } from "./analysis.ts"
import type { FrameInfo, Visualization } from "./visualizations.ts"

/** Points drawn per line (the waveform has more samples; every other one is plenty at 720p). */
const POINTS = 512

export class Waveform implements Visualization {
  readonly name = "waveform"
  private hue = 200
  private hueKick = 0
  /** Slowly decaying peak, so quiet songs still fill the screen. */
  private peak = 0.2
  private clear = true
  private lastTime = 0

  reset(seed: number) {
    this.lastTime = 0
    this.hue = seed * 360
    this.hueKick = 0
    this.peak = 0.2
    this.clear = true
  }

  render(ctx: SKRSContext2D, f: AudioFeatures, at: FrameInfo) {
    const { width: w, height: h } = at
    const dt = Math.min(0.1, Math.max(0, at.time - this.lastTime))
    this.lastTime = at.time
    // Trails: fade the previous frame instead of clearing it.
    ctx.globalCompositeOperation = "source-over"
    ctx.fillStyle = this.clear ? "rgb(6, 7, 14)" : `rgba(6, 7, 14, ${ease(0.3, dt)})`
    ctx.fillRect(0, 0, w, h)
    this.clear = false

    if (f.beat) this.hueKick = 50
    this.hueKick *= decay(0.92, dt)
    const hue = (this.hue + at.time * 10 + this.hueKick) % 360

    let peak = 0
    for (let i = 0; i < f.waveform.length; i++) peak = Math.max(peak, Math.abs(f.waveform[i]!))
    this.peak = Math.max(peak, this.peak * decay(0.995, dt), 0.05)

    const mid = h * 0.45
    const amp = (h * 0.32) / this.peak
    // A quiet "breath" so silence still moves a little.
    const breath = Math.sin(at.time * 1.7) * 3

    const line = (scale: number, offsetY: number) => {
      ctx.beginPath()
      const n = f.waveform.length
      for (let p = 0; p < POINTS; p++) {
        const i = Math.floor((p * (n - 1)) / (POINTS - 1))
        // Taper the ends so the line fades into the edges.
        const edge = Math.sin((Math.PI * p) / (POINTS - 1))
        const x = (p / (POINTS - 1)) * w
        const y = mid + offsetY + (f.waveform[i]! * amp * scale + breath) * edge
        if (p === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
    }

    ctx.lineJoin = "round"
    ctx.lineCap = "round"
    ctx.globalCompositeOperation = "lighter"

    // Mirrored echo, lit by the treble.
    line(-0.6, 0)
    ctx.strokeStyle = `hsla(${(hue + 180) % 360}, 90%, 60%, ${0.08 + f.treble * 0.35})`
    ctx.lineWidth = 3
    ctx.stroke()

    // Main line: wide soft glow, medium halo, bright core.
    line(1, 0)
    const bass = f.bass
    ctx.strokeStyle = `hsla(${hue}, 100%, 55%, 0.12)`
    ctx.lineWidth = 14 + bass * 40
    ctx.stroke()
    ctx.strokeStyle = `hsla(${hue}, 100%, 62%, 0.3)`
    ctx.lineWidth = 6 + bass * 12
    ctx.stroke()
    ctx.strokeStyle = `hsla(${hue}, 100%, ${78 + this.hueKick * 0.3}%, 1)`
    ctx.lineWidth = 2 + bass * 3
    ctx.stroke()

    // Spectrum strip along the bottom.
    ctx.globalCompositeOperation = "source-over"
    const barW = w / BAND_COUNT
    const base = h - 8
    for (let b = 0; b < BAND_COUNT; b++) {
      const v = f.bands[b]!
      const barH = v * v * h * 0.22
      if (barH < 1) continue
      ctx.fillStyle = `hsla(${(hue + (b / BAND_COUNT) * 90) % 360}, 90%, 60%, 0.5)`
      ctx.fillRect(b * barW + 1, base - barH, barW - 2, barH)
    }
  }
}
