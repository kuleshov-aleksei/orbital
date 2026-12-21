import { defineStore } from "pinia"
import { ref, computed, watch } from "vue"
import type { PublicUser } from "@/types"
import { SYSTEM_SENDER_ID } from "@/types/textChat"
import { apiService } from "@/services/api"
import { useSoundPackStore } from "./soundPack"
import { useUserStore } from "./user"

export type Presence = "online" | "away" | "offline"

/** Text for a presence (`usersStore.presenceOf`) next to an avatar. */
export const PRESENCE_LABELS: Record<Presence, string> = {
  online: "Online",
  away: "Away",
  offline: "Offline",
}

export const useUsersStore = defineStore("users", () => {
  // State
  const allUsers = ref<PublicUser[]>([])
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const lastOnlineUpdate = ref<number>(0)
  // The list is the offline snapshot: names and avatars only, presence unknown.
  let fromCache = false
  /**
   * Private names the signed-in user gave others (user id → name). Only
   * they see them; the server keeps them per account (GET /api/users/aliases).
   */
  const aliases = ref<Record<string, string>>({})
  // Private names belong to one account: drop them when it changes.
  watch(
    () => useUserStore().userId,
    () => {
      aliases.value = {}
    },
  )

  // Getters
  const userCount = computed(() => allUsers.value.length)

  // Sorted users: online users first, then offline users
  const sortedUsers = computed(() => {
    return [...allUsers.value].sort((a, b) => {
      // Online users come first (true > false, so we invert for descending order)
      if (a.is_online && !b.is_online) return -1
      if (!a.is_online && b.is_online) return 1
      // People before bots within the same online status
      if (!a.is_bot && b.is_bot) return -1
      if (a.is_bot && !b.is_bot) return 1
      // If both have same online status, sort by the name the viewer sees
      return nameOf(a.id, a.nickname).localeCompare(nameOf(b.id, b.nickname))
    })
  })

  const usersByRole = computed(() => {
    const grouped: Record<string, PublicUser[]> = {
      guest: [],
      user: [],
      super_admin: [],
    }

    sortedUsers.value.forEach((user) => {
      if (grouped[user.role]) {
        grouped[user.role].push(user)
      }
    })

    return grouped
  })

  // Actions
  async function fetchAllUsers() {
    if (isLoading.value) return

    isLoading.value = true
    error.value = null

    try {
      const users = await apiService.getAllUsers()
      const now = Date.now()
      const hasRecentWebSocketUpdate = now - lastOnlineUpdate.value < 5000 // 5 seconds

      // Create a map of existing users to preserve their online status
      // (a cached snapshot has no presence worth preserving).
      const existingUsersMap = new Map(
        fromCache ? [] : allUsers.value.map((u) => [u.id, u] as const),
      )
      fromCache = false
      void loadAliases()

      // Merge new users with existing ones, preserving online status from WebSocket
      // If we received WebSocket update in last 5 seconds, trust it over API
      allUsers.value = users.map((user) => {
        const existing = existingUsersMap.get(user.id)
        const apiOnlineStatus = user.is_online

        // If we have recent WebSocket data, prioritize it over API
        // Otherwise, use API status or existing status
        let isOnline: boolean
        if (hasRecentWebSocketUpdate && existing) {
          isOnline = existing.is_online
        } else {
          isOnline = existing?.is_online ?? apiOnlineStatus ?? false
        }

        return {
          ...user,
          is_online: isOnline,
          // Away and mobile come only over WebSocket (user_status); the API
          // doesn't know them.
          status: isOnline ? existing?.status : undefined,
          mobile: isOnline ? existing?.mobile : undefined,
        }
      })

      // Update sound pack store with each user's sound pack preference
      const soundPackStore = useSoundPackStore()
      users.forEach((user) => {
        if (user.sound_pack) {
          soundPackStore.setUserPack(user.id, user.sound_pack)
        }
      })
    } catch (err) {
      console.error("Failed to fetch users:", err)
      error.value = "Failed to load users"
    } finally {
      isLoading.value = false
    }
  }

  /** Shows the cached user list (everyone offline) until the server answers. */
  function hydrateFromCache(users: PublicUser[]) {
    if (allUsers.value.length) return
    allUsers.value = users.map((u) => ({
      ...u,
      is_online: false,
      status: undefined,
      mobile: undefined,
    }))
    fromCache = true
  }

  function updateOnlineStatus(userId: string, isOnline: boolean) {
    const index = allUsers.value.findIndex((u) => u.id === userId)
    if (index !== -1) {
      // Use splice to ensure reactivity in Vue 3. Coming online or going
      // offline clears "away" and mobile; user_status sets them again if needed.
      allUsers.value.splice(index, 1, {
        ...allUsers.value[index],
        is_online: isOnline,
        status: undefined,
        mobile: undefined,
      })
      lastOnlineUpdate.value = Date.now()
    }
  }

  /**
   * user_status: "away" when none of the user's sessions is in use, mobile
   * when every session is the mobile app (backend websocket/presence.go).
   */
  function setUserPresence(userId: string, presence: { away: boolean; mobile: boolean }) {
    const index = allUsers.value.findIndex((u) => u.id === userId)
    if (index === -1) return
    const user = allUsers.value[index]
    if ((user.status === "away") === presence.away && !!user.mobile === presence.mobile) return
    allUsers.value.splice(index, 1, {
      ...user,
      status: presence.away ? "away" : undefined,
      mobile: presence.mobile || undefined,
    })
  }

  function updateOnlineUsersList(onlineUserIds: string[]) {
    allUsers.value = allUsers.value.map((user) => ({
      ...user,
      is_online: onlineUserIds.includes(user.id),
    }))
    lastOnlineUpdate.value = Date.now()
  }

  function addUser(user: PublicUser) {
    // Check if user already exists
    const existingIndex = allUsers.value.findIndex((u) => u.id === user.id)
    if (existingIndex === -1) {
      // New user - add with online status
      allUsers.value.push(user)
    } else {
      // User exists - update online status
      allUsers.value[existingIndex].is_online = true
    }
  }

  function updateUser(user: PublicUser) {
    const index = allUsers.value.findIndex((u) => u.id === user.id)
    if (index !== -1) {
      // Update existing user, preserving is_online if not provided
      // Use splice to ensure reactivity in Vue 3
      const currentOnline = allUsers.value[index].is_online
      allUsers.value.splice(index, 1, {
        ...user,
        is_online: user.is_online !== undefined ? user.is_online : currentOnline,
      })
    } else {
      // If user doesn't exist, add them
      addUser(user)
    }
  }

  /**
   * Drops a deleted account (`user_deleted`): it leaves every list and its
   * stored content falls back to "Deleted user" (see displayName).
   */
  function forgetUser(userId: string) {
    allUsers.value = allUsers.value.filter((u) => u.id !== userId)
  }

  function removeUser(userId: string) {
    const index = allUsers.value.findIndex((u) => u.id === userId)
    if (index !== -1) {
      // Mark user as offline instead of removing
      allUsers.value[index].is_online = false
    }
  }

  function setUsers(users: PublicUser[]) {
    // Merge with existing users to preserve any users not in the connected list
    const userMap = new Map(allUsers.value.map((u) => [u.id, u]))

    // Mark all existing users as offline first
    userMap.forEach((user) => {
      user.is_online = false
    })

    // Update with connected users (they come with is_online: true)
    users.forEach((user) => {
      userMap.set(user.id, user)
    })

    allUsers.value = Array.from(userMap.values())
  }

  function updateUserNickname(userId: string, nickname: string) {
    const user = allUsers.value.find((u) => u.id === userId)
    if (user) {
      user.nickname = nickname
    }
  }

  /**
   * Real nickname for a user id found in stored content (messages, pins,
   * reactions), ignoring private names. Messages outlive accounts: an id
   * missing from the loaded user list belongs to a deleted user.
   */
  function realName(userId: string): string {
    if (userId === SYSTEM_SENDER_ID) return "Reminder"
    const user = allUsers.value.find((u) => u.id === userId)
    if (user) return user.nickname
    // Nothing loaded yet: the user may well exist.
    return allUsers.value.length === 0 ? "Unknown user" : "Deleted user"
  }

  /** The viewer's private name for a user, or undefined. */
  function aliasOf(userId: string | null | undefined): string | undefined {
    return userId ? aliases.value[userId] || undefined : undefined
  }

  /**
   * Name to show for a user id: the viewer's private name for them if set,
   * else the real nickname (see realName). Chat headers add the real one in
   * brackets; compact places (user list, voice room) show only this.
   */
  function displayName(userId: string): string {
    return aliasOf(userId) ?? realName(userId)
  }

  /** Presence for a status dot: offline, away (no session in use) or online. */
  function presenceOf(userId: string): Presence {
    const user = allUsers.value.find((u) => u.id === userId)
    if (!user?.is_online) return "offline"
    return user.status === "away" ? "away" : "online"
  }

  /**
   * Like displayName, for places that already hold the user's nickname (room
   * participants, LiveKit names): private name, else that nickname.
   */
  function nameOf(userId: string | null | undefined, nickname: string): string {
    return aliasOf(userId) ?? nickname
  }

  /**
   * Name the viewer sees for a loaded user, undefined if unknown: turns
   * mention tokens back into "@Name" when a message is edited.
   */
  function knownName(userId: string): string | undefined {
    const user = allUsers.value.find((u) => u.id === userId)
    return user && nameOf(user.id, user.nickname)
  }

  /** Loads the signed-in user's private names; keeps the current ones offline. */
  async function loadAliases() {
    try {
      aliases.value = await apiService.getUserAliases()
    } catch (err) {
      console.warn("Failed to load private names:", err)
    }
  }

  /** Offline snapshot of the private names, never over fresher server data. */
  function hydrateAliases(cached: Record<string, string>) {
    if (Object.keys(aliases.value).length) return
    aliases.value = { ...cached }
  }

  /** Applies a private name change (user_alias WS event or our own save). */
  function applyAlias(userId: string, name: string) {
    const next = { ...aliases.value }
    if (name) next[userId] = name
    else delete next[userId]
    aliases.value = next
  }

  /** Saves a private name for a user; an empty name removes it. */
  async function setAlias(userId: string, name: string) {
    const result = await apiService.setUserAlias(userId, name.trim())
    applyAlias(userId, result.name)
  }

  function updateUserCustomStatus(userId: string, customStatus: string, emoji = "") {
    const index = allUsers.value.findIndex((u) => u.id === userId)
    if (index !== -1) {
      allUsers.value.splice(index, 1, {
        ...allUsers.value[index],
        custom_status: customStatus || undefined,
        custom_status_emoji: emoji || undefined,
      })
    }
  }

  function updateUserAvatar(userId: string, avatarUrl: string) {
    const index = allUsers.value.findIndex((u) => u.id === userId)
    if (index !== -1) {
      allUsers.value.splice(index, 1, {
        ...allUsers.value[index],
        avatar_url: avatarUrl,
      })
    }
  }

  function updateUserTypingPhrases(userId: string, phrases: string[]) {
    const index = allUsers.value.findIndex((u) => u.id === userId)
    if (index !== -1) {
      allUsers.value.splice(index, 1, {
        ...allUsers.value[index],
        typing_phrases: phrases.length ? phrases : undefined,
      })
    }
  }

  // Saves the current user's typing phrases and mirrors them locally
  async function setMyTypingPhrases(userId: string, phrases: string[]) {
    const result = await apiService.updateTypingPhrases(phrases)
    updateUserTypingPhrases(userId, result.typing_phrases ?? [])
  }

  // Sets the current user's custom status on the server and mirrors it locally
  async function setMyCustomStatus(userId: string, customStatus: string, emoji = "") {
    const result = await apiService.updateCustomStatus(customStatus, emoji)
    updateUserCustomStatus(userId, result.custom_status, result.custom_status_emoji)
  }

  return {
    // State
    allUsers,
    isLoading,
    error,
    // Getters
    userCount,
    sortedUsers,
    usersByRole,
    aliases,
    displayName,
    presenceOf,
    realName,
    aliasOf,
    nameOf,
    knownName,
    // Actions
    fetchAllUsers,
    hydrateFromCache,
    addUser,
    updateUser,
    removeUser,
    forgetUser,
    setUsers,
    updateUserNickname,
    updateUserCustomStatus,
    updateUserAvatar,
    setMyCustomStatus,
    updateUserTypingPhrases,
    setMyTypingPhrases,
    updateOnlineStatus,
    setUserPresence,
    updateOnlineUsersList,
    loadAliases,
    hydrateAliases,
    applyAlias,
    setAlias,
  }
})
