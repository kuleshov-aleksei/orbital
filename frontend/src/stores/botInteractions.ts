import { defineStore } from "pinia"
import { ref } from "vue"
import { wsService } from "@/services/websocket"
import { useTextChatStore } from "@/stores/textChat"
import type { TextErrorEvent, TextModalOpenEvent } from "@/types/textChat"

/** How long a click or a form may wait for the server before it counts as
 * lost (the server always answers within a few seconds). */
export const INTERACTION_TIMEOUT_MS = 10_000

/** A bot's form, open for this user. */
export interface OpenBotModal extends TextModalOpenEvent {
  /** The submit's nonce while it waits for the server. */
  submitting: string | null
  error: string | null
}

function newNonce(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * Clicks on bot buttons and bot forms (docs/specs/BOTS.md §8.4). A click
 * keeps its button busy until the server answers with a line or a dismiss
 * carrying the click's nonce (or opens a form); a form stays open until its
 * submit is answered the same way, or refused with text_error.
 */
export const useBotInteractionsStore = defineStore("botInteractions", () => {
  /** Busy buttons: "<message id>|<custom_id>" → nonce. */
  const busy = ref<Record<string, string>>({})
  const modal = ref<OpenBotModal | null>(null)
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  const keyOf = (messageId: string, customId: string) => `${messageId}|${customId}`

  function isBusy(messageId: string, customId: string): boolean {
    return !!busy.value[keyOf(messageId, customId)]
  }

  function clearTimer(nonce: string) {
    const t = timers.get(nonce)
    if (t) clearTimeout(t)
    timers.delete(nonce)
  }

  /** The server answered the interaction with this nonce. */
  function settle(nonce: string) {
    for (const [key, n] of Object.entries(busy.value)) {
      if (n === nonce) delete busy.value[key]
    }
    if (modal.value?.submitting === nonce) modal.value = null
    clearTimer(nonce)
  }

  function click(
    roomId: string,
    messageId: string,
    customId: string,
    opts: { botId: string; ephemeral?: boolean },
  ) {
    const key = keyOf(messageId, customId)
    if (busy.value[key]) return
    const textChat = useTextChatStore()
    const nonce = newNonce()
    if (!wsService.isGlobalConnected()) {
      textChat.showBotStatus(
        roomId,
        nonce,
        { bot_id: opts.botId, command: "" },
        "failed",
        "You are offline. Try again once you are connected.",
      )
      return
    }
    busy.value[key] = nonce
    wsService.sendGlobalMessage("text_interaction_component", {
      room_id: roomId,
      message_id: messageId,
      custom_id: customId,
      ephemeral: !!opts.ephemeral,
      nonce,
    })
    timers.set(
      nonce,
      setTimeout(() => {
        if (busy.value[key] !== nonce) return
        settle(nonce)
        textChat.showBotStatus(
          roomId,
          nonce,
          { bot_id: opts.botId, command: "" },
          "failed",
          "Not delivered. The connection may be down.",
        )
      }, INTERACTION_TIMEOUT_MS),
    )
  }

  function onModalOpen(data: TextModalOpenEvent) {
    settle(data.nonce)
    modal.value = { ...data, submitting: null, error: null }
  }

  function closeModal() {
    if (modal.value?.submitting) clearTimer(modal.value.submitting)
    modal.value = null
  }

  function submitModal(values: Record<string, string>) {
    const m = modal.value
    if (!m || m.submitting) return
    if (!wsService.isGlobalConnected()) {
      m.error = "You are offline. Try again once you are connected."
      return
    }
    const nonce = newNonce()
    m.submitting = nonce
    m.error = null
    wsService.sendGlobalMessage("text_interaction_modal", {
      interaction_id: m.interaction_id,
      custom_id: m.custom_id,
      values,
      nonce,
    })
    timers.set(
      nonce,
      setTimeout(() => {
        if (modal.value?.submitting !== nonce) return
        modal.value.submitting = null
        modal.value.error = "Not delivered. The connection may be down."
      }, INTERACTION_TIMEOUT_MS),
    )
  }

  /** A refused form submit; true when it was one (the form shows why). */
  function onError(data: TextErrorEvent): boolean {
    const m = modal.value
    if (!data.nonce || m?.submitting !== data.nonce) return false
    clearTimer(data.nonce)
    m.submitting = null
    m.error = data.message
    return true
  }

  function reset() {
    for (const t of timers.values()) clearTimeout(t)
    timers.clear()
    busy.value = {}
    modal.value = null
  }

  return {
    busy,
    modal,
    isBusy,
    click,
    settle,
    onModalOpen,
    closeModal,
    submitModal,
    onError,
    reset,
  }
})
