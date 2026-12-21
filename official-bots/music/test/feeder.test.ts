import { test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { MessageChannel, Worker } from "node:worker_threads"
import { SlotRing } from "../src/visual/slots.ts"
import type { FeederInit, FrameToFeeder, FromFeeder, SlotFree, ToFeeder } from "../src/visual/feeder.ts"

test("slots: take until none is free, release gives one back, a double release is ignored", () => {
  const ring = new SlotRing(3, 16)
  const taken = [ring.take(), ring.take(), ring.take()]
  assert.deepEqual(taken, [0, 1, 2])
  assert.equal(ring.take(), null, "all slots with the feeder: the frame is skipped")
  assert.equal(ring.inFlight, 3)
  ring.release(1)
  ring.release(1)
  ring.release(7)
  assert.equal(ring.inFlight, 2)
  assert.equal(ring.take(), 1)
  assert.equal(ring.take(), null)
})

test("slots: a ring built from another thread's buffers shares their bytes", () => {
  const a = new SlotRing(2, 8)
  const b = new SlotRing(a.buffers)
  a.view(1).set([1, 2, 3])
  assert.deepEqual([...b.view(1).subarray(0, 3)], [1, 2, 3])
})

const W = 8
const H = 4

/** A feeder running the fake ffmpeg, and a ring on this side as the render worker keeps it. */
function startFeeder() {
  const ring = new SlotRing(3, W * H * 4)
  const channel = new MessageChannel()
  const init: FeederInit = {
    width: W,
    height: H,
    fps: 30,
    encoder: "libx264",
    ffmpeg: fileURLToPath(new URL("./fake-ffmpeg.mjs", import.meta.url)),
    bitrate: 1_000_000,
    gop: 30,
    slots: ring.buffers,
    frames: channel.port2,
  }
  const feeder = new Worker(new URL("../src/visual/feeder.ts", import.meta.url), { workerData: init, transferList: [channel.port2] })
  const units: Array<{ first: number; key: boolean; timestampUs: number }> = []
  const stats: FromFeeder[] = []
  feeder.on("message", (msg: FromFeeder) => {
    if (msg.type === "unit") {
      const data = new Uint8Array(msg.data)
      units.push({ first: data.at(-1)!, key: msg.key, timestampUs: msg.timestampUs })
    } else stats.push(msg)
  })
  const port = channel.port1
  port.on("message", (msg: SlotFree) => ring.release(msg.slot))
  const send = (marker: number, timestampUs: number) => {
    const slot = ring.take()
    if (slot === null) return false
    ring.view(slot).fill(marker)
    port.postMessage({ type: "frame", slot, timestampUs } satisfies FrameToFeeder)
    return true
  }
  const control = (msg: ToFeeder) => feeder.postMessage(msg)
  const close = async () => {
    control({ type: "stop" })
    await new Promise((r) => setTimeout(r, 100))
    await feeder.terminate()
    port.close()
  }
  return { ring, units, stats, send, control, close }
}

const until = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((r) => setTimeout(r, 10))
  }
}

test("feeder: frames go to ffmpeg in order, each unit keeps its frame's timestamp, slots come back", async () => {
  const f = startFeeder()
  try {
    f.control({ type: "active", on: true })
    const sent: number[] = []
    for (let n = 1; n <= 12; n++) {
      // Like the render worker: no free slot means skip, here wait.
      await until(() => f.ring.inFlight < 3)
      assert.ok(f.send(n, 1_000_000 + n))
      sent.push(n)
    }
    // The fake emits a unit when the next one starts: all but the last come out.
    await until(() => f.units.length >= 11)
    assert.deepEqual(f.units.map((u) => u.first), sent.slice(0, f.units.length))
    assert.deepEqual(f.units.map((u) => u.timestampUs), sent.slice(0, f.units.length).map((n) => 1_000_000 + n))
    assert.ok(f.units.every((u) => u.key))
    await until(() => f.ring.inFlight === 0)

    f.control({ type: "report" })
    await until(() => f.stats.some((s) => s.type === "stats"))
    const report = f.stats.find((s) => s.type === "stats")!
    assert.equal(report.type === "stats" && report.stats.units, f.units.length)
    assert.ok(report.type === "stats" && report.stats.firstUnitMs !== undefined, "the first report after a resume has the start-up time")
  } finally {
    await f.close()
  }
})

test("feeder: while paused, frames are handed back at once and nothing is encoded", async () => {
  const f = startFeeder()
  try {
    assert.ok(f.send(1, 1))
    assert.ok(f.send(2, 2))
    await until(() => f.ring.inFlight === 0)
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(f.units.length, 0)
    // Resumed and paused again: slots in the pipe come back too.
    f.control({ type: "active", on: true })
    assert.ok(f.send(3, 3))
    f.control({ type: "active", on: false })
    await until(() => f.ring.inFlight === 0)
  } finally {
    await f.close()
  }
})
