import { test } from "node:test"
import assert from "node:assert/strict"
import { cachedLoader, lineAt, parseLyrics, type Lyrics } from "../src/lyrics.ts"
import type { Track } from "../src/nodelink.ts"

const answer = (lines: unknown[], synced = true) => ({ loadType: "lyrics", data: { synced, lines, provider: "test" } })

test("word-timed lyrics (Deezer shape) keep each word's timing", () => {
  const l = parseLyrics(
    answer([
      {
        time: 1000,
        duration: 2000,
        text: "hello there world",
        words: [
          { text: "hello", timestamp: 1000, duration: 400 },
          { text: "there", timestamp: 1500, duration: 500 },
          { text: "world", timestamp: 2200, duration: 800 },
        ],
      },
      { time: 4000, duration: 1000, text: "again now", words: [{ text: "again", timestamp: 4000, duration: 500 }, { text: "now", timestamp: 4500, duration: 500 }] },
    ]),
  )!
  assert.equal(l.mode, "words")
  assert.deepEqual(l.lines[0], {
    text: "hello there world",
    start: 1000,
    end: 3000,
    words: [
      { text: "hello", start: 1000, end: 1400 },
      { text: "there", start: 1500, end: 2000 },
      { text: "world", start: 2200, end: 3000 },
    ],
  })
})

test("YouTube caption segments: words without durations end where the next starts; spaces are trimmed", () => {
  const l = parseLyrics(
    answer([
      { time: 0, duration: 3000, text: "one two", words: [{ text: "one", timestamp: 0, duration: 0 }, { text: " two", timestamp: 700, duration: 0 }] },
      { time: 2500, duration: 2000, text: "three four", words: [{ text: "three", timestamp: 2500 }, { text: " four", timestamp: 3000 }] },
    ]),
  )!
  assert.equal(l.mode, "words")
  // The first line's 3000 ms overlaps the next line: cut at 2500.
  assert.equal(l.lines[0]!.end, 2500)
  assert.deepEqual(l.lines[0]!.words, [
    { text: "one", start: 0, end: 700 },
    { text: "two", start: 700, end: 2500 },
  ])
  assert.equal(l.lines[1]!.words![1]!.end, 4500)
})

test("line-timed lyrics (LRCLIB shape) are lines mode, without words", () => {
  const l = parseLyrics(
    answer([
      { time: 12_340, duration: 0, text: "  first   line " },
      { time: 15_000, duration: 0, text: "second line" },
      { time: 18_000, duration: 0, text: "" },
      { time: 20_000, duration: 0, text: "last line" },
    ]),
  )!
  assert.equal(l.mode, "lines")
  assert.deepEqual(
    l.lines.map((x) => [x.text, x.start, x.end, x.words]),
    [
      ["first line", 12_340, 15_000, undefined],
      ["second line", 15_000, 20_000, undefined],
      ["last line", 20_000, 25_000, undefined],
    ],
  )
})

test("one 'word' per line (manual captions) counts as line-timed", () => {
  const l = parseLyrics(
    answer([
      { time: 0, duration: 1000, text: "a b", words: [{ text: "a b", timestamp: 0 }] },
      { time: 1000, duration: 1000, text: "c d", words: [{ text: "c d", timestamp: 1000 }] },
    ]),
  )!
  assert.equal(l.mode, "lines")
})

test("in words mode, a line without word timing is one word", () => {
  const w = (t: string, ts: number) => ({ text: t, timestamp: ts, duration: 100 })
  const l = parseLyrics(
    answer([
      { time: 0, duration: 1000, text: "a b", words: [w("a", 0), w("b", 500)] },
      { time: 1000, duration: 1000, text: "untimed line" },
      { time: 2000, duration: 1000, text: "c d", words: [w("c", 2000), w("d", 2500)] },
    ]),
  )!
  assert.equal(l.mode, "words")
  assert.deepEqual(l.lines[1]!.words, [{ text: "untimed line", start: 1000, end: 2000 }])
})

test("no lyrics, unsynced lyrics, errors and junk are null", () => {
  assert.equal(parseLyrics({ loadType: "empty", data: {} }), null)
  assert.equal(parseLyrics(answer([{ time: 0, text: "a" }, { time: 0, text: "b" }], false)), null)
  assert.equal(parseLyrics({ loadType: "error", data: { message: "x" } }), null)
  assert.equal(parseLyrics(null), null)
  assert.equal(parseLyrics("lyrics"), null)
  assert.equal(parseLyrics(answer([{ time: 0, text: "only one" }])), null)
  assert.equal(parseLyrics(answer([{ time: -5, text: "a" }, { time: "x", text: "b" }, null, 7])), null)
})

test("lines come out sorted; instrumental lines are skipped; string times are read", () => {
  const l = parseLyrics(
    answer([
      { time: "3000", text: "later" },
      { time: 1000, text: "sooner" },
      { time: 2000, text: "♪", kind: "instrumental" },
    ]),
  )!
  assert.deepEqual(
    l.lines.map((x) => x.text),
    ["sooner", "later"],
  )
})

test("a hostile answer is capped", () => {
  const lines = Array.from({ length: 5000 }, (_, i) => ({ time: i * 10, text: "x".repeat(10_000) }))
  const l = parseLyrics(answer(lines))!
  assert.equal(l.lines.length, 600)
  assert.equal(l.lines[0]!.text.length, 160)
})

test("lineAt finds the last line started", () => {
  const lines = [100, 200, 300].map((start) => ({ text: "x", start, end: start + 100 }))
  assert.equal(lineAt(lines, 50), -1)
  assert.equal(lineAt(lines, 100), 0)
  assert.equal(lineAt(lines, 250), 1)
  assert.equal(lineAt(lines, 10_000), 2)
  assert.equal(lineAt([], 10), -1)
})

test("cachedLoader asks once per track and doesn't remember failures", async () => {
  const track = (id: string) => ({ encoded: id, info: { title: id, author: "", length: 1, isStream: false } }) as Track
  const result: Lyrics = { mode: "lines", lines: [] }
  let calls = 0
  let fail = true
  const load = cachedLoader(async () => {
    calls++
    if (fail) throw new Error("down")
    return result
  })
  const signal = new AbortController().signal
  assert.equal(await load(track("QAAAjQ"), signal), null)
  fail = false
  assert.equal(await load(track("QAAAjQ"), signal), result)
  assert.equal(await load(track("QAAAjQ"), signal), result)
  assert.equal(calls, 2)
})

test("with the track's length, lyrics of another song are dropped", () => {
  const lines = [{ time: 10_000, text: "a" }, { time: 150_000, text: "b" }]
  assert.ok(parseLyrics(answer(lines), 200_000), "a 200 s song with lyrics to 150 s")
  assert.equal(parseLyrics(answer(lines), 3_600_000), null, "an hour-long mix with 150 s of lyrics")
  assert.equal(parseLyrics(answer(lines), 100_000), null, "lyrics past the end")
  assert.ok(parseLyrics(answer(lines)), "length unknown: kept")
})
