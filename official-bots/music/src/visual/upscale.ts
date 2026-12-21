// Scales a small, soft background up to the whole frame in two steps: smooth
// (bilinear) to half the frame's size, then each pixel doubled. A smooth
// upscale to 1080p was the largest single cost of `stage` and `waveform`
// (~4.4 ms of a 33 ms frame in the sandbox, about twice that on the Orange
// Pi); this way ~2.5 ms. On colour fields this soft the 2×2 blocks don't show.

import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas"

export class SoftUpscaler {
  private half?: { canvas: Canvas; ctx: SKRSContext2D }

  /** Draws `src` over the whole w×h frame (with ctx's composite operation and alpha). */
  draw(ctx: SKRSContext2D, src: Canvas, w: number, h: number) {
    const hw = Math.ceil(w / 2)
    const hh = Math.ceil(h / 2)
    if (!this.half || this.half.canvas.width !== hw || this.half.canvas.height !== hh) {
      const canvas = createCanvas(hw, hh)
      this.half = { canvas, ctx: canvas.getContext("2d") }
    }
    const half = this.half.ctx
    half.globalCompositeOperation = "copy"
    half.imageSmoothingEnabled = true
    half.imageSmoothingQuality = "low"
    half.drawImage(src, 0, 0, hw, hh)
    const smoothing = ctx.imageSmoothingEnabled
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(this.half.canvas, 0, 0, hw * 2, hh * 2)
    ctx.imageSmoothingEnabled = smoothing
  }
}
