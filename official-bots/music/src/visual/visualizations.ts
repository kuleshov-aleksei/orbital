// The visualizations the bot cycles through: a random one each song.

import type { SKRSContext2D } from "@napi-rs/canvas"
import type { AudioFeatures } from "./analysis.ts"
import { Waveform } from "./waveform.ts"

export interface FrameInfo {
  /** Frames since the visualization was reset. */
  frame: number
  /** Seconds since the visualization was reset. */
  time: number
  width: number
  height: number
}

export interface Visualization {
  readonly name: string
  /** A new song: start over with a palette derived from `seed` (0..1). Clears the canvas next frame. */
  reset(seed: number): void
  /** Draws one frame. Must paint every pixel opaque (the frame is sent as straight RGBA). */
  render(ctx: SKRSContext2D, f: AudioFeatures, at: FrameInfo): void
}

export const VISUALIZATIONS: ReadonlyArray<() => Visualization> = [() => new Waveform()]

/** A random visualization, preferring one different from the current. */
export function pick(rng: () => number, current?: string): Visualization {
  const all = VISUALIZATIONS.map((make) => make())
  const others = all.length > 1 ? all.filter((v) => v.name !== current) : all
  return others[Math.floor(rng() * others.length)]!
}
