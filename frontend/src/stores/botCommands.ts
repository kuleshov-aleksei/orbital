import { defineStore } from "pinia"
import { ref } from "vue"
import { apiService } from "@/services/api"
import type { AvailableBotCommand } from "@/types/bots"
import { debugError } from "@/utils/debug"

/** A cached list is fetched again after this long. */
const STALE_MS = 60_000

/**
 * Bot slash commands per channel, for the composer's "/" list. Memory only:
 * fetched when a channel's composer needs it, dropped when the server says
 * the commands changed (bot_commands_changed) or permissions changed.
 */
export const useBotCommandsStore = defineStore("botCommands", () => {
  const byRoom = ref<Record<string, { list: AvailableBotCommand[]; at: number }>>({})
  /** Bumped when the cache is dropped, so open composers load again. */
  const version = ref(0)
  const loading = new Map<string, Promise<void>>()

  function forRoom(roomId: string): AvailableBotCommand[] {
    return byRoom.value[roomId]?.list ?? []
  }

  /** Loads a channel's commands unless a fresh list is cached. */
  function load(roomId: string): Promise<void> {
    const cached = byRoom.value[roomId]
    if (cached && Date.now() - cached.at < STALE_MS) return Promise.resolve()
    const running = loading.get(roomId)
    if (running) return running
    const gen = version.value
    const p = apiService
      .getRoomBotCommands(roomId)
      .then((list) => {
        if (gen === version.value) byRoom.value[roomId] = { list, at: Date.now() }
      })
      .catch((error) => debugError("[BotCommands] Failed to load commands:", error))
      .finally(() => loading.delete(roomId))
    loading.set(roomId, p)
    return p
  }

  /** Drops every cached list (the commands or the permissions changed). */
  function invalidate() {
    byRoom.value = {}
    loading.clear()
    version.value++
  }

  function reset() {
    invalidate()
  }

  return { byRoom, version, forRoom, load, invalidate, reset }
})
