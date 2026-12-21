// Timed lyrics for the visualizer, from NodeLink's /v4/loadlyrics (which asks
// the lyrics providers enabled in its config: see docs/specs/AUDIO_BOTS.md §4).
// Only synced lyrics are kept:
//   - "words": a provider timed each word (Deezer, YouTube auto-captions);
//     the visualizer lights them one by one;
//   - "lines": only lines are timed (LRCLIB); the visualizer lights whole lines.
// Unsynced (plain text) lyrics are dropped: they can't follow the song.
// Pure: no I/O, unit-tested directly.

import type { Track } from "./nodelink.ts"

export interface LyricWord {
  text: string
  /** ms from the start of the track. */
  start: number
  end: number
}

export interface LyricLine {
  text: string
  start: number
  end: number
  /** "words" mode only: at least one word, covering the line. */
  words?: LyricWord[]
}

export interface Lyrics {
  mode: "words" | "lines"
  lines: LyricLine[]
}

/** Keeps a broken or hostile provider answer from flooding the render worker. */
const MAX_LINES = 600
const MAX_WORDS_PER_LINE = 60
const MAX_TEXT = 160
/** A line without a duration, and nothing after it, stays this long. */
const DEFAULT_LINE_MS = 5000

const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN
  return Number.isFinite(n) && n >= 0 ? n : undefined
}
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT) : "")

interface RawWord {
  text: string
  start: number
  duration?: number
}

/**
 * Synced lyrics from a /v4/loadlyrics answer, or null (none, unsynced, too
 * few lines, or not this song's). With the track's length, lyrics that run
 * past its end or stop before 40 % of it are dropped: a provider's fuzzy
 * search can answer with another song's lyrics (an hour-long mix got a
 * three-minute song's).
 */
export function parseLyrics(body: unknown, lengthMs = 0): Lyrics | null {
  const b = body as { loadType?: unknown; data?: { synced?: unknown; lines?: unknown } } | null
  if (b?.loadType !== "lyrics" || b.data?.synced !== true || !Array.isArray(b.data.lines)) return null

  const raw: Array<{ text: string; start: number; duration?: number; words: RawWord[] }> = []
  for (const l of b.data.lines.slice(0, MAX_LINES * 2) as Array<Record<string, unknown>>) {
    if (!l || typeof l !== "object" || l.kind === "instrumental") continue
    const text = clean(l.text)
    const start = num(l.time)
    if (!text || start === undefined) continue
    const words: RawWord[] = []
    if (Array.isArray(l.words)) {
      for (const w of l.words.slice(0, MAX_WORDS_PER_LINE) as Array<Record<string, unknown>>) {
        const wt = clean(w?.text)
        const ws = num(w?.timestamp ?? w?.time)
        if (wt && ws !== undefined) words.push({ text: wt, start: ws, duration: num(w.duration) })
      }
      words.sort((x, y) => x.start - y.start)
    }
    raw.push({ text, start, duration: num(l.duration), words })
  }
  raw.sort((x, y) => x.start - y.start)
  if (lengthMs > 0 && raw.length) {
    const lastStart = raw[raw.length - 1]!.start
    if (lastStart > lengthMs + 5000 || lastStart < lengthMs * 0.4) return null
  }
  const kept = raw.slice(0, MAX_LINES)
  if (kept.length < 2) return null

  // Word timing only counts when it splits lines: a provider that gives one
  // "word" per line (manual YouTube captions) is line-timed.
  const wordTimed = kept.filter((l) => l.words.length >= 2).length
  const mode: Lyrics["mode"] = wordTimed * 2 >= kept.length ? "words" : "lines"

  const lines: LyricLine[] = kept.map((l, i) => {
    const next = kept[i + 1]?.start
    let end = l.duration ? l.start + l.duration : (next ?? l.start + DEFAULT_LINE_MS)
    // Rolling captions overlap the next line: one line at a time.
    if (next !== undefined && next > l.start) end = Math.min(end, next)
    if (end <= l.start) end = l.start + 1
    const line: LyricLine = { text: l.text, start: l.start, end }
    if (mode === "words") {
      const ws = l.words.length >= 2 ? l.words : [{ text: l.text, start: l.start }]
      line.words = ws.map((w, j) => {
        const after = ws[j + 1]?.start ?? end
        const wEnd = w.duration ? w.start + w.duration : after
        return { text: w.text, start: w.start, end: Math.max(w.start + 1, wEnd) }
      })
      line.text = line.words.map((w) => w.text).join(" ")
    }
    return line
  })
  return { mode, lines }
}

/** Loads lyrics for a track: null when it has none; throws when the lookup failed. */
export type LyricsLoader = (track: Track, signal: AbortSignal) => Promise<Lyrics | null>

/**
 * Remembers the last answers, so a rewatch or a voice reconnect doesn't ask
 * the providers again. A failed lookup is null and not remembered: lyrics are
 * decoration, the song plays on without them.
 */
export function cachedLoader(load: LyricsLoader, size = 32): LyricsLoader {
  const cache = new Map<string, Lyrics | null>()
  return async (track, signal) => {
    if (cache.has(track.encoded)) return cache.get(track.encoded)!
    let lyrics: Lyrics | null
    try {
      lyrics = await load(track, signal)
    } catch {
      return null
    }
    cache.set(track.encoded, lyrics)
    if (cache.size > size) cache.delete(cache.keys().next().value!)
    return lyrics
  }
}

/** The line playing at `ms` (the last one started), or -1 before the first. */
export function lineAt(lines: readonly LyricLine[], ms: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid]!.start <= ms) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}

/** A pinned waveform must never switch to Stage, even for timed captions. */
export function allowsLyrics(style: string | undefined): boolean {
  return style !== "waveform"
}
