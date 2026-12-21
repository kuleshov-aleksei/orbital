// NodeLink client (https://github.com/PerformanC/NodeLink), run unmodified in
// its own container. Three calls: loadtracks (search and links), loadstream
// (raw PCM s16le, 48 kHz, stereo) and loadlyrics (timed lyrics for the
// visualizer). See docs/specs/AUDIO_BOTS.md.

import { parseLyrics, type Lyrics } from "./lyrics.ts"

export interface TrackInfo {
  title: string
  author: string
  /** Milliseconds; meaningless for streams. */
  length: number
  isStream: boolean
  uri?: string | null
  sourceName?: string
  artworkUrl?: string | null
}

export interface Track {
  encoded: string
  info: TrackInfo
}

export type LoadResult =
  | { kind: "tracks"; tracks: Track[]; playlist?: string }
  | { kind: "empty" }
  | { kind: "error"; message: string }

/** PCM format of loadstream?format=raw. */
export const SAMPLE_RATE = 48_000
export const CHANNELS = 2
export const BYTES_PER_MS = (SAMPLE_RATE * CHANNELS * 2) / 1000

export interface Source {
  load(identifier: string, signal?: AbortSignal): Promise<LoadResult>
  /** Opens the PCM stream of a track at a position (ms). */
  stream(track: Track, positionMs: number, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>
}

export class NodeLink implements Source {
  private readonly base: string
  declare private readonly password: string

  constructor(base: string, password: string) {
    this.base = base.replace(/\/$/, "")
    Object.defineProperty(this, "password", { value: password, enumerable: false })
  }

  async load(identifier: string, signal?: AbortSignal): Promise<LoadResult> {
    const res = await fetch(`${this.base}/v4/loadtracks?identifier=${encodeURIComponent(identifier)}`, {
      headers: { Authorization: this.password },
      signal: signal ?? AbortSignal.timeout(20_000),
    })
    if (!res.ok) return { kind: "error", message: `NodeLink answered ${res.status}` }
    const body = (await res.json()) as { loadType: string; data: any }
    switch (body.loadType) {
      case "track":
        return { kind: "tracks", tracks: [body.data] }
      case "search":
        return body.data?.length ? { kind: "tracks", tracks: body.data } : { kind: "empty" }
      case "playlist":
        return body.data?.tracks?.length
          ? { kind: "tracks", tracks: body.data.tracks, playlist: body.data.info?.name }
          : { kind: "empty" }
      case "empty":
        return { kind: "empty" }
      default:
        return { kind: "error", message: body.data?.message ?? "could not load it" }
    }
  }

  /** Lyrics for a track (lyrics.ts), null when it has none. Throws when NodeLink fails. */
  async lyrics(track: Track, signal?: AbortSignal): Promise<Lyrics | null> {
    const q = new URLSearchParams({ encodedTrack: track.encoded })
    const res = await fetch(`${this.base}/v4/loadlyrics?${q}`, {
      headers: { Authorization: this.password },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    })
    if (!res.ok) throw new Error(`loadlyrics ${res.status}`)
    return parseLyrics(await res.json(), track.info.isStream ? 0 : track.info.length)
  }

  async stream(track: Track, positionMs: number, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const q = new URLSearchParams({ encodedTrack: track.encoded, format: "raw" })
    if (positionMs > 0) q.set("position", String(Math.floor(positionMs)))
    const res = await fetch(`${this.base}/v4/loadstream?${q}`, {
      headers: { Authorization: this.password },
      signal,
    })
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "")
      throw new Error(`loadstream ${res.status}: ${text.slice(0, 200)}`)
    }
    return res.body
  }
}
