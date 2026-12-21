// Liquid silk. Each fold is a family of curves around the same audio trace.
// Signed width lets the near and far hems cross as the fabric turns.
import { createCanvas, type Canvas, type CanvasGradient, type CanvasPattern, type SKRSContext2D } from "@napi-rs/canvas"
import { decay, ease, type AudioFeatures } from "./analysis.ts"
import { SoftUpscaler } from "./upscale.ts"
import type { FrameInfo, Visualization } from "./visualizations.ts"

const N = 144
const palettes = [
  ["#792aff", "#ff128d", "#ff2941", "#ffb725", "#ff166c"],
  ["#f92246", "#ff9814", "#ff2869", "#dd14af", "#722aff"],
  ["#9214ed", "#ff1358", "#ff8021", "#ff195b", "#bd16fa"],
]

/**
 * A thin line as a 1-pixel one with the same ink: Skia draws lines up to one
 * pixel wide on its hairline path, several times cheaper than stroking a
 * 1.5 px outline (the hems were most of the scene's cost at 1080p).
 */
function hairline(ctx: SKRSContext2D, width: number, alpha: number) {
  ctx.lineWidth = Math.min(1, width)
  ctx.globalAlpha = Math.min(1, alpha * Math.max(1, width))
}

/**
 * A horizontal gradient as an image pattern: the gradient drawn once into a
 * one-pixel-high strip, then repeated down. Same colours, but Skia samples an
 * unscaled image far faster than it evaluates a gradient per pixel (the silk's
 * folds and hems took about half the time with the pattern).
 */
class GradientStrip {
  private strip?: { canvas: Canvas; ctx: SKRSContext2D }
  private key = ""
  private cached?: CanvasPattern

  /** The pattern for a gradient from x0 to x1 (default the full width) with the stops `stops` adds; `key` names them. */
  pattern(ctx: SKRSContext2D, w: number, key: string, stops: (g: CanvasGradient) => void, x0 = 0, x1 = w): CanvasPattern {
    const width = Math.max(1, Math.round(w))
    const fullKey = `${width}|${x0}|${x1}|${key}`
    if (this.cached && this.key === fullKey) return this.cached
    if (!this.strip || this.strip.canvas.width !== width) {
      const canvas = createCanvas(width, 1)
      this.strip = { canvas, ctx: canvas.getContext("2d") }
    }
    const s = this.strip.ctx
    const g = s.createLinearGradient(x0, 0, x1, 0)
    stops(g)
    s.globalCompositeOperation = "copy"
    s.fillStyle = g
    s.fillRect(0, 0, width, 1)
    this.cached = ctx.createPattern(this.strip.canvas, "repeat-y")!
    this.key = fullKey
    return this.cached
  }
}

export class Waveform implements Visualization {
  readonly name = "waveform"
  private bg = createCanvas(160, 90)
  private readonly upscale = new SoftUpscaler()
  private readonly dyeStrip = new GradientStrip()
  private readonly shineStrip = new GradientStrip()
  private trace = new Float32Array(N + 1)
  private center = new Float32Array(N + 1)
  private span = new Float32Array(N + 1)
  private sparks = Array.from({ length: 64 }, () => ({ x: 0, y: 0, life: 0, speed: 0 }))
  private cursor = 0
  private seed = 0
  private peak = 0.2
  private kick = 0
  private lastTime = 0

  reset(seed: number) {
    this.seed = seed
    this.peak = 0.2
    this.kick = this.lastTime = this.cursor = 0
    this.trace.fill(0)
    for (const s of this.sparks) s.life = 0
  }

  render(ctx: SKRSContext2D, f: AudioFeatures, at: FrameInfo) {
    const { width: w, height: h, time: t } = at
    const dt = Math.max(0, t - this.lastTime)
    this.lastTime = t
    this.kick = f.beat ? 1 : this.kick * decay(0.94, dt)
    const phase = t * 1.25 + this.seed * Math.PI * 2
    const colors = palettes[Math.floor(this.seed * palettes.length) % palettes.length]!
    const energy = Math.min(1, Math.sqrt(f.rms * 4))
    const b = this.bg.getContext("2d")
    b.fillStyle = "#100419"
    b.fillRect(0, 0, 160, 90)
    for (let j = 0; j < 3; j++) {
      const x = 26 + j * 54 + 16 * Math.sin(phase * 0.4 + j)
      const y = 45 + 13 * Math.cos(phase + j * 3)
      const glow = b.createRadialGradient(x, y, 0, x, y, 47)
      glow.addColorStop(0, colors[j + 1]!)
      glow.addColorStop(1, colors[j + 1]! + "00")
      b.globalAlpha = 0.09 + energy * 0.29 + f.bass * 0.13
      b.fillStyle = glow
      b.fillRect(0, 0, 160, 90)
    }
    b.globalAlpha = 1
    ctx.save()
    this.upscale.draw(ctx, this.bg, w, h)
    at.mark?.("background")
    ctx.globalCompositeOperation = "lighter"
    const dye = this.dyeStrip.pattern(ctx, w, colors.join(), (g) => colors.forEach((color, i) => g.addColorStop(i / 4, color)))
    ctx.fillStyle = ctx.strokeStyle = dye
    ctx.lineJoin = "round"

    // Smooth in sample space and time so noisy passages don't shred the folds.
    const samples = f.waveform
    this.peak = Math.max(0.05, this.peak * decay(0.995, dt))
    for (const v of samples) this.peak = Math.max(this.peak, Math.abs(v))
    const mix = at.frame === 0 ? 1 : ease(0.27, dt)
    for (let i = 0; i <= N; i++) {
      const k = Math.floor(i * (samples.length - 1) / N)
      let sum = 0
      for (let j = -12; j <= 12; j++) sum += (samples[k + j] ?? 0) * (13 - Math.abs(j))
      this.trace[i] = this.trace[i]! * (1 - mix) + mix * sum / (169 * this.peak)
    }

    const path = (u: number, reverse = false) => {
      if (!reverse) ctx.beginPath()
      for (let p = 0; p <= N; p++) {
        const i = reverse ? N - p : p
        const x = w * i / N
        const y = h * (this.center[i]! + u * this.span[i]!)
        if (!reverse && !p) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
    }
    for (let layer = 0; layer < 2; layer++) {
      const a = phase + layer * 2.4
      for (let i = 0; i <= N; i++) {
        const x = i / N
        const edge = Math.sin(Math.PI * x)
        const twist = 10 * x - a + (0.6 + f.mid) * Math.sin(6 * x + a)
        this.center[i] = 0.5 + (0.25 + 0.75 * edge) * (
          (0.023 + energy * 0.102) * Math.sin(8 * x + a) +
          0.046 * energy * Math.sin(15 * x - a) + 0.115 * this.trace[i]!)
        this.span[i] = (0.18 + edge * 0.82) * Math.cos(twist) *
          (0.014 + energy * 0.075 + f.bass * 0.095 + this.kick * 0.055)
      }
      const light = (layer ? 1 : 0.55) * (0.38 + energy * 0.62)
      // Nested translucent folds concentrate colour along the leading hem.
      for (const u of [-1, 0.45, 0.88]) {
        path(u)
        path(1, true)
        ctx.globalAlpha = light * 0.27
        ctx.fill()
      }
      at.mark?.("folds")
      for (let j = 0; j <= 8; j++) {
        path(1 - 2 * (j / 8) ** 1.5)
        const alpha = light * (j === 0 ? 1 : j === 8 ? 0.65 : 0.13 + f.treble * 0.24)
        if (j === 0) {
          ctx.globalAlpha = alpha
          ctx.lineWidth = h * 0.004
        } else hairline(ctx, h * 0.0014, alpha)
        ctx.stroke()
      }
      at.mark?.("hems")
      path(1)
      // A short glint travels down the hem as the kick releases.
      const front = w * (1 - this.kick)
      const peak = `rgba(255,245,220,${0.6 + 0.4 * this.kick})`
      ctx.strokeStyle = this.shineStrip.pattern(ctx, w, `${Math.round(front)}|${peak}`, (g) => {
        g.addColorStop(0, "#ffe5bb99")
        g.addColorStop(0.5, peak)
        g.addColorStop(1, "#ffe5bb99")
      }, front - w * 0.18, front + w * 0.18)
      ctx.globalAlpha = light * (0.52 + f.treble * 0.45)
      ctx.lineWidth = h * 0.0018
      ctx.stroke()
      ctx.strokeStyle = dye
      at.mark?.("glint")
    }

    // One bar per smoothed FFT band, bass on the left. Keep the bright
    // tips distinct from the ribbon even where a fold dips into the bars.
    const step = w / f.bands.length
    const base = h * 0.98
    const cap = Math.max(1, h * 0.003)
    ctx.globalAlpha = 0.8
    ctx.beginPath()
    for (let i = 0; i < f.bands.length; i++) {
      const height = h * 0.19 * f.bands[i]! ** 2
      if (height < cap) continue
      const x = (i + 0.15) * step
      ctx.rect(x, base - height, step * 0.7, height)
      ctx.fillRect(x, base - height, step * 0.7, cap)
    }
    ctx.globalAlpha = 0.58 + this.kick * 0.16
    ctx.fill()
    at.mark?.("bars")

    if (f.beat) {
      for (let j = 0; j < 16; j++) {
        const s = this.sparks[this.cursor++ % this.sparks.length]!
        s.x = 0.1 + 0.8 * ((this.cursor * 0.618034 + this.seed) % 1)
        const i = Math.round(s.x * N)
        s.y = this.center[i]! + this.span[i]!
        s.speed = Math.sin(this.cursor * 2.7) * 0.36
        s.life = 1
      }
    }
    ctx.fillStyle = "#ffce91"
    for (const s of this.sparks) {
      if (s.life <= 0) continue
      const size = h * 0.0035 * s.life
      ctx.globalAlpha = s.life
      ctx.fillRect(s.x * w, s.y * h, size, size)
      s.y += s.speed * dt
      s.x += dt * 0.055
      s.life -= dt * 1.3
    }
    ctx.restore()
    at.mark?.("sparks")
  }
}
