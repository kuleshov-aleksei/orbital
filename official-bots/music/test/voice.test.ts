// LiveKitVoice against a LiveKit that isn't there (rtc-node loads, the
// connection is refused): a failed join must not leave the bot in the room.
import { after, describe, it } from "node:test"
import assert from "node:assert/strict"
import { dispose } from "@livekit/rtc-node"
import { LiveKitVoice, isLoopback } from "../src/voice.ts"
import type { OrbitalBot } from "../src/orbital.ts"
import { VOICE_A, VOICE_B } from "./fakes.ts"

after(() => dispose())

function fakeBot() {
  const calls: string[] = []
  const lines: string[] = []
  const bot = {
    log: (line: string) => lines.push(line),
    joinVoice: async (roomId: string) => {
      calls.push(`join ${roomId}`)
      return { room_id: roomId, url: "ws://127.0.0.1:1", token: "not-a-token", permissions: 0 }
    },
    leaveVoice: async (roomId: string) => {
      calls.push(`leave ${roomId}`)
      return null
    },
  } as unknown as OrbitalBot
  return { bot, calls, lines }
}

describe("LiveKitVoice", () => {
  it("leaves the room again when LiveKit can't be reached", async () => {
    const { bot, calls, lines } = fakeBot()
    const outputs: unknown[] = []
    const voice = new LiveKitVoice(bot, { onOutput: (o) => outputs.push(o), onLost: () => {} })
    await assert.rejects(voice.join(VOICE_A))
    assert.equal(voice.roomId, null)
    assert.deepEqual(calls, [`join ${VOICE_A}`, `leave ${VOICE_A}`])
    assert.ok(lines.some((l) => l.includes("LIVEKIT_BOT_URL")), "hint about the URL")
    assert.deepEqual(outputs, [], "no output for a failed join")
  })

  it("a join right after a leave waits for the leave's DELETE", async () => {
    const { bot, calls } = fakeBot()
    // A slow DELETE: without the wait it would land after the join's POST
    // and take the bot out of the room it just joined.
    bot.leaveVoice = async (roomId: string) => {
      await new Promise((r) => setTimeout(r, 20))
      calls.push(`leave ${roomId}`)
      return null
    }
    const voice = new LiveKitVoice(bot, { onOutput: () => {}, onLost: () => {} })
    ;(voice as unknown as { current: string }).current = VOICE_A
    const left = voice.leave()
    await assert.rejects(voice.join(VOICE_B)) // LiveKit isn't there
    await left
    assert.deepEqual(calls, [`leave ${VOICE_A}`, `join ${VOICE_B}`, `leave ${VOICE_B}`])
  })

  it("isLoopback", () => {
    assert.equal(isLoopback("ws://localhost:7880"), true)
    assert.equal(isLoopback("ws://127.0.0.1:7880"), true)
    assert.equal(isLoopback("ws://[::1]:7880"), true)
    assert.equal(isLoopback("ws://host.docker.internal:7880"), false)
    assert.equal(isLoopback("wss://orb.example.com"), false)
    assert.equal(isLoopback(VOICE_B), false)
  })
})
