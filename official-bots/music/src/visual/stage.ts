// "Stage": a concert backdrop with the song's lyrics karaoke-style.
//
// Layers, back to front:
//   - aurora: big soft colour blobs drifting on Lissajous paths, light rays
//     turning slowly, a vignette. Drawn on a canvas 1/8 the size and scaled
//     up, so it is soft and costs little CPU at 1080p;
//   - a warp starfield that speeds up with the music, beat shockwaves, and a
//     mirrored spectrum along the bottom;
//   - text. With word-timed lyrics, each word lights up as it is sung (a
//     colour wipe and a pop); with line-timed lyrics, the whole line lights
//     and pops when it starts. The next line waits dimmed below, the last one
//     fades away above; between lines the sung one stays up. Lit text gets a
//     glow: the same text drawn on a canvas 1/6 the size, blurred there and
//     scaled up (cheap: no shadowBlur at full size). A word's pop and shine
//     ease out after it is sung. Before the first line and without lyrics:
//     the title. After the last line: only the scene.

import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas"
import { lineAt, type LyricLine } from "../lyrics.ts"
import { BAND_COUNT, decay, ease, type AudioFeatures } from "./analysis.ts"
import { SoftUpscaler } from "./upscale.ts"
import type { FrameInfo, SongState, Visualization } from "./visualizations.ts"

const FAMILY = "Montserrat, 'DejaVu Sans', sans-serif"
const font = (weight: number, px: number) => `${weight} ${Math.round(px)}px ${FAMILY}`
const BG_SCALE = 8
const GLOW_SCALE = 6
const PARTICLES = 140
const BLOBS = 5
/** A sung line stays up this long into a break, then fades out over FADE_MS. */
const HOLD_MS = 5000
const FADE_MS = 800
/** How long a sung word keeps shining after its end. */
const SHINE_FADE_MS = 450
/** The glow's blur, in pixels of its small canvas (×GLOW_SCALE at full size). */
const GLOW_BLUR = 1.5

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2
/** 0 → 1 in `rise` ms, then back to 0 over `fall` ms: the "pop" of a word or line. */
const bump = (t: number, rise: number, fall: number) => (t < 0 ? 0 : t < rise ? easeOutCubic(t / rise) : clamp01(1 - (t - rise) / fall) ** 2)

/** Splits words (by width) into rows no wider than maxWidth. Returns each row's first word index. */
/**
 * The smallest box around the pixels that aren't fully transparent, one pixel
 * wider on each side (so scaling it up blends its edge into nothing, as the
 * whole image would), or null when all of it is transparent.
 */
export function inkBox(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  let top = -1
  let bottom = -1
  let left = width
  let right = -1
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    let first = -1
    let last = -1
    for (let x = 0; x < width; x++) {
      if (rgba[row + x * 4 + 3] !== 0) {
        if (first < 0) first = x
        last = x
      }
    }
    if (first < 0) continue
    if (top < 0) top = y
    bottom = y
    left = Math.min(left, first)
    right = Math.max(right, last)
  }
  if (top < 0) return null
  const x = Math.max(0, left - 1)
  const y = Math.max(0, top - 1)
  return { x, y, w: Math.min(width, right + 2) - x, h: Math.min(height, bottom + 2) - y }
}

export function wrapRows(widths: readonly number[], space: number, maxWidth: number): number[] {
  const starts: number[] = []
  let rowWidth = 0
  widths.forEach((w, i) => {
    if (i === 0 || rowWidth + space + w > maxWidth) {
      starts.push(i)
      rowWidth = w
    } else rowWidth += space + w
  })
  return starts
}

interface Placed {
  text: string
  /** Left edge relative to the row's centre, and width. */
  x: number
  w: number
}
interface Layout {
  px: number
  rowHeight: number
  /** Rows of words; each word keeps its index in the line. */
  rows: Array<{ y: number; words: Array<Placed & { i: number }> }>
  height: number
}

/** A small seeded random generator (mulberry32): the same song looks the same. */
function rng(seed: number) {
  let a = Math.floor(seed * 2 ** 32) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

export class Stage implements Visualization {
  readonly name = "stage"
  readonly lyrics = true

  private hue = 280
  private kick = 0
  private energy = 0
  private lastTime = 0
  private blobs: Array<{ sx: number; sy: number; ph: number; size: number; dh: number }> = []
  private particles: Array<{ a: number; d: number; v: number }> = []
  private rings: number[] = []
  private bg: { canvas: Canvas; ctx: SKRSContext2D } | null = null
  private readonly upscale = new SoftUpscaler()
  private glow: { canvas: Canvas; ctx: SKRSContext2D } | null = null
  private glowSoft: { canvas: Canvas; ctx: SKRSContext2D } | null = null
  private layouts = new Map<string, Layout>()
  private titleCache = new Map<string, { text: string; px: number }>()

  constructor() {
    this.reset(Math.random())
  }

  reset(seed: number) {
    const r = rng(seed)
    this.hue = seed * 360
    this.kick = 0
    this.energy = 0
    this.lastTime = 0
    this.rings = []
    this.layouts.clear()
    this.titleCache.clear()
    this.blobs = Array.from({ length: BLOBS }, (_, i) => ({
      sx: 0.07 + r() * 0.12,
      sy: 0.05 + r() * 0.1,
      ph: r() * Math.PI * 2,
      size: 0.35 + r() * 0.3,
      // Two blobs in the main hue, the others its neighbours and complement.
      dh: [0, 0, 45, 180, -60][i % 5]!,
    }))
    this.particles = Array.from({ length: PARTICLES }, () => ({ a: r() * Math.PI * 2, d: r(), v: 0.4 + r() * 1.2 }))
  }

  render(ctx: SKRSContext2D, f: AudioFeatures, at: FrameInfo) {
    const { width: w, height: h, song } = at
    const dt = Math.min(0.1, Math.max(0, at.time - this.lastTime))
    this.lastTime = at.time
    // Fast attack, slow release: the scene swells with the music.
    const level = Math.min(1, f.rms * 2.2 + f.bass * 0.5)
    this.energy += (level - this.energy) * ease(level > this.energy ? 0.35 : 0.04, dt)
    if (f.beat) {
      this.kick = 1
      this.rings.push(at.time)
      if (this.rings.length > 6) this.rings.shift()
    }
    this.kick *= decay(0.9, dt)
    const hue = (this.hue + at.time * 6) % 360

    this.drawBackground(ctx, w, h, at.time, hue, f)
    at.mark?.("background")
    this.drawParticles(ctx, w, h, dt, hue)
    at.mark?.("particles")
    this.drawRings(ctx, w, h, at.time, hue)
    at.mark?.("rings")
    this.drawSpectrum(ctx, w, h, f, hue)
    at.mark?.("spectrum")
    this.drawProgress(ctx, w, h, song, hue)
    at.mark?.("progress")
    this.drawText(ctx, w, h, song, hue, f)
    at.mark?.("text")
  }

  // ---- background --------------------------------------------------------

  private drawBackground(ctx: SKRSContext2D, w: number, h: number, t: number, hue: number, f: AudioFeatures) {
    const bw = Math.ceil(w / BG_SCALE)
    const bh = Math.ceil(h / BG_SCALE)
    if (!this.bg || this.bg.canvas.width !== bw || this.bg.canvas.height !== bh) {
      const canvas = createCanvas(bw, bh)
      this.bg = { canvas, ctx: canvas.getContext("2d") }
    }
    const b = this.bg.ctx
    b.globalCompositeOperation = "source-over"
    b.globalAlpha = 1
    b.fillStyle = `hsl(${hue}, 60%, ${4 + this.kick * 5}%)`
    b.fillRect(0, 0, bw, bh)

    b.globalCompositeOperation = "lighter"
    for (const [i, o] of this.blobs.entries()) {
      const x = bw * (0.5 + 0.45 * Math.sin(t * o.sx * 2 + o.ph))
      const y = bh * (0.5 + 0.42 * Math.cos(t * o.sy * 2 + o.ph * 1.7))
      const r = bw * o.size * (0.85 + this.energy * 0.45 + (i === 0 ? this.kick * 0.2 : 0))
      const bh2 = (hue + o.dh + 360) % 360
      const alpha = 0.16 + this.energy * 0.28 + this.kick * 0.12
      const g = b.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, `hsla(${bh2}, 95%, 58%, ${alpha})`)
      g.addColorStop(0.5, `hsla(${bh2}, 95%, 45%, ${alpha * 0.35})`)
      g.addColorStop(1, `hsla(${bh2}, 95%, 40%, 0)`)
      b.fillStyle = g
      b.fillRect(0, 0, bw, bh)
    }

    // Light rays from the centre, turning slowly, brighter with the mids.
    const cx = bw / 2
    const cy = bh * 0.46
    const R = Math.hypot(bw, bh)
    const rays = 14
    b.save()
    b.translate(cx, cy)
    b.rotate(t * 0.06)
    b.fillStyle = `hsla(${(hue + 30) % 360}, 90%, 75%, ${0.025 + f.mid * 0.08 + this.kick * 0.04})`
    b.beginPath()
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2
      b.moveTo(0, 0)
      b.lineTo(Math.cos(a - 0.06) * R, Math.sin(a - 0.06) * R)
      b.lineTo(Math.cos(a + 0.06) * R, Math.sin(a + 0.06) * R)
      b.closePath()
    }
    b.fill()
    b.restore()

    // Vignette.
    b.globalCompositeOperation = "source-over"
    const v = b.createRadialGradient(cx, cy, bh * 0.3, cx, cy, R * 0.6)
    v.addColorStop(0, "rgba(0, 0, 0, 0)")
    v.addColorStop(1, "rgba(0, 0, 0, 0.65)")
    b.fillStyle = v
    b.fillRect(0, 0, bw, bh)

    ctx.globalCompositeOperation = "source-over"
    ctx.globalAlpha = 1
    this.upscale.draw(ctx, this.bg.canvas, w, h)
  }

  private drawParticles(ctx: SKRSContext2D, w: number, h: number, dt: number, hue: number) {
    const cx = w / 2
    const cy = h * 0.46
    const R = Math.hypot(w, h) / 2
    const speed = 0.06 + this.energy * 0.9 + this.kick * 0.8
    const scale = h / 1080
    ctx.globalCompositeOperation = "lighter"
    ctx.lineCap = "round"
    // Two passes: far (thin, dim) and near (thick, bright).
    for (const near of [false, true]) {
      ctx.beginPath()
      for (let i = near ? 1 : 0; i < this.particles.length; i += 2) {
        const p = this.particles[i]!
        p.d += dt * speed * p.v * (0.15 + p.d)
        if (p.d > 1.1) {
          p.d = 0.02 + Math.random() * 0.1
          p.a = Math.random() * Math.PI * 2
        }
        const len = (0.004 + speed * 0.06) * p.d
        const c = Math.cos(p.a)
        const s = Math.sin(p.a)
        ctx.moveTo(cx + c * p.d * R, cy + s * p.d * R)
        ctx.lineTo(cx + c * (p.d + len) * R, cy + s * (p.d + len) * R)
      }
      ctx.strokeStyle = near ? `hsla(${(hue + 300) % 360}, 100%, 82%, 0.75)` : `hsla(${(hue + 180) % 360}, 90%, 80%, 0.45)`
      ctx.lineWidth = (near ? 3.2 : 1.6) * scale
      ctx.stroke()
    }
  }

  private drawRings(ctx: SKRSContext2D, w: number, h: number, t: number, hue: number) {
    const cx = w / 2
    const cy = h * 0.46
    const life = 1.3
    this.rings = this.rings.filter((born) => t - born < life)
    ctx.globalCompositeOperation = "lighter"
    for (const born of this.rings) {
      const age = (t - born) / life
      const r = h * (0.18 + easeOutCubic(age) * 0.75)
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.strokeStyle = `hsla(${(hue + 300) % 360}, 100%, 70%, ${(1 - age) ** 2 * 0.45})`
      ctx.lineWidth = (1 - age) * 14 * (h / 1080) + 1
      ctx.stroke()
    }
  }

  private drawSpectrum(ctx: SKRSContext2D, w: number, h: number, f: AudioFeatures, hue: number) {
    const cx = w / 2
    const barW = w / 2 / BAND_COUNT
    const base = h
    const g = ctx.createLinearGradient(0, base - h * 0.2, 0, base)
    g.addColorStop(0, `hsla(${(hue + 300) % 360}, 100%, 65%, 0)`)
    g.addColorStop(1, `hsla(${hue}, 100%, 65%, 0.6)`)
    ctx.globalCompositeOperation = "lighter"
    ctx.fillStyle = g
    for (let b = 0; b < BAND_COUNT; b++) {
      const v = f.bands[b]!
      const barH = v * v * h * 0.2
      if (barH < 1) continue
      const gap = barW * 0.25
      ctx.fillRect(cx + b * barW + gap / 2, base - barH, barW - gap, barH)
      ctx.fillRect(cx - (b + 1) * barW + gap / 2, base - barH, barW - gap, barH)
    }
  }

  private drawProgress(ctx: SKRSContext2D, w: number, h: number, song: SongState, hue: number) {
    if (!song.lengthMs || song.ms <= 0) return
    const p = clamp01(song.ms / song.lengthMs)
    const th = Math.max(2, Math.round(h / 270))
    ctx.globalCompositeOperation = "source-over"
    ctx.fillStyle = "rgba(255, 255, 255, 0.12)"
    ctx.fillRect(0, 0, w, th)
    const g = ctx.createLinearGradient(0, 0, w, 0)
    g.addColorStop(0, `hsl(${hue}, 100%, 65%)`)
    g.addColorStop(1, `hsl(${(hue + 300) % 360}, 100%, 70%)`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w * p, th)
  }

  // ---- text ----------------------------------------------------------------

  private glowCtx(w: number, h: number): SKRSContext2D {
    const gw = Math.ceil(w / GLOW_SCALE)
    const gh = Math.ceil(h / GLOW_SCALE)
    if (!this.glow || this.glow.canvas.width !== gw || this.glow.canvas.height !== gh) {
      const canvas = createCanvas(gw, gh)
      this.glow = { canvas, ctx: canvas.getContext("2d") }
    }
    const g = this.glow.ctx
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, gw, gh)
    // Unhinted: hinting snaps the small glyphs to pixels, so a growing word jumps.
    g.textRendering = "geometricPrecision"
    // Draw in full-size coordinates; the transform shrinks it.
    g.setTransform(1 / GLOW_SCALE, 0, 0, 1 / GLOW_SCALE, 0, 0)
    return g
  }

  private layout(ctx: SKRSContext2D, key: string, words: string[], basePx: number, maxWidth: number, maxRows: number): Layout {
    const cacheKey = `${key}|${basePx}|${maxWidth}`
    const cached = this.layouts.get(cacheKey)
    if (cached) return cached
    let px = basePx
    let widths: number[] = []
    let space = 0
    let starts: number[] = []
    for (;;) {
      ctx.font = font(800, px)
      widths = words.map((word) => ctx.measureText(word).width)
      // Wider than a space: the word being sung grows into it.
      space = ctx.measureText(" ").width * 1.6
      starts = wrapRows(widths, space, maxWidth)
      const widest = Math.max(...widths)
      if ((starts.length <= maxRows && widest <= maxWidth) || px <= basePx * 0.45) break
      px *= 0.88
    }
    const rowHeight = px * 1.2
    const rows: Layout["rows"] = starts.map((first, r) => {
      const last = (starts[r + 1] ?? words.length) - 1
      let width = 0
      for (let i = first; i <= last; i++) width += widths[i]! + (i > first ? space : 0)
      let x = -width / 2
      const placed: Array<Placed & { i: number }> = []
      for (let i = first; i <= last; i++) {
        placed.push({ text: words[i]!, x, w: widths[i]!, i })
        x += widths[i]! + space
      }
      return { y: (r - (starts.length - 1) / 2) * rowHeight, words: placed }
    })
    const layout = { px, rowHeight, rows, height: starts.length * rowHeight }
    if (this.layouts.size > 64) this.layouts.clear()
    this.layouts.set(cacheKey, layout)
    return layout
  }

  private lineLayout(ctx: SKRSContext2D, line: LyricLine, idx: number, basePx: number, w: number, maxRows: number) {
    const words = line.words ? line.words.map((x) => x.text) : line.text.split(" ")
    return this.layout(ctx, `L${idx}`, words, basePx, w * 0.84, maxRows)
  }

  private drawText(ctx: SKRSContext2D, w: number, h: number, song: SongState, hue: number, f: AudioFeatures) {
    if (!song.title && !song.lyrics) return
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.globalCompositeOperation = "source-over"
    ctx.textRendering = "geometricPrecision"
    const cx = w / 2
    const cy = h * 0.46
    const lines = song.lyrics?.lines ?? []
    const ms = song.ms
    const idx = lines.length ? lineAt(lines, ms) : -1
    const line = idx >= 0 ? lines[idx]! : null
    const next = lines[idx + 1] ?? null
    const toNext = next ? next.start - ms : Infinity
    const glow = this.glowCtx(w, h)

    if (!line) {
      // The title: no lyrics, or before the first line.
      const nearNext = next && toNext < 3500 ? clamp01((3500 - toNext) / 3500) : 0
      this.drawTitle(ctx, glow, w, h, song, hue, f, 1 - nearNext * 0.6)
      if (next && toNext < 3500) {
        this.drawCountdown(ctx, cx, h * 0.66, toNext, hue, h)
        const nl = this.lineLayout(ctx, next, idx + 1, h * 0.082 * 0.55, w, 2)
        this.paintStatic(ctx, nl, cx, h * 0.76, `rgba(255, 255, 255, ${0.45 * nearNext})`)
      }
    } else {
      // A line stays up, sung, until the next one starts. In a long break
      // (and after the last line) it fades out after HOLD_MS: then only the
      // scene, never the title again.
      const sinceEnd = ms - line.end
      const fade = clamp01((sinceEnd - HOLD_MS) / FADE_MS)
      const basePx = h * 0.082
      const lay = this.lineLayout(ctx, line, idx, basePx, w, 2)
      const enter = clamp01((ms - line.start) / 260)
      if (fade < 1) {
        const scale = (0.9 + 0.1 * easeOutBack(enter)) * (1 - fade * 0.06)
        const alpha = enter * (1 - fade)
        const oy = cy - (1 - enter) * h * 0.03
        ctx.save()
        ctx.globalAlpha = alpha
        ctx.translate(cx, oy)
        ctx.scale(scale, scale)
        this.paintLine(ctx, glow, lay, line, ms, hue, cx, oy, scale, alpha)
        ctx.restore()
      }

      // The line before fades up and away (if it was still up); the next waits below.
      const prev = lines[idx - 1]
      if (prev && ms - line.start < 700 && line.start - prev.end < HOLD_MS) {
        const k = clamp01((ms - line.start) / 700)
        const pl = this.lineLayout(ctx, prev, idx - 1, basePx * 0.5, w, 2)
        this.paintStatic(ctx, pl, cx, cy - lay.height / 2 - pl.height / 2 - h * (0.03 + k * 0.05), `hsla(${hue}, 100%, 88%, ${0.5 * (1 - k)})`)
      }
      if (next && toNext < 6000) {
        const nl = this.lineLayout(ctx, next, idx + 1, basePx * 0.55, w, 2)
        const k = clamp01((6000 - toNext) / 1500)
        this.paintStatic(ctx, nl, cx, cy + lay.height / 2 + nl.height / 2 + h * 0.05, `rgba(255, 255, 255, ${0.4 * k})`)
        if (fade > 0 && toNext < 3500) this.drawCountdown(ctx, cx, cy, toNext, hue, h)
      }
      this.drawCorner(ctx, w, h, song, hue)
    }

    // The glow goes under nothing: added on top, it lights the text and around it.
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = "lighter"
    ctx.globalAlpha = 0.95 + this.kick * 0.05
    ctx.imageSmoothingQuality = "low"
    // Only where the glow is: scaling up the whole frame cost ~6 ms at 1080p
    // (most of it transparent, which adds nothing under "lighter").
    const soft = this.softGlow()
    const box = inkBox(this.glowSoft!.ctx.getImageData(0, 0, soft.width, soft.height).data, soft.width, soft.height)
    if (box) {
      const sx = w / soft.width
      const sy = h / soft.height
      ctx.drawImage(soft, box.x, box.y, box.w, box.h, box.x * sx, box.y * sy, box.w * sx, box.h * sy)
    }
    ctx.restore()
  }

  /**
   * The glow, blurred at its small size. Scaled up as it is, the small text's
   * hard pixels shimmer as words move and pop; the blur makes it a soft halo.
   */
  private softGlow(): Canvas {
    const src = this.glow!.canvas
    if (!this.glowSoft || this.glowSoft.canvas.width !== src.width || this.glowSoft.canvas.height !== src.height) {
      const canvas = createCanvas(src.width, src.height)
      this.glowSoft = { canvas, ctx: canvas.getContext("2d") }
    }
    const s = this.glowSoft.ctx
    s.setTransform(1, 0, 0, 1, 0, 0)
    s.globalCompositeOperation = "copy"
    s.filter = `blur(${GLOW_BLUR}px)`
    s.drawImage(src, 0, 0)
    s.filter = "none"
    // Twice: a wide soft halo plus the sharper glow around the letters.
    s.globalCompositeOperation = "lighter"
    s.globalAlpha = 0.6
    s.drawImage(src, 0, 0)
    s.globalAlpha = 1
    s.globalCompositeOperation = "source-over"
    return this.glowSoft.canvas
  }

  /**
   * The current line, drawn around (0, 0) in `ctx` (already translated to the
   * line's centre and scaled). The glow pass draws the lit parts at the same
   * place in full-size coordinates: (ox, oy) is the centre, `scale` the scale.
   */
  private paintLine(ctx: SKRSContext2D, glow: SKRSContext2D, lay: Layout, line: LyricLine, ms: number, hue: number, ox: number, oy: number, scale: number, alpha: number) {
    const hot = (hue + 300) % 360
    ctx.font = font(800, lay.px)
    glow.font = font(800, lay.px)
    glow.fillStyle = `hsl(${hot}, 100%, 60%)`
    glow.textAlign = "left"
    glow.textBaseline = "middle"

    if (!line.words) {
      // Line-timed: the whole line lights and pops once.
      const pop = 1 + 0.07 * bump(ms - line.start, 140, 450)
      const g = ctx.createLinearGradient(-lay.px * 6, 0, lay.px * 6, 0)
      g.addColorStop(0, `hsl(${hue}, 100%, 82%)`)
      g.addColorStop(1, `hsl(${hot}, 100%, 85%)`)
      ctx.save()
      ctx.scale(pop, pop)
      ctx.fillStyle = g
      glow.save()
      glow.globalAlpha = alpha * 0.8
      glow.translate(ox, oy)
      glow.scale(scale * pop, scale * pop)
      for (const row of lay.rows) {
        for (const word of row.words) {
          ctx.fillText(word.text, word.x, row.y)
          glow.fillText(word.text, word.x, row.y)
        }
      }
      glow.restore()
      ctx.restore()
      return
    }

    // Word-timed: sung words lit, the current one wipes and pops, later ones
    // dim. The pop and the shine run on past a word's end and ease out, so a
    // short word settles instead of snapping back.
    const lit = `hsl(${hue}, 100%, 88%)`
    const dim = "rgba(255, 255, 255, 0.36)"
    for (const row of lay.rows) {
      for (const pw of row.words) {
        const word = line.words[pw.i]!
        const t = ms - word.start
        const pop = 1 + 0.1 * bump(t, 150, 500)
        const lift = -lay.px * 0.07 * bump(t, 150, 650)
        const singing = t >= 0 && ms < word.end
        const shine = t < 0 ? 0 : singing ? 0.5 + 0.5 * easeOutCubic(clamp01(t / 150)) : (1 - clamp01((ms - word.end) / SHINE_FADE_MS)) ** 2

        ctx.save()
        ctx.translate(pw.x + pw.w / 2, row.y + lift)
        if (pop > 1) ctx.scale(pop, pop)
        if (singing) {
          // A soft-edged wipe, left to right, as the word is sung.
          const p = clamp01(t / Math.max(1, word.end - word.start))
          const soft = 0.25
          const e = p * (1 + soft) - soft
          const g = ctx.createLinearGradient(-pw.w / 2, 0, pw.w / 2, 0)
          g.addColorStop(0, e > 0 ? lit : dim)
          g.addColorStop(clamp01(e), lit)
          g.addColorStop(clamp01(e + soft), dim)
          g.addColorStop(1, dim)
          ctx.fillStyle = g
        } else ctx.fillStyle = t < 0 ? dim : lit
        ctx.fillText(pw.text, -pw.w / 2, 0)
        ctx.restore()

        if (shine > 0.01) {
          glow.save()
          glow.globalAlpha = alpha * shine
          glow.translate(ox + (pw.x + pw.w / 2) * scale, oy + (row.y + lift) * scale)
          glow.scale(scale * pop, scale * pop)
          glow.fillText(pw.text, -pw.w / 2, 0)
          glow.restore()
        }
      }
    }
  }

  /** A line in one colour, centred at (cx, cy), at its layout's size. */
  private paintStatic(ctx: SKRSContext2D, lay: Layout, cx: number, cy: number, color: string) {
    ctx.font = font(800, lay.px)
    ctx.fillStyle = color
    for (const row of lay.rows) for (const word of row.words) ctx.fillText(word.text, cx + word.x, cy + row.y)
  }

  /**
   * `text` in `weight` at `px`, shrunk (down to `minScale`) to fit
   * `maxWidth`, then cut with an ellipsis if it still doesn't. Sets ctx.font.
   */
  private fit(ctx: SKRSContext2D, text: string, weight: number, px: number, maxWidth: number, minScale = 1): { text: string; px: number } {
    const key = `${weight}|${px}|${maxWidth}|${minScale}|${text}`
    const cached = this.titleCache.get(key)
    if (cached) {
      ctx.font = font(weight, cached.px)
      return cached
    }
    ctx.font = font(weight, px)
    const width = ctx.measureText(text).width
    let size = px
    if (width > maxWidth) size = Math.max(px * minScale, (px * maxWidth) / width)
    ctx.font = font(weight, size)
    let out = text
    if (ctx.measureText(out).width > maxWidth) {
      const chars = Array.from(text)
      while (chars.length > 1 && ctx.measureText(chars.join("") + "…").width > maxWidth) chars.pop()
      out = chars.join("").trimEnd() + "…"
    }
    const fitted = { text: out, px: size }
    if (this.titleCache.size > 32) this.titleCache.clear()
    this.titleCache.set(key, fitted)
    return fitted
  }

  private drawTitle(ctx: SKRSContext2D, glow: SKRSContext2D, w: number, h: number, song: SongState, hue: number, f: AudioFeatures, alpha: number) {
    if (!song.title || alpha <= 0.01) return
    const cx = w / 2
    const cy = h * 0.44
    const breathe = 1 + f.bass * 0.04 + this.kick * 0.03
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(cx, cy)
    ctx.scale(breathe, breathe)
    ctx.textAlign = "center"
    // Long titles shrink before they are cut; the breathing needs a margin.
    const title = this.fit(ctx, song.title, 800, h * 0.075, w * 0.86, 0.6)
    const g = ctx.createLinearGradient(-w * 0.3, 0, w * 0.3, 0)
    g.addColorStop(0, `hsl(${hue}, 100%, 85%)`)
    g.addColorStop(1, `hsl(${(hue + 300) % 360}, 100%, 85%)`)
    ctx.fillStyle = g
    ctx.fillText(title.text, 0, 0)
    if (song.author) {
      const author = this.fit(ctx, song.author.toUpperCase(), 600, h * 0.036, w * 0.8, 0.75)
      ctx.fillStyle = `hsla(${hue}, 50%, 88%, 0.8)`
      ctx.fillText(author.text, 0, h * 0.075)
    }
    ctx.restore()

    glow.save()
    glow.globalAlpha = alpha * 0.7
    glow.translate(cx, cy)
    glow.scale(breathe, breathe)
    glow.textAlign = "center"
    glow.textBaseline = "middle"
    glow.font = font(800, title.px)
    glow.fillStyle = `hsl(${hue}, 100%, 55%)`
    glow.fillText(title.text, 0, 0)
    glow.restore()
    ctx.textAlign = "left"
  }

  /** Three dots that light one by one in the last seconds before a line. */
  private drawCountdown(ctx: SKRSContext2D, cx: number, cy: number, toNext: number, hue: number, h: number) {
    const r = h * 0.009
    for (let i = 0; i < 3; i++) {
      const on = toNext < (3 - i) * 1000
      ctx.beginPath()
      ctx.arc(cx + (i - 1) * r * 4, cy, on ? r * 1.25 : r, 0, Math.PI * 2)
      ctx.fillStyle = on ? `hsl(${(hue + 300) % 360}, 100%, 75%)` : "rgba(255, 255, 255, 0.25)"
      ctx.fill()
    }
  }

  /** The song's title along the top while lyrics show: the whole width, cut only if it must be. */
  private drawCorner(ctx: SKRSContext2D, w: number, h: number, song: SongState, hue: number) {
    if (!song.title) return
    const pad = h * 0.04
    ctx.textAlign = "left"
    ctx.fillStyle = `hsla(${hue}, 60%, 92%, 0.6)`
    const text = song.author ? `${song.title} · ${song.author}` : song.title
    const fitted = this.fit(ctx, text, 600, h * 0.024, w - 2 * pad, 0.8)
    ctx.fillText(fitted.text, pad, pad + h * 0.012)
  }
}
