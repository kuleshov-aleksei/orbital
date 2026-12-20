import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

vi.mock("@/services/api", () => ({ apiService: {} }))
vi.mock("@/services/sounds", () => ({ playMention: vi.fn() }))
vi.mock("@/services/platform", () => ({ notifyAttention: vi.fn() }))
const ws = vi.hoisted(() => ({
  sendGlobalMessage: vi.fn(),
  isGlobalConnected: vi.fn(() => true),
}))
vi.mock("@/services/websocket", () => ({ wsService: ws }))

import { useBotInteractionsStore } from "./botInteractions"
import { useTextChatStore } from "./textChat"
import type { TextModalOpenEvent } from "@/types/textChat"

const ROOM = "20261110145113MiTbtB"
const BOT = "Rb0tdzLDoqslx8EEy2cM7Q=="
const MSG = "1762770000000000"

function lastSent(type: string): Record<string, unknown> {
  const calls = ws.sendGlobalMessage.mock.calls.filter(([t]) => t === type)
  return calls[calls.length - 1]?.[1] as Record<string, unknown>
}

function lines() {
  return useTextChatStore().systemLines[ROOM] ?? []
}

const modalEvent = (nonce: string): TextModalOpenEvent => ({
  room_id: ROOM,
  interaction_id: "i1",
  nonce,
  bot_id: BOT,
  custom_id: "form",
  title: "Feedback",
  inputs: [{ custom_id: "name", label: "Name", style: "short", required: true }],
})

describe("bot interactions store", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ws.sendGlobalMessage.mockClear()
    ws.isGlobalConnected.mockReturnValue(true)
  })
  afterEach(() => vi.useRealTimers())

  it("keeps a clicked button busy until the server answers", () => {
    const store = useBotInteractionsStore()
    store.click(ROOM, MSG, "go", { botId: BOT })
    const sent = lastSent("text_interaction_component")
    expect(sent).toMatchObject({
      room_id: ROOM,
      message_id: MSG,
      custom_id: "go",
      ephemeral: false,
    })
    expect(store.isBusy(MSG, "go")).toBe(true)

    // A second click while busy sends nothing.
    store.click(ROOM, MSG, "go", { botId: BOT })
    expect(ws.sendGlobalMessage).toHaveBeenCalledTimes(1)

    store.settle("someone-else")
    expect(store.isBusy(MSG, "go")).toBe(true)
    store.settle(sent.nonce as string)
    expect(store.isBusy(MSG, "go")).toBe(false)
  })

  it("marks a click lost after the timeout", () => {
    vi.useFakeTimers()
    const store = useBotInteractionsStore()
    store.click(ROOM, MSG, "go", { botId: BOT, ephemeral: true })
    expect(lastSent("text_interaction_component").ephemeral).toBe(true)
    vi.advanceTimersByTime(11_000)
    expect(store.isBusy(MSG, "go")).toBe(false)
    const [line] = lines()
    expect(line?.kind === "ephemeral" && line.ephemeral.kind === "bot_status").toBe(true)
  })

  it("refuses a click while offline", () => {
    ws.isGlobalConnected.mockReturnValue(false)
    const store = useBotInteractionsStore()
    store.click(ROOM, MSG, "go", { botId: BOT })
    expect(ws.sendGlobalMessage).not.toHaveBeenCalled()
    expect(store.isBusy(MSG, "go")).toBe(false)
    expect(lines()).toHaveLength(1)
  })

  it("opens a form, shows a refusal in it and closes once answered", () => {
    const store = useBotInteractionsStore()
    store.click(ROOM, MSG, "go", { botId: BOT })
    const click = lastSent("text_interaction_component")
    store.onModalOpen(modalEvent(click.nonce as string))
    expect(store.isBusy(MSG, "go")).toBe(false)
    expect(store.modal?.title).toBe("Feedback")

    store.submitModal({ name: "Bo" })
    const submit = lastSent("text_interaction_modal")
    expect(submit).toMatchObject({
      interaction_id: "i1",
      custom_id: "form",
      values: { name: "Bo" },
    })
    expect(store.modal?.submitting).toBe(submit.nonce)

    // A refusal keeps the form open with the reason; other errors pass on.
    expect(store.onError({ code: "invalid", message: "x", nonce: "other" })).toBe(false)
    expect(
      store.onError({
        code: "invalid",
        message: "Name is required",
        nonce: submit.nonce as string,
      }),
    ).toBe(true)
    expect(store.modal?.error).toBe("Name is required")
    expect(store.modal?.submitting).toBeNull()

    store.submitModal({ name: "Bo" })
    store.settle(lastSent("text_interaction_modal").nonce as string)
    expect(store.modal).toBeNull()
  })

  it("forgets everything on reset", () => {
    const store = useBotInteractionsStore()
    store.click(ROOM, MSG, "go", { botId: BOT })
    store.onModalOpen(modalEvent("n1"))
    store.reset()
    expect(store.isBusy(MSG, "go")).toBe(false)
    expect(store.modal).toBeNull()
  })
})
