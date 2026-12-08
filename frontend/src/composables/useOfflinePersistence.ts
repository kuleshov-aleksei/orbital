import { watch } from "vue"
import {
  useBadgesStore,
  useCategoryStore,
  useCustomEmojisStore,
  usePermissionsStore,
  useRoomStore,
  useTextChatStore,
  useUserStore,
  useUsersStore,
} from "@/stores"
import type { PermissionsSnapshot } from "@/stores/permissions"
import type { CustomEmojiSnapshot } from "@/stores/customEmojis"
import type { BadgesSnapshot } from "@/stores/badges"
import type { Category, PublicUser, Room } from "@/types"
import { cacheGet, cachePutDebounced, offlineCacheUser } from "@/services/offlineCache"

/**
 * Offline snapshot of the sidebar data: rooms, categories, users (and the
 * private names the user gave them), the user's permissions and every custom emoji resolved so far (text channel messages are cached by stores/textChat.ts).
 *
 * hydrate() shows the snapshot when the server hasn't answered yet; the
 * watchers keep it current from both REST loads and WebSocket updates.
 */
export function useOfflinePersistence() {
  const roomStore = useRoomStore()
  const categoryStore = useCategoryStore()
  const usersStore = useUsersStore()
  const permissionsStore = usePermissionsStore()
  const userStore = useUserStore()
  const textChatStore = useTextChatStore()
  const customEmojisStore = useCustomEmojisStore()
  const badgesStore = useBadgesStore()

  async function hydrate() {
    if (!userStore.hasCompletedAuth || !offlineCacheUser()) return
    const [rooms, categories, users, permissions, emojis, badges, aliases] = await Promise.all([
      cacheGet<Room[]>("kv", "rooms"),
      cacheGet<Category[]>("kv", "categories"),
      cacheGet<PublicUser[]>("kv", "users"),
      cacheGet<PermissionsSnapshot>("kv", "permissions"),
      cacheGet<CustomEmojiSnapshot>("kv", "customEmojis"),
      cacheGet<BadgesSnapshot>("kv", "badges"),
      cacheGet<Record<string, string>>("kv", "userAliases"),
    ])
    // Fresh server data may already be here; never overwrite it.
    if (rooms?.length && !roomStore.rooms.length) roomStore.setRooms(rooms, false)
    if (categories?.length && !categoryStore.categories.length) {
      categoryStore.setCategories(categories)
    }
    if (users?.length) usersStore.hydrateFromCache(users)
    if (aliases) usersStore.hydrateAliases(aliases)
    if (permissions) permissionsStore.hydrateFromCache(permissions)
    if (emojis) customEmojisStore.hydrateFromCache(emojis)
    if (badges) badgesStore.hydrateFromCache(badges)
    // Messages written offline in an earlier session show as queued again.
    void textChatStore.restoreOutbox()
  }

  // Voice participants are live state: a stale list offline would be wrong.
  const roomsForCache = () => roomStore.rooms.map((r) => ({ ...r, users: [], user_count: 0 }))

  watch(
    () => roomStore.rooms,
    () => {
      if (roomStore.roomsFromServer && roomStore.rooms.length) {
        cachePutDebounced("kv", "rooms", roomsForCache)
      }
    },
    { deep: true },
  )
  watch(
    () => categoryStore.categories,
    () => {
      if (roomStore.roomsFromServer && categoryStore.categories.length) {
        cachePutDebounced("kv", "categories", () => categoryStore.categories)
      }
    },
    { deep: true },
  )
  watch(
    () => usersStore.allUsers,
    (users) => {
      if (users.length) cachePutDebounced("kv", "users", () => usersStore.allUsers)
    },
    { deep: true },
  )
  // Private names: offline, chat would fall back to the real nicknames.
  watch(
    () => usersStore.aliases,
    () => cachePutDebounced("kv", "userAliases", () => usersStore.aliases),
  )
  watch(
    () => [permissionsStore.me, permissionsStore.roles, permissionsStore.userRoles],
    () => {
      if (permissionsStore.me) {
        cachePutDebounced("kv", "permissions", () => permissionsStore.snapshot())
      }
    },
  )

  // Custom emojis resolved so far: without them, offline text shows `:shortcode:`.
  watch(
    () => customEmojisStore.version,
    () => {
      cachePutDebounced("kv", "customEmojis", () => {
        const snap = customEmojisStore.snapshot()
        return snap.emojis.length || Object.keys(snap.shortcodes).length ? snap : undefined
      })
    },
  )

  // Badge definitions and who holds what: without them, offline profiles show
  // no badges at all.
  watch(
    () => badgesStore.version,
    () => {
      cachePutDebounced("kv", "badges", () => {
        const snap = badgesStore.snapshot()
        return snap.badges.length ? snap : undefined
      })
    },
  )

  return { hydrate }
}
