import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { Player, nearEnd, type QueueItem } from "../src/player.ts"
import { FakeOut, FakeSource, track, until } from "./fakes.ts"

function setup(opts: { holdPauseMs?: number; maxReopens?: number } = {}) {
  const source = new FakeSource()
  const out = new FakeOut()
  const started: string[] = []
  const failed: string[] = []
  let idle = 0
  const player = new Player(
    source,
    {
      onStart: (item) => started.push(item.track.info.title),
      onFailed: (item) => failed.push(item.track.info.title),
      onIdle: () => idle++,
    },
    opts,
  )
  player.setOutput(out)
  return { source, out, player, started, failed, idle: () => idle }
}

const item = (title: string, ms: number): QueueItem => ({ track: track(title, ms), requestedBy: "Alice" })

describe("Player", () => {
  it("plays the queue in order, every frame of every track", async () => {
    const { out, player, started, idle } = setup()
    player.enqueue([item("one", 1000), item("two", 500)])
    await until(() => idle() === 1, "idle")
    assert.deepEqual(started, ["one", "two"])
    assert.equal(out.playedMs, 1500)
    assert.equal(player.isActive, false)
  })

  it("waits for an output before reading", async () => {
    const { source, out, player, idle } = setup()
    player.setOutput(null)
    player.enqueue([item("one", 200)])
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(source.calls.length, 0)
    player.setOutput(out)
    await until(() => idle() === 1, "idle")
    assert.equal(out.playedMs, 200)
  })

  it("skip drops what is queued and moves on", async () => {
    const { out, player, started, idle } = setup()
    out.hold()
    player.enqueue([item("one", 10_000), item("two", 300)])
    await until(() => started.length === 1, "start")
    assert.equal(player.skip()?.track.info.title, "one")
    out.release()
    await until(() => idle() === 1, "idle")
    assert.deepEqual(started, ["one", "two"])
    assert.ok(out.cleared >= 1)
    assert.ok(out.playedMs < 1000, `played ${out.playedMs} ms`)
  })

  it("stop clears the queue", async () => {
    const { out, player, started, idle } = setup()
    out.hold()
    player.enqueue([item("one", 10_000), item("two", 300)])
    await until(() => started.length === 1, "start")
    player.stop()
    out.release()
    await until(() => idle() === 1, "idle")
    assert.deepEqual(started, ["one"])
    assert.equal(player.upcoming.length, 0)
  })

  it("pause stops writing and resume continues where it was", async () => {
    const { out, player, idle } = setup()
    out.hold()
    player.enqueue([item("one", 1000)])
    await until(() => player.nowPlaying !== null, "start")
    assert.equal(player.pause(), true)
    assert.equal(player.pause(), false)
    out.release()
    await new Promise((r) => setTimeout(r, 20))
    const atPause = out.frames
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(out.frames, atPause, "frames written while paused")
    assert.equal(player.resume(), true)
    await until(() => idle() === 1, "idle")
    assert.equal(out.playedMs, 1000)
  })

  it("a long pause drops the stream and resume reopens it at the position", async () => {
    const { source, out, player, idle } = setup({ holdPauseMs: 10 })
    out.limit = 10
    player.enqueue([item("one", 2000)])
    await until(() => out.frames === 10, "some audio")
    player.pause()
    out.release()
    await new Promise((r) => setTimeout(r, 40))
    const pos = player.nowPlaying!.positionMs
    assert.ok(pos >= 200, `position ${pos}`)
    player.resume()
    await until(() => idle() === 1, "idle")
    assert.equal(source.calls.length, 2)
    assert.equal(source.calls[1]!.positionMs, pos)
    assert.equal(out.playedMs, 2000)
  })

  for (const withError of [false, true]) {
    it(`reopens a stream that breaks mid-track (${withError ? "error" : "early end"})`, async () => {
      const { source, out, player, idle, failed } = setup()
      source.breakWithError = withError
      source.breakAtMs.set("one", [600])
      player.enqueue([item("one", 2000)])
      await until(() => idle() === 1, "idle")
      assert.deepEqual(failed, [])
      assert.deepEqual(
        source.calls.map((c) => c.positionMs),
        [0, 600],
      )
      assert.equal(out.playedMs, 2000)
    })
  }

  it("treats a break within 3 s of the end as the end", async () => {
    const { source, out, player, idle } = setup()
    source.breakWithError = true
    source.breakAtMs.set("one", [58_000])
    player.enqueue([item("one", 60_000)])
    await until(() => idle() === 1, "idle", 10_000)
    assert.equal(source.calls.length, 1)
    assert.equal(out.playedMs, 58_000)
  })

  it("gives up on a track after the reopens and plays the next", async () => {
    const { source, player, idle, failed, started } = setup({ maxReopens: 2 })
    source.breakAtMs.set("one", [200, 300, 400])
    player.enqueue([item("one", 5000), item("two", 200)])
    await until(() => idle() === 1, "idle")
    assert.deepEqual(failed, ["one"])
    assert.deepEqual(started, ["one", "two"])
    assert.equal(source.calls.filter((c) => c.title === "one").length, 3)
  })

  it("reports a track whose stream can't be opened", async () => {
    const { source, player, idle, failed } = setup({ maxReopens: 0 })
    source.failStream.add("one")
    player.enqueue([item("one", 1000), item("two", 100)])
    await until(() => idle() === 1, "idle")
    assert.deepEqual(failed, ["one"])
  })

  it("sends a frame to the next output when the output closes mid-write", async () => {
    const { source, out, player, idle, failed } = setup()
    // The first output takes 10 frames; the 11th write is in flight when the
    // voice connection detaches the output and then closes it (as leave/drop do).
    let taken = 0
    let close: () => void = () => {}
    const closed = new Promise<void>((r) => (close = r))
    const closing = {
      write: async () => {
        if (++taken <= 10) return
        await closed
        throw new Error("AudioSource is closed")
      },
      clear: () => {},
    }
    player.setOutput(closing)
    player.enqueue([item("one", 1000)])
    await until(() => taken > 10, "11th write")
    player.setOutput(null)
    close()
    await new Promise((r) => setTimeout(r, 10))
    player.setOutput(out)
    await until(() => idle() === 1, "idle")
    assert.deepEqual(failed, [])
    assert.equal(source.calls.length, 1, "no reopen")
    assert.equal(10 * 20 + out.playedMs, 1000)
  })

  it("caps the queue", () => {
    const { out, player } = setup()
    out.hold()
    const many = Array.from({ length: 150 }, (_, n) => item(`t${n}`, 1000))
    const added = player.enqueue(many)
    assert.ok(added <= 100)
    assert.ok(player.upcoming.length <= 100)
  })
})

describe("nearEnd", () => {
  it("is never true for live streams", () => {
    assert.equal(nearEnd(track("live", 0, { isStream: true }), 999_999), false)
  })
  it("is true within 3 s of the length, or a tenth of a short track", () => {
    assert.equal(nearEnd(track("t", 60_000), 57_000), true)
    assert.equal(nearEnd(track("t", 60_000), 56_999), false)
    assert.equal(nearEnd(track("t", 10_000), 9000), true)
    assert.equal(nearEnd(track("t", 10_000), 8999), false)
  })
})
