import { defineStore } from "pinia"
import { computed, ref, watch } from "vue"
import { apiService } from "@/services/api"
import type { Bot, BotInput } from "@/types/bots"
import { useUserStore } from "./user"

/**
 * The developer portal (Settings → Developer, docs/specs/BOTS.md §9): the
 * signed-in user's bots and the bots offered to them. Memory only (never
 * cached on the device); cleared when another account signs in.
 */
export const useDeveloperStore = defineStore("developer", () => {
  const userStore = useUserStore()

  const bots = ref<Bot[]>([])
  /** Bots someone offered to this user (Bot.transfer is the offer). */
  const offered = ref<Bot[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  let generation = 0

  const sorted = computed(() =>
    [...bots.value].sort((a, b) => a.created_at.localeCompare(b.created_at)),
  )

  async function load() {
    const gen = ++generation
    loading.value = true
    try {
      const res = await apiService.listMyBots()
      if (gen !== generation) return
      bots.value = res.bots ?? []
      offered.value = res.transfers ?? []
      loaded.value = true
    } finally {
      if (gen === generation) loading.value = false
    }
  }

  function put(bot: Bot) {
    const i = bots.value.findIndex((b) => b.id === bot.id)
    if (i >= 0) bots.value.splice(i, 1, bot)
    else bots.value.push(bot)
  }

  /** Creates a bot; the token comes back once and is only shown, never stored. */
  async function create(input: BotInput): Promise<{ bot: Bot; token: string }> {
    const res = await apiService.createBot(input)
    put(res.bot)
    return res
  }

  async function update(id: string, input: BotInput): Promise<Bot> {
    const bot = await apiService.updateBot(id, input)
    put(bot)
    return bot
  }

  async function regenerateToken(id: string): Promise<string> {
    const res = await apiService.regenerateBotToken(id)
    put(res.bot)
    return res.token
  }

  async function uploadAvatar(id: string, file: Blob): Promise<void> {
    put(await apiService.uploadBotAvatar(id, file))
  }

  async function remove(id: string) {
    await apiService.deleteBot(id)
    bots.value = bots.value.filter((b) => b.id !== id)
  }

  async function offerTransfer(id: string, userId: string) {
    put(await apiService.offerBotTransfer(id, userId))
  }

  async function cancelTransfer(id: string) {
    put(await apiService.cancelBotTransfer(id))
  }

  async function answerTransfer(id: string, accept: boolean) {
    const bot = await apiService.answerBotTransfer(id, accept)
    offered.value = offered.value.filter((b) => b.id !== id)
    if (accept && bot) put(bot)
  }

  /**
   * A bot_updated / bot_removed / bot_transfer_* event: the super admin
   * reviewed a bot, a transfer was answered or offered. Refetch if the
   * portal was opened in this session.
   */
  function onServerEvent() {
    if (loaded.value) void load().catch(() => {})
  }

  function reset() {
    generation++
    bots.value = []
    offered.value = []
    loaded.value = false
    loading.value = false
  }

  watch(
    () => userStore.userId,
    (next, prev) => {
      if (prev && next !== prev) reset()
    },
  )

  return {
    bots,
    sorted,
    offered,
    loaded,
    loading,
    load,
    create,
    update,
    regenerateToken,
    uploadAvatar,
    remove,
    offerTransfer,
    cancelTransfer,
    answerTransfer,
    onServerEvent,
    reset,
  }
})
