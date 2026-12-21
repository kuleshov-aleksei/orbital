import { test } from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { trackViewers, ViewerTracker } from "../src/visual/viewers.ts"

// Realistic ids: user ids are padded URL-safe base64, track sids look like LiveKit's.
const BOT = "Jm9yYml0YWwtbXVzaWMtYm90=="
const ALICE = "qkUrdzLDoqslx8EEy2cM7Q=="
const BOB = "u7Pq_3Zk-1aB0cD9eFgHiw=="
const TRACK = "TR_VCkqH3wX9aPz2"

const msg = (o: Record<string, unknown>) => new TextEncoder().encode(JSON.stringify(o))
const join = (extra: Record<string, unknown> = {}) => msg({ type: "screen_viewer", action: "join", sharerId: BOT, trackSid: TRACK, ...extra })
const leave = (extra: Record<string, unknown> = {}) => msg({ type: "screen_viewer", action: "leave", sharerId: BOT, trackSid: TRACK, ...extra })

function tracker() {
  const changes: number[] = []
  const t = new ViewerTracker(BOT, TRACK, (n) => changes.push(n))
  return { t, changes }
}

test("join and leave count viewers, once each", () => {
  const { t, changes } = tracker()
  t.onData(join(), ALICE)
  t.onData(join(), ALICE)
  t.onData(join(), BOB)
  t.onData(leave(), ALICE)
  t.onData(leave(), ALICE)
  assert.equal(t.count, 1)
  assert.deepEqual(changes, [1, 2, 1])
})

test("the viewer is the packet's sender, not anything in the payload", () => {
  const { t } = tracker()
  t.onData(join({ viewerId: BOB, identity: BOB }), ALICE)
  t.onData(leave(), BOB)
  assert.equal(t.count, 1)
  t.onData(join(), undefined)
  assert.equal(t.count, 1)
})

test("messages for another sharer or another track are ignored", () => {
  const { t, changes } = tracker()
  t.onData(join({ sharerId: ALICE }), BOB)
  t.onData(join({ trackSid: "TR_older000000000" }), BOB)
  assert.equal(t.count, 0)
  assert.deepEqual(changes, [])
})

test("a message without a trackSid still counts", () => {
  const { t } = tracker()
  t.onData(join({ trackSid: undefined }), ALICE)
  assert.equal(t.count, 1)
})

test("malformed and unrelated packets are ignored", () => {
  const { t, changes } = tracker()
  t.onData(new TextEncoder().encode("{not json"), ALICE)
  t.onData(new Uint8Array([0xff, 0x00, 0x13]), ALICE)
  t.onData(msg({ type: "reaction", action: "join", sharerId: BOT }), ALICE)
  t.onData(msg({ type: "screen_viewer", action: "wave", sharerId: BOT, trackSid: TRACK }), ALICE)
  t.onData(new TextEncoder().encode("null"), ALICE)
  assert.deepEqual(changes, [])
})

test("trackViewers follows the room: data packets and disconnects", () => {
  const room = new EventEmitter()
  const changes: number[] = []
  const t = trackViewers(room, BOT, TRACK, (n) => changes.push(n))
  room.emit("dataReceived", join(), { identity: ALICE })
  room.emit("dataReceived", join(), { identity: BOB })
  // Alice's tab dies: no "leave", only the disconnect.
  room.emit("participantDisconnected", { identity: ALICE })
  // Someone who never watched leaves: no change.
  room.emit("participantDisconnected", { identity: "c2Vjb25kLWxpc3RlbmVyAA==" })
  room.emit("dataReceived", leave(), { identity: BOB })
  assert.equal(t.count, 0)
  assert.deepEqual(changes, [1, 2, 1, 0])
})
