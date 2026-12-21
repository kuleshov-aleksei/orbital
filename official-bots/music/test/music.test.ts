import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { MusicBot, duration, esc, isLink, trackText } from "../src/music.ts"
import { ApiError } from "../src/orbital.ts"
import {
  ALICE,
  BOB,
  BOT,
  FakeApi,
  FakeSource,
  FakeVoice,
  TEXT,
  VOICE_A,
  VOICE_B,
  command,
  forbidden,
  track,
  until,
} from "./fakes.ts"

function setup(opts: { aloneLeaveMs?: number; idleLeaveMs?: number } = {}) {
  const api = new FakeApi()
  const voice = new FakeVoice()
  const source = new FakeSource()
  const music = new MusicBot(api, voice, source, { aloneLeaveMs: 1_000_000, idleLeaveMs: 1_000_000, ...opts })
  voice.onOutput = (out) => music.setOutput(out)
  void music.onReady(BOT)
  source.results.set("ytsearch:lofi", { kind: "tracks", tracks: [track("lofi", 60_000), track("other", 1000)] })
  source.results.set("ytsearch:short", { kind: "tracks", tracks: [track("short", 200)] })
  return { api, voice, source, music }
}

describe("/play", () => {
  it("asks people outside voice to join first", async () => {
    const { api, voice, music } = setup()
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    assert.equal(api.callbacks[0]!.answer.type, "defer")
    assert.match(api.lastReply(), /Join a voice room first/)
    assert.equal(api.followups[0]!.message.ephemeral, true)
    assert.deepEqual(voice.joins, [])
  })

  it("joins the caller's room, plays the first result and announces it", async () => {
    const { api, voice, music } = setup()
    voice.out.hold()
    api.inVoice(ALICE, VOICE_B)
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    assert.deepEqual(voice.joins, [VOICE_B])
    assert.match(api.lastReply(), /^Playing: \[\*\*lofi\*\* by Artist\]\(https:\/\/youtu\.be\/lofi\) \(1:00\)$/)
    assert.equal(api.followups.at(-1)!.message.ephemeral, undefined)
    await until(() => api.messages.length === 1, "announcement")
    assert.equal(api.messages[0]!.roomId, TEXT)
    assert.match(api.messages[0]!.message.content, /^Now playing: .*lofi.*asked by Alice$/)
    assert.equal(music.player.upcoming.length, 0, "only the first search result")
  })

  it("queues behind the song playing, without joining again", async () => {
    const { api, voice, music } = setup()
    voice.out.hold()
    api.inVoice(ALICE, VOICE_A)
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    await music.onInteraction(command("play", ALICE, { query: "short" }))
    assert.deepEqual(voice.joins, [VOICE_A])
    assert.match(api.lastReply(), /^Added to the queue: .*short/)
    assert.equal(music.player.upcoming.length, 1)
  })

  it("refuses a caller in another room while it plays", async () => {
    const { api, voice, music } = setup()
    voice.out.hold()
    api.inVoice(ALICE, VOICE_A)
    api.inVoice(BOB, VOICE_B)
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    await music.onInteraction(command("play", BOB, { query: "short" }))
    assert.match(api.lastReply(), /playing in another voice room/)
    assert.deepEqual(voice.joins, [VOICE_A])
  })

  it("adds a whole playlist from a link", async () => {
    const { api, source, voice, music } = setup()
    voice.out.hold()
    api.inVoice(ALICE, VOICE_A)
    const url = "https://www.youtube.com/playlist?list=PLx"
    source.results.set(url, { kind: "tracks", playlist: "Mix *1*", tracks: [track("a", 1000), track("b", 1000), track("c", 1000)] })
    await music.onInteraction(command("play", ALICE, { query: url }))
    assert.equal(api.lastReply(), "Added 3 songs from **Mix \\*1\\***.")
    assert.equal(music.player.upcoming.length, 2)
  })

  it("passes links to NodeLink as they are and searches YouTube for the rest", async () => {
    const { api, source, music } = setup()
    api.inVoice(ALICE, VOICE_A)
    const seen: string[] = []
    const load = source.load.bind(source)
    source.load = (id: string) => {
      seen.push(id)
      return load(id)
    }
    await music.onInteraction(command("play", ALICE, { query: "https://soundcloud.com/a/b" }))
    await music.onInteraction(command("play", ALICE, { query: "daft punk" }))
    assert.deepEqual(seen, ["https://soundcloud.com/a/b", "ytsearch:daft punk"])
  })

  it("says nothing was found", async () => {
    const { api, music } = setup()
    api.inVoice(ALICE, VOICE_A)
    await music.onInteraction(command("play", ALICE, { query: "zzzz" }))
    assert.equal(api.lastReply(), "Nothing found.")
  })

  it("explains a refused voice join", async () => {
    const { api, voice, music } = setup()
    api.inVoice(ALICE, VOICE_A)
    voice.failJoin = forbidden()
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    assert.match(api.lastReply(), /not allowed to join/)
    voice.failJoin = new ApiError(409, { code: "room_full" })
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    assert.match(api.lastReply(), /full/)
    assert.equal(music.player.isActive, false)
  })

  it("answers even when something unexpected fails", async () => {
    const { api, music } = setup()
    api.rooms = async () => {
      throw new Error("network down")
    }
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    assert.match(api.lastReply(), /Something went wrong/)
  })
})

describe("controls", () => {
  async function playing() {
    const s = setup()
    s.voice.out.hold()
    s.api.inVoice(ALICE, VOICE_A)
    await s.music.onInteraction(command("play", ALICE, { query: "lofi" }))
    await s.music.onInteraction(command("play", ALICE, { query: "short" }))
    return s
  }

  it("only people in the bot's room may skip", async () => {
    const { api, music } = await playing()
    api.inVoice(BOB, VOICE_B)
    await music.onInteraction(command("skip", BOB))
    assert.match(api.lastReply(), /Join my voice room/)
    assert.equal(music.player.nowPlaying?.item.track.info.title, "lofi")
  })

  it("skip, pause, resume and stop", async () => {
    const { api, voice, music } = await playing()
    const last = () => api.callbacks.at(-1)!.answer
    await music.onInteraction(command("skip", ALICE))
    assert.equal(last().content, "Skipped **lofi**.")
    assert.equal(last().ephemeral, false)
    await until(() => music.player.nowPlaying?.item.track.info.title === "short", "next song")
    await music.onInteraction(command("pause", ALICE))
    assert.equal(last().content, "Paused.")
    await music.onInteraction(command("pause", ALICE))
    assert.equal(last().content, "Nothing to do.")
    await music.onInteraction(command("resume", ALICE))
    assert.equal(last().content, "Resumed.")
    await music.onInteraction(command("stop", ALICE))
    assert.equal(last().content, "Stopped and cleared the queue.")
    await until(() => voice.leaves === 1, "leave")
  })

  it("/queue lists the song playing and what comes next, only to the caller", async () => {
    const { api, music } = await playing()
    await music.onInteraction(command("queue", BOB))
    const answer = api.callbacks.at(-1)!.answer
    assert.equal(answer.ephemeral, true)
    assert.match(answer.content!, /^Now playing: .*lofi.*asked by Alice\n1\. .*short/)
  })

  it("says when nothing plays", async () => {
    const { api, music } = setup()
    await music.onInteraction(command("skip", ALICE))
    assert.equal(api.lastReply(), "Nothing is playing.")
  })
})

describe("voice lifecycle", () => {
  it("stops when the server takes the bot out of the room", async () => {
    const { api, voice, music } = setup()
    voice.out.hold()
    api.inVoice(ALICE, VOICE_A)
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    await music.onVoiceState({ user_id: BOT, room_id: null, prev_room_id: VOICE_A })
    assert.equal(voice.roomId, null)
    await until(() => !music.player.isActive, "player stopped")
    assert.equal(voice.leaves, 0, "no DELETE: the server already removed it")
  })

  it("leaves when only bots are left in the room", async () => {
    const { api, voice, music } = setup({ aloneLeaveMs: 10 })
    voice.out.hold()
    api.inVoice(ALICE, VOICE_A)
    api.inVoice(BOT, VOICE_A)
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    api.inVoice(ALICE, null)
    await music.onVoiceState({ user_id: ALICE, room_id: null, prev_room_id: VOICE_A })
    await until(() => voice.leaves === 1, "leave")
    await until(() => !music.player.isActive, "player stopped")
  })

  it("stays while someone comes back in time", async () => {
    const { api, voice, music } = setup({ aloneLeaveMs: 50 })
    voice.out.hold()
    api.inVoice(ALICE, VOICE_A)
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    api.inVoice(ALICE, null)
    await music.onVoiceState({ user_id: ALICE, room_id: null, prev_room_id: VOICE_A })
    api.inVoice(ALICE, VOICE_A)
    await music.onVoiceState({ user_id: ALICE, room_id: VOICE_A, prev_room_id: null })
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(voice.leaves, 0)
  })

  it("leaves after the queue has been empty a while", async () => {
    const { api, voice, music } = setup({ idleLeaveMs: 10 })
    api.inVoice(ALICE, VOICE_A)
    await music.onInteraction(command("play", ALICE, { query: "short" }))
    await until(() => voice.leaves === 1, "idle leave")
  })

  it("rejoins its room after a gateway reconnect", async () => {
    const { api, voice, music } = setup()
    voice.out.hold()
    api.inVoice(ALICE, VOICE_A)
    await music.onInteraction(command("play", ALICE, { query: "lofi" }))
    await music.onGatewayClose()
    assert.equal(voice.roomId, null)
    await music.onReady(BOT)
    assert.deepEqual(voice.joins, [VOICE_A, VOICE_A])
    assert.equal(music.player.nowPlaying?.item.track.info.title, "lofi")
  })
})

describe("formatting", () => {
  it("isLink", () => {
    assert.equal(isLink("https://youtu.be/x"), true)
    assert.equal(isLink("spotify://track/1"), true)
    assert.equal(isLink("never gonna give you up"), false)
    assert.equal(isLink("ytsearch:abc"), false)
  })
  it("duration", () => {
    assert.equal(duration(0), "0:00")
    assert.equal(duration(213_000), "3:33")
    assert.equal(duration(3_661_000), "1:01:01")
  })
  it("escapes markup in titles", () => {
    assert.equal(esc("a*b_c|d`e[f]<g"), "a\\*b\\_c\\|d\\`e\\[f\\]\\<g")
    assert.match(trackText(track("x", 1000, { uri: "https://e.com/a(b)" })), /\(https:\/\/e\.com\/a%28b%29\)/)
    assert.match(trackText(track("live", 0, { isStream: true })), /\(live\)$/)
  })
})
