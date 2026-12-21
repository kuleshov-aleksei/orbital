// The visualizations the bot cycles through: a random one each song. When a
// song has timed lyrics, automatic mode switches to one that shows them,
// alternating between those from one lyrics song to the next.

import type { SKRSContext2D } from "@napi-rs/canvas"
import type { Lyrics } from "../lyrics.ts"
import type { AudioFeatures } from "./analysis.ts"
import { Stage } from "./stage.ts"
import { Vinyl } from "./vinyl.ts"
import { Waveform } from "./waveform.ts"

/** The song as the listeners hear it now. */
export interface SongState {
  title: string
  author: string
  /** Track length, ms; 0 for live streams and unknown. */
  lengthMs: number
  /** Position in the track, ms (negative while the previous song's tail still plays). */
  ms: number
  lyrics: Lyrics | null
}

export interface FrameInfo {
  /** Frames since the visualization was reset. */
  frame: number
  /** Seconds since the visualization was reset. */
  time: number
  width: number
  height: number
  song: SongState
  /**
   * bench.ts --layers only: called after each layer with its name, to time it
   * (Skia draws lazily; the bench forces the drawing there). Absent otherwise.
   */
  mark?: (layer: string) => void
}

export interface Visualization {
  readonly name: string
  /** Shows the song's lyrics: preferred in automatic mode. */
  readonly lyrics?: boolean
  /** A new song: start over with a palette derived from `seed` (0..1). Clears the canvas next frame. */
  reset(seed: number): void
  /** Draws one frame. Must paint every pixel opaque (the frame is sent as straight RGBA). */
  render(ctx: SKRSContext2D, f: AudioFeatures, at: FrameInfo): void
}

export const VISUALIZATIONS: ReadonlyArray<() => Visualization> = [() => new Waveform(), () => new Stage(), () => new Vinyl()]

export const NO_SONG: SongState = { title: "", author: "", lengthMs: 0, ms: 0, lyrics: null }

/** A random visualization, preferring one different from the current. VISUALIZER_STYLE=<name> always picks that one. */
export function pick(rng: () => number, current?: string): Visualization {
  const all = VISUALIZATIONS.map((make) => make())
  const forced = all.find((v) => v.name === process.env.VISUALIZER_STYLE)
  if (forced) return forced
  const others = all.length > 1 ? all.filter((v) => v.name !== current) : all
  return others[Math.floor(rng() * others.length)]!
}

/**
 * The visualization for songs with lyrics. `avoid` (the one the last lyrics
 * song got) is skipped when another can show lyrics, so they alternate.
 */
export function pickLyrics(seed = 0, avoid?: string): Visualization {
  const all = VISUALIZATIONS.map((make) => make()).filter((v) => v.lyrics)
  const forced = all.find((v) => v.name === process.env.VISUALIZER_STYLE)
  if (forced) return forced
  const others = all.filter((v) => v.name !== avoid)
  const options = others.length > 0 ? others : all
  return options[Math.floor(seed * options.length) % options.length]!
}
