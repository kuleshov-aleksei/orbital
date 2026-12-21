import { test } from "node:test"
import assert from "node:assert/strict"
import { AnnexBSplitter, type AccessUnit } from "../src/visual/annexb.ts"

/** A NAL unit with a start code: `type` in the header, then `len` payload bytes (never 00 00 0x). */
function nal(type: number, len = 6, fourByte = false) {
  const payload = Array.from({ length: len }, (_, i) => 0x10 + ((i * 7) % 0x60))
  return [...(fourByte ? [0, 0, 0, 1] : [0, 0, 1]), 0x60 | type, ...payload]
}
const AUD = (four = true) => nal(9, 1, four)
const SPS = () => nal(7, 8)
const PPS = () => nal(8, 4)
const IDR = (len = 20) => nal(5, len)
const SLICE = (len = 12) => nal(1, len)

/** Three frames: a keyframe (AUD SPS PPS IDR), then two delta frames. */
const frames = [[...AUD(), ...SPS(), ...PPS(), ...IDR()], [...AUD(), ...SLICE()], [...AUD(false), ...SLICE(30)]]
const stream = Uint8Array.from(frames.flat())

function splitIn(chunks: Uint8Array[]): AccessUnit[] {
  const s = new AnnexBSplitter()
  return [...chunks.flatMap((c) => s.push(c)), ...s.flush()]
}

test("splits at access unit delimiters and marks the IDR frame as key", () => {
  const units = splitIn([stream])
  assert.equal(units.length, 3)
  assert.deepEqual(
    units.map((u) => [...u.data]),
    frames,
  )
  assert.deepEqual(
    units.map((u) => u.key),
    [true, false, false],
  )
})

test("a frame waits for the next delimiter (or flush) before it is emitted", () => {
  const s = new AnnexBSplitter()
  assert.equal(s.push(Uint8Array.from(frames[0]!)).length, 0)
  const second = s.push(Uint8Array.from(frames[1]!))
  assert.equal(second.length, 1)
  assert.deepEqual([...second[0]!.data], frames[0])
  assert.equal(s.flush().length, 1)
})

test("any chunking gives the same units, including start codes split across chunks", () => {
  const whole = splitIn([stream]).map((u) => [[...u.data], u.key])
  for (const size of [1, 2, 3, 4, 5, 7, 11, 64]) {
    const chunks: Uint8Array[] = []
    for (let i = 0; i < stream.length; i += size) chunks.push(stream.slice(i, i + size))
    assert.deepEqual(
      splitIn(chunks).map((u) => [[...u.data], u.key]),
      whole,
      `chunk size ${size}`,
    )
  }
})

test("bytes before the first delimiter are dropped", () => {
  const units = splitIn([Uint8Array.from([0xff, 0xee, ...SLICE(), ...stream])])
  assert.equal(units.length, 3)
  assert.deepEqual([...units[0]!.data], frames[0])
})

test("emitted units start at their own buffer (for the FFI pointer)", () => {
  for (const u of splitIn([stream])) {
    assert.equal(u.data.byteOffset, 0)
    assert.equal(u.data.byteLength, u.data.buffer.byteLength)
  }
})

test("units cut from a pipe's Buffer chunk own their memory (they are transferred to another thread)", () => {
  // A small Buffer.from() lives in Node's shared pool; Buffer#slice is a view into it.
  const chunk = Buffer.from(stream)
  assert.notEqual(chunk.buffer.byteLength, chunk.byteLength, "precondition: a pooled Buffer")
  for (const u of splitIn([chunk])) {
    assert.equal(u.data.byteLength, u.data.buffer.byteLength)
    structuredClone(u.data.buffer, { transfer: [u.data.buffer as ArrayBuffer] })
  }
})

test("flush resets: a new stream splits cleanly", () => {
  const s = new AnnexBSplitter()
  s.push(stream)
  s.flush()
  const again = [...s.push(stream), ...s.flush()]
  assert.equal(again.length, 3)
  assert.equal(again[0]!.key, true)
})
