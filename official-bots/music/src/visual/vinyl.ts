// A record sleeve in motion. The grooves and reflected light stay fixed
// under the lamp. Only the two-colour paper label turns with the record.
import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas"
import { lineAt, type LyricLine } from "../lyrics.ts"
import { decay, type AudioFeatures } from "./analysis.ts"
import type { FrameInfo, Visualization } from "./visualizations.ts"

const inks = ["#ff5835", "#ff3880", "#00ceac", "#ffae24"]
const paper = "#fff2d5"
const black = "#141319"
const font = (px: number) => `900 ${Math.round(px)}px Montserrat, 'DejaVu Sans', sans-serif`

export class Vinyl implements Visualization {
  readonly name = "vinyl"
  readonly lyrics = true
  private ink = inks[0]!
  private phase = 0
  private kick = 0
  private last = 0
  private sleeve?: Canvas

  reset(seed: number) {
    this.ink = inks[Math.floor(seed * inks.length) % inks.length]!
    this.phase = seed * 2 * Math.PI
    this.last = this.kick = 0
  }

  private backdrop(w: number, h: number) {
    if (this.sleeve?.width === w && this.sleeve.height === h) return this.sleeve
    const canvas = this.sleeve = createCanvas(w, h)
    const c = canvas.getContext("2d")
    c.fillStyle = black
    c.fillRect(0, 0, w, h)
    c.translate(w * 0.855, h * 0.5)
    c.scale(h, h)
    const light = c.createLinearGradient(-0.2, -0.55, 0.2, 0.55)
    for (const [i, color] of ["#101017", "#484653", "#19191f", "#050507", "#24242e", "#53505a", "#101017"].entries()) {
      light.addColorStop(i / 6, color)
    }
    c.fillStyle = light
    c.beginPath()
    c.arc(0, 0, 0.57, 0, Math.PI * 2)
    c.fill()
    for (let i = 0; i < 84; i++) {
      c.strokeStyle = i % 14 === 0 ? "#030305" : "#00000066"
      c.lineWidth = i % 14 === 0 ? 0.005 : 0.0016
      c.beginPath()
      c.arc(0, 0, 0.217 + i * 0.0041, 0, Math.PI * 2)
      c.stroke()
    }
    c.strokeStyle = "#89838c"
    c.lineWidth = 0.002
    c.stroke()
    return canvas
  }

  render(ctx: SKRSContext2D, f: AudioFeatures, at: FrameInfo) {
    const { width: w, height: h, song, time } = at
    this.kick = f.beat ? 1 : this.kick * decay(0.9, time - this.last)
    this.last = time
    ctx.save()
    ctx.drawImage(this.backdrop(w, h), 0, 0)
    // Let the lamp rise with the music while the type stays legible.
    ctx.fillStyle = `rgba(0,0,0,${0.5 * (1 - f.bass)})`
    ctx.fillRect(0, 0, w, h)
    at.mark?.("backdrop")
    ctx.save()
    ctx.translate(w * 0.855, h * 0.5)
    ctx.scale(h, h)
    ctx.rotate(this.phase + time * Math.PI * 10 / 9)
    const circle = (r: number, color: string, start = 0) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(0, 0, r, start, 2 * Math.PI)
      ctx.fill()
    }
    circle(0.206, this.ink)
    circle(0.206, paper, Math.PI)
    circle(0.124, black)
    circle(0.1, paper)
    circle(0.1, this.ink, Math.PI)
    circle(0.018, black)
    ctx.restore()

    // Frequency marks trace the outer edge of the label.
    const cx = w * 0.855
    ctx.fillStyle = this.ink
    for (let i = 0; i < f.bands.length; i++) {
      const a = Math.PI * (0.5 + (i + 0.5) / f.bands.length)
      const r = h * (0.23 + 0.24 * f.bands[i]! ** 2 + this.kick * 0.025)
      for (const sign of [-1, 1]) {
        const x = sign * Math.cos(a)
        const y = Math.sin(a)
        ctx.strokeStyle = i % 8 === 0 ? paper : this.ink
        ctx.lineWidth = h * 0.006
        ctx.beginPath()
        ctx.moveTo(cx + x * h * 0.22, h / 2 + y * h * 0.22)
        ctx.lineTo(cx + x * r, h / 2 + y * r)
        ctx.stroke()
      }
    }

    at.mark?.("record")
    ctx.translate(w * 0.052, 0)
    const width = w * 0.465
    ctx.textBaseline = "middle"
    ctx.font = font(h * 0.025)
    ctx.fillStyle = this.ink
    ctx.fillText("SIDE  A    /    33 ⅓ RPM", 0, h * 0.105, width)
    const lines = song.lyrics?.lines ?? []
    const index = lineAt(lines, song.ms)
    const line = lines[index]
    const active = line && song.ms < line.end + 1500
    const next = lines[index + 1]
    // Once singing starts, leave space for instrumental breaks and the outro.
    const caption = line ? next?.text : song.author
    if (active) this.print(ctx, line, song.ms, width, h)
    else if (!line) this.print(ctx, { text: song.title, start: 0, end: 0 }, song.ms, width, h)
    ctx.font = font(h * 0.036)
    ctx.fillStyle = "#b6aeb4"
    if (caption) ctx.fillText(caption, 0, h * 0.766, width)
    const step = width / f.bands.length
    for (let i = 0; i < f.bands.length; i++) {
      ctx.fillStyle = song.lengthMs > 0 && i / f.bands.length < song.ms / song.lengthMs ? paper : this.ink
      ctx.fillRect(i * step, h * 0.91, step * 0.68, -h * (0.006 + 0.09 * f.bands[i]! ** 2))
    }
    ctx.restore()
    at.mark?.("text and bars")
  }

  private print(ctx: SKRSContext2D, line: LyricLine, ms: number, width: number, h: number) {
    const words = line.words ?? line.text.split(/\s+/).map(text => ({ text, start: -Infinity, end: -Infinity }))
    let px = h * 0.118
    const positions: { x: number; row: number; width: number }[] = []
    let row = 0
    // Keep whole words together. Fit exceptionally long unbroken tokens
    // with fillText's width limit, including scripts without spaces.
    for (;;) {
      ctx.font = font(px)
      let x = 0
      row = 0
      const gap = ctx.measureText(" ").width
      for (const [i, word] of words.entries()) {
        const size = Math.min(width, ctx.measureText(word.text).width)
        if (x && x + size > width) {
          row++
          x = 0
        }
        positions[i] = { x, row, width: size }
        x += size + gap
      }
      if ((row + 1) * px * 1.08 <= h * 0.47 || px <= 1) break
      px *= 0.86
    }
    for (const [i, word] of words.entries()) {
      const p = positions[i]!
      const y = h * 0.45 + (p.row - row / 2) * px * 1.08
      ctx.fillStyle = ms < word.start ? "#89838c" : ms < word.end ? this.ink : paper
      if (p.width) ctx.fillText(word.text, p.x, y, p.width)
    }
  }
}
