import { describe, expect, it } from "vitest"
import {
  applyScreenViewerEvent,
  parseScreenViewerEvent,
  type ScreenViewerEvent,
} from "./screenViewers"

const ME = "qkUrdzLDoqslx8EEy2cM7Q=="
const ALICE = "u7Pq_3Zk-1aB0cD9eFgHiw=="
const BOB = "Zm9vYmFyYmF6cXV4MTIzNA=="
const TRACK = "TR_VCkqH3wX9aPz2"

const bytes = (o: unknown) => new TextEncoder().encode(JSON.stringify(o))
const event = (action: "join" | "leave", extra: Partial<ScreenViewerEvent> = {}) =>
  ({ type: "screen_viewer", action, sharerId: ME, trackSid: TRACK, ...extra }) as ScreenViewerEvent

describe("parseScreenViewerEvent", () => {
  it("reads what useLiveKitScreenShare sends", () => {
    expect(parseScreenViewerEvent(bytes(event("join")))).toEqual(event("join"))
    expect(parseScreenViewerEvent(bytes({ ...event("leave"), trackSid: undefined }))).toEqual({
      type: "screen_viewer",
      action: "leave",
      sharerId: ME,
    })
  })

  it("ignores anything else", () => {
    expect(parseScreenViewerEvent(new TextEncoder().encode("{oops"))).toBeNull()
    expect(parseScreenViewerEvent(new Uint8Array([0xff, 0x00]))).toBeNull()
    expect(parseScreenViewerEvent(bytes(null))).toBeNull()
    expect(
      parseScreenViewerEvent(bytes({ type: "reaction", action: "join", sharerId: ME })),
    ).toBeNull()
    expect(parseScreenViewerEvent(bytes({ ...event("join"), action: "wave" }))).toBeNull()
    expect(parseScreenViewerEvent(bytes({ ...event("join"), sharerId: 7 }))).toBeNull()
    expect(parseScreenViewerEvent(bytes({ ...event("join"), trackSid: 7 }))).toBeNull()
  })
})

describe("applyScreenViewerEvent", () => {
  it("adds on join and removes on leave, once each", () => {
    const viewers = new Set<string>()
    expect(applyScreenViewerEvent(viewers, event("join"), ALICE, ME, TRACK)).toBe(true)
    expect(applyScreenViewerEvent(viewers, event("join"), ALICE, ME, TRACK)).toBe(false)
    expect(applyScreenViewerEvent(viewers, event("join"), BOB, ME, TRACK)).toBe(true)
    expect(applyScreenViewerEvent(viewers, event("leave"), ALICE, ME, TRACK)).toBe(true)
    expect(applyScreenViewerEvent(viewers, event("leave"), ALICE, ME, TRACK)).toBe(false)
    expect([...viewers]).toEqual([BOB])
  })

  it("counts the packet's sender, never someone named in the payload", () => {
    const viewers = new Set<string>()
    const forged = { ...event("join"), viewerId: BOB } as ScreenViewerEvent
    applyScreenViewerEvent(viewers, forged, ALICE, ME, TRACK)
    expect([...viewers]).toEqual([ALICE])
    expect(applyScreenViewerEvent(viewers, event("join"), undefined, ME, TRACK)).toBe(false)
  })

  it("ignores other sharers, older shares, ourselves, and when not sharing", () => {
    const viewers = new Set<string>()
    expect(
      applyScreenViewerEvent(viewers, event("join", { sharerId: BOB }), ALICE, ME, TRACK),
    ).toBe(false)
    expect(
      applyScreenViewerEvent(
        viewers,
        event("join", { trackSid: "TR_older00000000" }),
        ALICE,
        ME,
        TRACK,
      ),
    ).toBe(false)
    expect(applyScreenViewerEvent(viewers, event("join"), ME, ME, TRACK)).toBe(false)
    expect(applyScreenViewerEvent(viewers, event("join"), ALICE, ME, undefined)).toBe(false)
    expect(viewers.size).toBe(0)
  })

  it("accepts a message without a trackSid", () => {
    const viewers = new Set<string>()
    const msg = event("join")
    delete msg.trackSid
    expect(applyScreenViewerEvent(viewers, msg, ALICE, ME, TRACK)).toBe(true)
  })
})
