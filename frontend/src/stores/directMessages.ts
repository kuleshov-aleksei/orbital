import { defineStore } from "pinia"
import { computed, ref, watch } from "vue"
import { apiService, isNetworkError } from "@/services/api"
import { cacheGet, cachePut } from "@/services/offlineCache"
import type { Room } from "@/types"
import type {
  DirectMessageCreatedEvent,
  DirectMessagesResponse,
  TextMessage,
} from "@/types/textChat"
import { useUserStore } from "./user"
import { useUsersStore } from "./users"
import { usePermissionsStore } from "./permissions"

/**
 * Direct messages (docs/specs/CHAT_SYSTEM.md "Direct messages").
 *
 * A DM is a room of type "dm" that only its two members can see; its
 * messages go through the text chat store like any channel. This store keeps
 * the list (never mixed into roomStore.rooms, which holds channels), the
 * blocked users and which home the sidebar shows.
 */

export interface DirectMessage {
  roomId: string
  otherUserId: string
  lastMessage: TextMessage | null
}

/** Sidebar home: the server's channels, or the direct message list. */
export type SidebarHome = "server" | "dms"

export const useDirectMessagesStore = defineStore("directMessages", () => {
  const usersStore = useUsersStore()
  const userStore = useUserStore()

  const byRoom = ref<Record<string, DirectMessage>>({})
  const blocked = ref<Set<string>>(new Set())
  const home = ref<SidebarHome>("server")
  const loaded = ref(false)
  /** DMs opened in this session are listed even while still empty. */
  const opened = ref<Set<string>>(new Set())

  /** Newest first; DMs nobody wrote in yet are hidden unless opened here. */
  const list = computed(() =>
    Object.values(byRoom.value)
      .filter((dm) => dm.lastMessage || opened.value.has(dm.roomId))
      .sort((a, b) => (b.lastMessage?.created_at_ts ?? 0) - (a.lastMessage?.created_at_ts ?? 0)),
  )

  /** DMs as rooms, so the text chat view can open them like a channel. */
  const rooms = computed<Room[]>(() =>
    Object.values(byRoom.value).map((dm) => ({
      id: dm.roomId,
      name: usersStore.displayName(dm.otherUserId),
      type: "dm",
      user_count: 0,
      max_users: 2,
      category: "",
      sort_order: 0,
      world: "",
    })),
  )

  function isDM(roomId: string | null | undefined): boolean {
    return !!roomId && !!byRoom.value[roomId]
  }

  function otherUserId(roomId: string): string | null {
    return byRoom.value[roomId]?.otherUserId ?? null
  }

  function isBlocked(userId: string): boolean {
    return blocked.value.has(userId)
  }

  function apply(resp: DirectMessagesResponse) {
    const next: Record<string, DirectMessage> = {}
    for (const dm of resp.dms) {
      const known = byRoom.value[dm.room_id]?.lastMessage
      // A live message newer than the response wins.
      const last =
        known && (!dm.last_message || known.seq > dm.last_message.seq) ? known : dm.last_message
      next[dm.room_id] = { roomId: dm.room_id, otherUserId: dm.other_user_id, lastMessage: last }
    }
    byRoom.value = next
    blocked.value = new Set(resp.blocked)
  }

  async function load() {
    try {
      const resp = await apiService.getDirectMessages()
      apply(resp)
      void cachePut("kv", "dms", resp)
    } catch (error) {
      // Offline: the last known list (never over fresh data).
      if (!isNetworkError(error) || loaded.value) {
        console.error("Failed to load direct messages:", error)
        return
      }
      const cached = await cacheGet<DirectMessagesResponse>("kv", "dms")
      if (cached) apply(cached)
    } finally {
      loaded.value = true
    }
  }

  function persist() {
    void cachePut("kv", "dms", {
      dms: Object.values(byRoom.value).map((dm) => ({
        room_id: dm.roomId,
        other_user_id: dm.otherUserId,
        last_message: dm.lastMessage,
      })),
      blocked: [...blocked.value],
    } satisfies DirectMessagesResponse)
  }

  /**
   * Returns the DM room with a user (created on first use) and lists it.
   * Throws the API error (403: blocked / no permission).
   */
  async function ensureWith(userId: string): Promise<string> {
    const res = await apiService.openDirectMessage(userId)
    if (!byRoom.value[res.room_id]) {
      byRoom.value[res.room_id] = { roomId: res.room_id, otherUserId: userId, lastMessage: null }
    }
    // The permission snapshot predates the DM; without it can() says no.
    if (!usePermissionsStore().me?.rooms[res.room_id]) await usePermissionsStore().loadMine()
    opened.value.add(res.room_id)
    return res.room_id
  }

  function markOpened(roomId: string) {
    opened.value.add(roomId)
  }

  function onCreated(data: DirectMessageCreatedEvent) {
    // The other side's permission snapshot needs the new room too.
    if (!usePermissionsStore().me?.rooms[data.room_id]) void usePermissionsStore().loadMine()
    if (!byRoom.value[data.room_id]) {
      byRoom.value[data.room_id] = {
        roomId: data.room_id,
        otherUserId: data.other_user_id,
        lastMessage: null,
      }
    }
  }

  /** text_message_new for any room: keeps the DM list order and preview. */
  function onMessage(msg: TextMessage) {
    const dm = byRoom.value[msg.room_id]
    if (!dm) {
      // A DM we don't know yet (started elsewhere while offline): reload.
      if (msg.room_id && loaded.value && !reloading) {
        reloading = true
        void load().finally(() => (reloading = false))
      }
      return
    }
    if (!dm.lastMessage || msg.seq >= dm.lastMessage.seq) {
      dm.lastMessage = msg
      persist()
    }
  }
  let reloading = false

  /** text_message_updated/deleted: refresh the preview if it is the newest. */
  function onMessageChanged(msg: TextMessage) {
    const dm = byRoom.value[msg.room_id]
    if (dm?.lastMessage?.id === msg.id) dm.lastMessage = msg
  }

  /** text_message_deleted: the newest message went away, fetch the new one. */
  function onMessageDeleted(roomId: string, id: string) {
    if (byRoom.value[roomId]?.lastMessage?.id === id) void load()
  }

  async function setBlocked(userId: string, on: boolean) {
    const res = await apiService.setUserBlocked(userId, on)
    blocked.value = new Set(res.blocked)
    persist()
  }

  /** dm_blocks: the caller changed blocks on another device. */
  function onBlocks(ids: string[]) {
    blocked.value = new Set(ids)
  }

  function showHome(next: SidebarHome) {
    home.value = next
  }

  function reset() {
    byRoom.value = {}
    blocked.value = new Set()
    opened.value = new Set()
    home.value = "server"
    loaded.value = false
  }

  // Another account signed in on this device: nothing of the last one stays.
  watch(
    () => userStore.userId,
    (next, prev) => {
      if (prev && next !== prev) reset()
    },
  )

  return {
    byRoom,
    blocked,
    home,
    loaded,
    list,
    rooms,
    isDM,
    otherUserId,
    isBlocked,
    load,
    ensureWith,
    markOpened,
    onCreated,
    onMessage,
    onMessageChanged,
    onMessageDeleted,
    setBlocked,
    onBlocks,
    showHome,
    reset,
  }
})
