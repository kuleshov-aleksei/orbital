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
import { useRoomStore } from "./room"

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

  /** Bumped by reset(): responses of an earlier account are dropped. */
  let generation = 0
  /** Numbers list requests, so a DM added after one started survives it. */
  let loadSeq = 0
  /** roomId → loadSeq when the DM was added live (created / opened). */
  const addedAt = new Map<string, number>()
  /** Deleted previews: a stale list response must not bring them back. */
  const deletedIds = new Set<string>()

  function addLive(roomId: string, otherUser: string) {
    if (!byRoom.value[roomId]) {
      byRoom.value[roomId] = { roomId, otherUserId: otherUser, lastMessage: null }
    }
    addedAt.set(roomId, loadSeq)
  }

  function apply(resp: DirectMessagesResponse, seq: number) {
    const next: Record<string, DirectMessage> = {}
    for (const dm of resp.dms) {
      const cur = byRoom.value[dm.room_id]?.lastMessage
      const known = cur && !deletedIds.has(cur.id) ? cur : null
      const fresh = dm.last_message && !deletedIds.has(dm.last_message.id) ? dm.last_message : null
      // A live message newer than the response wins.
      const last = known && (!fresh || known.seq > fresh.seq) ? known : fresh
      next[dm.room_id] = { roomId: dm.room_id, otherUserId: dm.other_user_id, lastMessage: last }
    }
    // DMs created or opened after this request started aren't in it yet.
    for (const [roomId, dm] of Object.entries(byRoom.value)) {
      if (!next[roomId] && (addedAt.get(roomId) ?? -1) >= seq) next[roomId] = dm
    }
    byRoom.value = next
    blocked.value = new Set(resp.blocked)
  }

  async function load() {
    const gen = generation
    const seq = ++loadSeq
    try {
      const resp = await apiService.getDirectMessages()
      if (gen !== generation) return // another account signed in meanwhile
      apply(resp, seq)
      void cachePut("kv", "dms", resp)
    } catch (error) {
      if (gen !== generation) return
      // Offline: the last known list (never over fresh data).
      if (!isNetworkError(error) || loaded.value) {
        console.error("Failed to load direct messages:", error)
        return
      }
      const cached = await cacheGet<DirectMessagesResponse>("kv", "dms")
      if (cached && gen === generation) apply(cached, seq)
    } finally {
      if (gen === generation) loaded.value = true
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
    const gen = generation
    const res = await apiService.openDirectMessage(userId)
    if (gen !== generation) throw new Error("Signed out while opening the direct message")
    addLive(res.room_id, userId)
    // The permission snapshot predates the DM; without it can() says no.
    if (!usePermissionsStore().me?.rooms[res.room_id]) await usePermissionsStore().loadMine()
    if (gen !== generation) throw new Error("Signed out while opening the direct message")
    opened.value.add(res.room_id)
    return res.room_id
  }

  function markOpened(roomId: string) {
    opened.value.add(roomId)
  }

  function onCreated(data: DirectMessageCreatedEvent) {
    // The other side's permission snapshot needs the new room too.
    if (!usePermissionsStore().me?.rooms[data.room_id]) void usePermissionsStore().loadMine()
    addLive(data.room_id, data.other_user_id)
  }

  /** text_message_new for any room: keeps the DM list order and preview. */
  function onMessage(msg: TextMessage) {
    const dm = byRoom.value[msg.room_id]
    if (!dm) {
      // A server channel: nothing to do here.
      if (useRoomStore().getRoomById(msg.room_id)) return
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
    const dm = byRoom.value[roomId]
    if (dm?.lastMessage?.id !== id) return
    // Drop the preview now; the reload brings the message before it.
    deletedIds.add(id)
    dm.lastMessage = null
    void load()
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
    generation++
    addedAt.clear()
    deletedIds.clear()
    reloading = false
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
