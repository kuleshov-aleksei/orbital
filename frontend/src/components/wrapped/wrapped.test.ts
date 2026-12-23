import { createSSRApp, h } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WrappedChat, WrappedView, WrappedVoice } from "@/types/wrapped"

const api = vi.hoisted(() => ({ getMine: vi.fn(), markSeen: vi.fn() }))
vi.mock("@/services/wrappedApi", () => ({ wrappedApi: api }))
const platform = vi.hoisted(() => ({ capacitor: false }))
vi.mock("@/services/platform", () => ({ isCapacitor: () => platform.capacitor }))

import { useAppStore } from "@/stores/app"
import { useWrappedStore } from "@/stores/wrapped"
import devStats from "./devStats.json"
import { formatDay, formatDuration, headlineTime, inDays } from "./format"
import { LANGUAGE_COLORS } from "./languageColors"
import SlideOutro from "./SlideOutro.vue"
import { slidesFor } from "./slides"

const voice: WrappedVoice = {
  seconds: 90_000,
  company_seconds: 80_000,
  joins: 12,
  active_days: 9,
  longest_streak: 3,
  days: [{ date: "2026-09-01", seconds: 90_000 }],
  hours: Array(24).fill(0),
  weekdays: Array(7).fill(0),
  night_seconds: 0,
  longest_seconds: 9_000,
  longest_date: "2026-09-01",
  room_name: "Lounge",
  room_seconds: 50_000,
}
const chat: WrappedChat = {
  messages: 40,
  gifs: 2,
  files: 1,
  busiest_date: "2026-12-01",
  busiest_count: 9,
  reactions_given: 4,
  reactions_received: 0,
  emojis: [{ emoji: "👍", count: 4 }],
}
const makeView = (over: Partial<WrappedView> = {}): WrappedView => ({
  year: 2026,
  active: true,
  seen: false,
  eligible: true,
  chat_pending: false,
  computed_at: "2026-12-23T12:00:00Z",
  since: "2026-08-10",
  outro_message: "",
  voice,
  chat,
  ...over,
})

describe("slidesFor", () => {
  it("shows everything to an active user", () => {
    expect(slidesFor(makeView())).toEqual([
      "intro",
      "voice",
      "days",
      "rhythm",
      "longest",
      "chat",
      "reactions",
      "built",
      "outro",
    ])
  })

  it("skips slides without data", () => {
    expect(slidesFor(makeView({ voice: null, chat: null }))).toEqual(["intro", "built", "outro"])
    const quiet = { ...voice, seconds: 40, active_days: 0, longest_seconds: 40 }
    const silent = { ...chat, messages: 0, files: 0, reactions_given: 0 }
    expect(slidesFor(makeView({ voice: quiet, chat: silent }))).toEqual(["intro", "built", "outro"])
    const onlyReacts = { ...chat, messages: 0, files: 0 }
    expect(slidesFor(makeView({ voice: null, chat: onlyReacts }))).toContain("reactions")
  })
})

describe("wrapped store", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    platform.capacitor = false
    api.markSeen.mockResolvedValue(undefined)
  })
  async function loaded(over: Partial<WrappedView> = {}) {
    api.getMine.mockResolvedValue(makeView(over))
    const store = useWrappedStore()
    await store.load()
    return store
  }

  it("opens by itself once", async () => {
    const store = await loaded()
    expect(store.wantsToOpen).toBe(true)
    store.openDeck()
    expect(store.isOpen).toBe(true)
    expect(api.markSeen).toHaveBeenCalledTimes(1)
    store.closeDeck()
    expect(store.wantsToOpen).toBe(false)

    store.openDeck()
    expect(store.isOpen).toBe(true)
    expect(api.markSeen).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["seen", { seen: true }],
    ["not enough activity", { eligible: false }],
    ["messages still being counted", { chat_pending: true }],
  ])("stays closed but available: %s", async (_name, over) => {
    const store = await loaded(over)
    expect(store.wantsToOpen).toBe(false)
    expect(store.available).toBe(true)
  })

  it("is not there after the season, on phones or in the Android app", async () => {
    expect((await loaded({ active: false })).available).toBe(false)

    const store = await loaded()
    useAppStore().setMobile(true)
    expect(store.available).toBe(false)
    store.openDeck()
    expect(store.isOpen).toBe(false)
    expect(api.markSeen).not.toHaveBeenCalled()

    platform.capacitor = true
    setActivePinia(createPinia())
    expect((await loaded()).available).toBe(false)
  })

  it("drops an answer for the previous account", async () => {
    let answer!: (view: WrappedView) => void
    api.getMine.mockReturnValue(new Promise<WrappedView>((resolve) => (answer = resolve)))
    const store = useWrappedStore()
    const request = store.load()
    store.reset()
    answer(makeView())
    await request
    expect(store.view).toBeNull()
  })
})

describe("outro", () => {
  const render = (outro_message: string) =>
    renderToString(
      createSSRApp({
        render: () => h(SlideOutro, { view: { year: 2026, outro_message }, active: true }),
      }),
    )

  it("shows the message as plain text", async () => {
    const html = await render("Thanks!\n<img src=x onerror=alert(1)>")
    expect(html).toContain("Thanks!\n&lt;img src=x onerror=alert(1)&gt;")
    expect(html).toContain("Here&#39;s to 2027")
  })

  it("only says goodbye without one", async () => {
    const html = await render("")
    expect(html).not.toContain("wrapped-outro-message")
    expect(html).toContain("Here&#39;s to 2027")
  })
})

describe("texts", () => {
  it("formats times", () => {
    expect(formatDuration(52_560)).toBe("14 h 36 min")
    expect(formatDuration(3_599)).toBe("1 h")
    expect(formatDuration(20)).toBe("under a minute")
    expect(headlineTime(5_400)).toEqual({ value: 90, unit: "minutes" })
    expect(headlineTime(1_850_400)).toEqual({ value: 514, unit: "hours" })
    expect(inDays(1_850_400)).toBe("21 days and 10 hours")
    expect(inDays(86_400)).toBe("1 day")
    expect(inDays(50_000)).toBeNull()
    expect(formatDay("2026-08-10")).toBe("10 August")
  })
})

it("has a colour for every language in the graph", () => {
  expect(LANGUAGE_COLORS).toHaveLength(devStats.languages.length)
  for (const p of devStats.points) expect(p.lines).toHaveLength(devStats.languages.length)
})
