import { onMounted, onUnmounted, watch, ref } from "vue"
import {
  useRoomStore,
  useCategoryStore,
  useAppStore,
  useUserStore,
  useUsersStore,
  useSoundPackStore,
  useChatStore,
  usePermissionsStore,
  useSoundboardStore,
  useCustomEmojisStore,
  useBadgesStore,
  useTextChatStore,
  useTextNotifyStore,
  useDirectMessagesStore,
  useConfigStore,
  useConnectionStore,
  useCallStore,
} from "@/stores"
import { wsService } from "@/services/websocket"
import type {
  ConnectionCallback,
  DisconnectionCallback,
  MessageCallback,
} from "@/services/websocket"
import { apiService, type ServerTheme } from "@/services/api"
import { useThemeGalleryStore } from "@/stores/themeGallery"
import { useDeveloperStore } from "@/stores/developer"
import { useBotCommandsStore } from "@/stores/botCommands"
import { useBotInteractionsStore } from "@/stores/botInteractions"
import { buildLogReport } from "@/services/systemInfo"
import { debugLog, debugError } from "@/utils/debug"
import type {
  User,
  Room,
  Category,
  PublicUser,
  ChatMessage,
  MediaStatesMessage,
  UserMediaState,
  SoundPlayedData,
  SoundboardCooldownData,
} from "@/types"

import type {
  TextEphemeralDismissEvent,
  TextEphemeralEvent,
  TextErrorEvent,
  TextModalOpenEvent,
  TextMessageDeletedEvent,
  TextMessageNewEvent,
  DirectMessageCreatedEvent,
  TextMessageUpdatedEvent,
  TextReadStateEvent,
  TextMentionEvent,
  TextNotifySettingsEvent,
  TextTypingEvent,
} from "@/types/textChat"

declare const __APP_VERSION__: string

const appVersion = __APP_VERSION__

export function useWebSocketHandlers() {
  const roomStore = useRoomStore()
  const categoryStore = useCategoryStore()
  const appStore = useAppStore()
  const usersStore = useUsersStore()
  const developerStore = useDeveloperStore()
  const botCommandsStore = useBotCommandsStore()
  const botInteractionsStore = useBotInteractionsStore()
  const userStore = useUserStore()
  const soundPackStore = useSoundPackStore()
  const chatStore = useChatStore()
  const permissionsStore = usePermissionsStore()
  const soundboardStore = useSoundboardStore()
  const customEmojisStore = useCustomEmojisStore()
  const badgesStore = useBadgesStore()
  const textChatStore = useTextChatStore()
  const textNotifyStore = useTextNotifyStore()
  const dmStore = useDirectMessagesStore()
  const configStore = useConfigStore()
  const connectionStore = useConnectionStore()
  const callStore = useCallStore()
  const hasConnected = ref(false)

  // The server dropped us from the active room without us asking. reason is
  // "kicked" / "permission_revoked" (Hub.RemoveUserFromRoom); it is absent for
  // a ping timeout or a /leave sent by another session of the same account.
  const logRemovedFromRoom = (roomId: string, reason?: string) => {
    debugLog(
      `[WebSocket] Current user was removed from room ${roomId} (reason: ${reason || "none: ping timeout or another session left"}), cleaning up...`,
    )
  }

  const cleanupFns: Array<() => void> = []

  const onCleanup = (fn: () => void) => {
    cleanupFns.push(fn)
  }

  const setupWebSocketListeners = () => {
    const onRoomUsers: MessageCallback = (message) => {
      const data = message.data as User[]
      roomStore.setCurrentRoomUsers(data)
    }
    wsService.on("room_users", onRoomUsers)
    onCleanup(() => wsService.off("room_users", onRoomUsers))

    const onChatHistory: MessageCallback = (message) => {
      const data = message.data as { room_id: string; messages: ChatMessage[] }
      chatStore.setMessages(data.room_id, data.messages)
      chatStore.setActiveRoom(data.room_id)
    }
    wsService.on("chat_history", onChatHistory)
    onCleanup(() => wsService.off("chat_history", onChatHistory))

    const onNewMessage: MessageCallback = (message) => {
      const data = message.data as { room_id: string; message: ChatMessage }
      chatStore.addMessage(data.room_id, data.message)
    }
    wsService.on("new_message", onNewMessage)
    onCleanup(() => wsService.off("new_message", onNewMessage))

    const onNicknameChange: MessageCallback = (message) => {
      const data = message.data as { user_id: string; nickname: string }
      roomStore.updateCurrentRoomUser(data.user_id, {
        nickname: data.nickname,
      })
      roomStore.updateUserNickname(data.user_id, data.nickname)
    }
    wsService.on("nickname_change", onNicknameChange)
    onCleanup(() => wsService.off("nickname_change", onNicknameChange))

    const onRoomUserLeft: MessageCallback = (message) => {
      const data = message.data as { room_id: string; user: User; reason?: string }
      roomStore.removeUserFromRoom(data.room_id, data.user.id)

      if (data.user.id === userStore.userId && roomStore.activeRoomId === data.room_id) {
        // The echo of our own leave: handleLeaveRoom finishes the cleanup.
        if (callStore.isLeavingRoom) return
        logRemovedFromRoom(data.room_id, data.reason)
        roomStore.setActiveRoom(null)
        if (appStore.isMobile) {
          appStore.showRoomsView()
        }
      }
    }
    wsService.on("room_user_left", onRoomUserLeft)
    onCleanup(() => wsService.off("room_user_left", onRoomUserLeft))

    const onConnect: ConnectionCallback = () => {
      appStore.clearError()
    }
    wsService.onConnection(onConnect)
    onCleanup(() => wsService.removeConnectionCallback(onConnect))

    const onDisconnect: DisconnectionCallback = (event) => {
      if (!event.wasClean) {
        appStore.setError("Connection lost. Attempting to reconnect...")
      }
    }
    wsService.onDisconnection(onDisconnect)
    onCleanup(() => wsService.removeDisconnectionCallback(onDisconnect))

    // Super admin requested this user's debug logs
    const recentLogRequests = new Map<string, number>()
    const onRequestLogs: MessageCallback = async (message) => {
      const data = message.data as { request_id: string } | undefined
      if (!data?.request_id) return

      const now = Date.now()
      for (const [requestId, timestamp] of recentLogRequests) {
        if (now - timestamp > 60000) {
          recentLogRequests.delete(requestId)
        }
      }
      if (recentLogRequests.has(data.request_id)) return
      recentLogRequests.set(data.request_id, now)

      const user = userStore.currentUser
      if (!user) {
        debugLog("[LogRequest] Logs requested but user is not authenticated, skipping")
        return
      }

      debugLog("[LogRequest] Logs requested by a super admin, sending...")
      try {
        const { logs, system_info } = await buildLogReport()
        await apiService.sendLogs(user.id, user.nickname, appVersion, logs, system_info)
        debugLog("[LogRequest] Logs sent successfully")
      } catch (error) {
        debugError("[LogRequest] Failed to send requested logs:", error)
      }
    }
    wsService.on("request_logs", onRequestLogs)
    onCleanup(() => wsService.off("request_logs", onRequestLogs))
  }

  const setupGlobalWebSocketListeners = () => {
    // RBAC changed somewhere: refetch our permissions and the (filtered)
    // room/category lists. The backend has already enforced the change.
    let permissionsRefresh: Promise<void> | null = null
    const onPermissionsUpdated: MessageCallback = () => {
      // Who may run which bot command depends on permissions.
      botCommandsStore.invalidate()
      if (permissionsRefresh) return
      permissionsRefresh = (async () => {
        try {
          await permissionsStore.refresh()
          const [rooms, categories] = await Promise.all([
            apiService.getRooms(true),
            apiService.getCategories(),
          ])
          roomStore.setRooms(rooms)
          categoryStore.setCategories(categories)
        } catch (error) {
          debugError("[WebSocket] Failed to refresh after permissions_updated:", error)
        } finally {
          permissionsRefresh = null
        }
      })()
    }
    wsService.onGlobal("permissions_updated", onPermissionsUpdated)
    onCleanup(() => wsService.offGlobal("permissions_updated", onPermissionsUpdated))

    // Someone picked which of their roles colors their name (cosmetic only).
    const onColorRoleUpdated: MessageCallback = (message) => {
      const data = message.data as { user_id?: string; role_id?: string } | undefined
      if (data?.user_id) permissionsStore.applyColorRole(data.user_id, data.role_id || null)
    }
    wsService.onGlobal("color_role_updated", onColorRoleUpdated)
    onCleanup(() => wsService.offGlobal("color_role_updated", onColorRoleUpdated))

    const onPermissionDenied: MessageCallback = (message) => {
      const data = message.data as { action?: string } | undefined
      appStore.setError(
        data?.action === "join_room"
          ? "You don't have permission to join this room."
          : "You don't have permission to do that.",
      )
    }
    wsService.on("permission_denied", onPermissionDenied)
    onCleanup(() => wsService.off("permission_denied", onPermissionDenied))

    // Soundboard: every client plays the clip locally with its own volume.
    const onSoundPlayed: MessageCallback = (message) => {
      const data = message.data as SoundPlayedData
      if (data.room_id !== roomStore.activeRoomId) return
      void soundboardStore.onSoundPlayed(data)
    }
    wsService.on("sound_played", onSoundPlayed)
    onCleanup(() => wsService.off("sound_played", onSoundPlayed))

    // The server's wait before this user can play again. Sent to every socket
    // of the user, so listen on both.
    const onSoundboardCooldown: MessageCallback = (message) => {
      soundboardStore.onCooldown(message.data as SoundboardCooldownData)
    }
    wsService.on("soundboard_cooldown", onSoundboardCooldown)
    wsService.onGlobal("soundboard_cooldown", onSoundboardCooldown)
    onCleanup(() => {
      wsService.off("soundboard_cooldown", onSoundboardCooldown)
      wsService.offGlobal("soundboard_cooldown", onSoundboardCooldown)
    })

    const onSoundboardUpdated: MessageCallback = () => {
      soundboardStore.onLibraryChanged()
    }
    wsService.onGlobal("soundboard_updated", onSoundboardUpdated)
    onCleanup(() => wsService.offGlobal("soundboard_updated", onSoundboardUpdated))

    const onCustomEmojisUpdated: MessageCallback = () => {
      customEmojisStore.onLibraryChanged()
    }
    wsService.onGlobal("custom_emojis_updated", onCustomEmojisUpdated)
    onCleanup(() => wsService.offGlobal("custom_emojis_updated", onCustomEmojisUpdated))

    // A super admin reviewed one of my theme submissions (stores/themeGallery.ts).
    const onThemeReviewUpdated: MessageCallback = (message) => {
      useThemeGalleryStore().onReviewUpdated(message.data as ServerTheme)
    }
    wsService.onGlobal("theme_review_updated", onThemeReviewUpdated)
    onCleanup(() => wsService.offGlobal("theme_review_updated", onThemeReviewUpdated))

    // Badge library changed (created/edited/deleted): definitions and the
    // assignments can both have changed (a delete drops its holders).
    const onBadgesUpdated: MessageCallback = () => {
      void badgesStore.onLibraryChanged()
    }
    wsService.onGlobal("badges_updated", onBadgesUpdated)
    onCleanup(() => wsService.offGlobal("badges_updated", onBadgesUpdated))

    // One user's badges changed: patch that user in place.
    const onUserBadgesUpdated: MessageCallback = (message) => {
      const data = message.data as
        | {
            user_id?: string
            badges?: { badge_id: string; assigned_at: string; displayed?: boolean }[]
          }
        | undefined
      if (data?.user_id) badgesStore.applyUserBadges(data.user_id, data.badges ?? [])
    }
    wsService.onGlobal("user_badges_updated", onUserBadgesUpdated)
    onCleanup(() => wsService.offGlobal("user_badges_updated", onUserBadgesUpdated))

    const onRoomCreated: MessageCallback = (message) => {
      const newRoom = message.data as Room
      debugLog("Received room_created event:", newRoom)
      roomStore.addRoom(newRoom)
      debugLog("Added new room to list:", newRoom.name)
    }
    wsService.onGlobal("room_created", onRoomCreated)
    onCleanup(() => wsService.offGlobal("room_created", onRoomCreated))

    const onGlobalNicknameChange: MessageCallback = (message) => {
      const data = message.data as { user_id: string; nickname: string }
      roomStore.updateUserNickname(data.user_id, data.nickname)
      usersStore.updateUserNickname(data.user_id, data.nickname)
    }
    wsService.onGlobal("nickname_change", onGlobalNicknameChange)
    onCleanup(() => wsService.offGlobal("nickname_change", onGlobalNicknameChange))

    const onRoomUserJoined: MessageCallback = (message) => {
      const data = message.data as { room_id: string; user: User }
      roomStore.addUserToRoom(data.room_id, data.user)
    }
    wsService.onGlobal("room_user_joined", onRoomUserJoined)
    onCleanup(() => wsService.offGlobal("room_user_joined", onRoomUserJoined))

    const onGlobalRoomUserLeft: MessageCallback = (message) => {
      const data = message.data as { room_id: string; user: User; reason?: string }
      roomStore.removeUserFromRoom(data.room_id, data.user.id)

      if (data.user.id === userStore.userId && roomStore.activeRoomId === data.room_id) {
        // The echo of our own leave: handleLeaveRoom finishes the cleanup.
        if (callStore.isLeavingRoom) return
        logRemovedFromRoom(data.room_id, data.reason)
        roomStore.setActiveRoom(null)
        if (appStore.isMobile) {
          appStore.showRoomsView()
        }
      }
    }
    wsService.onGlobal("room_user_left", onGlobalRoomUserLeft)
    onCleanup(() => wsService.offGlobal("room_user_left", onGlobalRoomUserLeft))

    const onCategoryCreated: MessageCallback = (message) => {
      const newCategory = message.data as Category
      debugLog("Received category_created event:", newCategory)
      categoryStore.addCategory(newCategory)
    }
    wsService.onGlobal("category_created", onCategoryCreated)
    onCleanup(() => wsService.offGlobal("category_created", onCategoryCreated))

    const onCategoryRenamed: MessageCallback = (message) => {
      const updatedCategory = message.data as Category
      debugLog("Received category_renamed event:", updatedCategory)
      const oldCategory = categoryStore.getCategoryById(updatedCategory.id)
      if (oldCategory) {
        categoryStore.updateCategory(updatedCategory.id, {
          name: updatedCategory.name,
        })
        debugLog("Renamed category from", oldCategory.name, "to", updatedCategory.name)
      }
    }
    wsService.onGlobal("category_renamed", onCategoryRenamed)
    onCleanup(() => wsService.offGlobal("category_renamed", onCategoryRenamed))

    const onCategoryDeleted: MessageCallback = (message) => {
      const data = message.data as {
        category_id: string
        deleted_rooms: boolean
        migrated_rooms: string[]
        target_category_id: string
      }
      debugLog("Received category_deleted event:", data)
      const deletedCategory = categoryStore.getCategoryById(data.category_id)
      if (deletedCategory) {
        categoryStore.removeCategory(data.category_id)
        debugLog("Deleted category:", deletedCategory.name)
      }
    }
    wsService.onGlobal("category_deleted", onCategoryDeleted)
    onCleanup(() => wsService.offGlobal("category_deleted", onCategoryDeleted))

    const onCategoryOrderUpdated: MessageCallback = (message) => {
      const data = message.data as { orders: Record<string, number> }
      debugLog("Received category_order_updated event:", data)
      categoryStore.reorderCategories(data.orders)
      debugLog("Updated category order")
    }
    wsService.onGlobal("category_order_updated", onCategoryOrderUpdated)
    onCleanup(() => wsService.offGlobal("category_order_updated", onCategoryOrderUpdated))

    const onRoomUpdated: MessageCallback = (message) => {
      const data = message.data as {
        room_id: string
        room: Room
        old_category: string
      }
      debugLog("Received room_updated event:", data)
      roomStore.updateRoom(data.room_id, data.room)
      debugLog("Updated room:", data.room.name)
    }
    wsService.onGlobal("room_updated", onRoomUpdated)
    onCleanup(() => wsService.offGlobal("room_updated", onRoomUpdated))

    const onRoomDeleted: MessageCallback = (message) => {
      const data = message.data as { room_id: string; category: string }
      debugLog("Received room_deleted event:", data)
      roomStore.removeRoom(data.room_id)
      debugLog("Deleted room:", data.room_id)

      if (roomStore.activeRoomId === data.room_id) {
        roomStore.setActiveRoom(null)
        if (appStore.isMobile) {
          appStore.showRoomsView()
        }
      }
    }
    wsService.onGlobal("room_deleted", onRoomDeleted)
    onCleanup(() => wsService.offGlobal("room_deleted", onRoomDeleted))

    // Text channels: events arrive on the global socket only.
    const textHandlers: Array<[string, MessageCallback]> = [
      [
        "text_message_new",
        (m) => {
          const data = m.data as TextMessageNewEvent
          textChatStore.onMessageNew(data)
          dmStore.onMessage(data.message)
        },
      ],
      [
        "text_message_updated",
        (m) => {
          const data = m.data as TextMessageUpdatedEvent
          textChatStore.onMessageUpdated(data)
          dmStore.onMessageChanged(data.message)
        },
      ],
      // Direct messages (docs/specs/CHAT_SYSTEM.md "Direct messages").
      ["dm_created", (m) => dmStore.onCreated(m.data as DirectMessageCreatedEvent)],
      ["dm_blocks", (m) => dmStore.onBlocks((m.data as { blocked?: string[] }).blocked ?? [])],
      [
        "text_message_deleted",
        (m) => {
          const data = m.data as TextMessageDeletedEvent
          textChatStore.onMessageDeleted(data)
          dmStore.onMessageDeleted(data.room_id, data.id)
        },
      ],
      ["text_read_state", (m) => textChatStore.onReadState(m.data as TextReadStateEvent)],
      [
        "text_error",
        (m) => {
          const data = m.data as TextErrorEvent
          // A refused bot form keeps the form open with the reason.
          if (!botInteractionsStore.onError(data)) textChatStore.onError(data)
        },
      ],
      [
        "text_ephemeral",
        (m) => {
          const data = m.data as TextEphemeralEvent
          // Lines about a button click or a form carry its nonce as id.
          botInteractionsStore.settle(data.ephemeral.id)
          textChatStore.onEphemeral(data)
        },
      ],
      [
        "text_ephemeral_dismiss",
        (m) => {
          const data = m.data as TextEphemeralDismissEvent
          botInteractionsStore.settle(data.id)
          textChatStore.onEphemeralDismiss(data)
        },
      ],
      [
        "text_interaction_modal_open",
        (m) => botInteractionsStore.onModalOpen(m.data as TextModalOpenEvent),
      ],
      // A bot registered, replaced or lost commands: composers load again.
      ["bot_commands_changed", () => botCommandsStore.invalidate()],
      ["text_typing", (m) => textChatStore.onTyping(m.data as TextTypingEvent)],
      ["text_mention", (m) => textNotifyStore.onMention(m.data as TextMentionEvent)],
      [
        "text_notify_settings",
        (m) => textNotifyStore.onSettings(m.data as TextNotifySettingsEvent),
      ],
    ]
    for (const [type, handler] of textHandlers) {
      wsService.onGlobal(type, handler)
      onCleanup(() => wsService.offGlobal(type, handler))
    }

    const onGlobalConnected: ConnectionCallback = () => {
      debugLog("Global WebSocket connected")
      startGlobalPing()
      void usersStore.fetchAllUsers()
      void syncRoomsData()
      void resyncTextChat()
    }
    wsService.onGlobalConnection(onGlobalConnected)
    onCleanup(() => wsService.removeGlobalConnectionCallback(onGlobalConnected))

    const onGlobalDisconnected: DisconnectionCallback = (event) => {
      debugLog("Global WebSocket disconnected:", event)
      stopGlobalPing()
      textChatStore.onConnectionLost()
    }
    wsService.onGlobalDisconnection(onGlobalDisconnected)
    onCleanup(() => wsService.removeGlobalDisconnectionCallback(onGlobalDisconnected))

    const onPong: MessageCallback = (message) => {
      clearPongTimer()
      const data = message.data as { timestamp: number }
      const latency = Date.now() - data.timestamp
      if (latency > 1000) {
        debugLog(`Global WebSocket latency: ${latency}ms`)
      }
    }
    wsService.onGlobal("pong", onPong)
    onCleanup(() => wsService.offGlobal("pong", onPong))

    const onUserOnline: MessageCallback = (message) => {
      const data = message.data as {
        id: string
        nickname: string
        avatar_url?: string
        role: string
        is_online: boolean
        custom_status?: string
        custom_status_emoji?: string
        typing_phrases?: string[]
        created_at?: string
        is_bot?: boolean
        is_official_bot?: boolean
      }
      debugLog(
        "[WebSocket] User came online:",
        data.id,
        data.nickname,
        "Current users count:",
        usersStore.allUsers.length,
      )

      const existingUser = usersStore.allUsers.find((u) => u.id === data.id)
      if (existingUser) {
        usersStore.updateOnlineStatus(data.id, true)
        // A sign-in can bring a new provider picture.
        if ((existingUser.avatar_url || "") !== (data.avatar_url || "")) {
          usersStore.updateUserAvatar(data.id, data.avatar_url || "")
        }
      } else {
        usersStore.addUser({
          id: data.id,
          nickname: data.nickname,
          avatar_url: data.avatar_url || "",
          role: data.role as PublicUser["role"],
          is_online: true,
          custom_status: data.custom_status,
          custom_status_emoji: data.custom_status_emoji,
          typing_phrases: data.typing_phrases,
          created_at: data.created_at,
          is_bot: data.is_bot,
          is_official_bot: data.is_official_bot,
        })
      }
    }
    wsService.onGlobal("user_online", onUserOnline)
    onCleanup(() => wsService.offGlobal("user_online", onUserOnline))

    const onUserOffline: MessageCallback = (message) => {
      const data = message.data as { id: string }
      usersStore.updateOnlineStatus(data.id, false)
    }
    wsService.onGlobal("user_offline", onUserOffline)
    onCleanup(() => wsService.offGlobal("user_offline", onUserOffline))

    // A profile changed while its owner may be offline (a bot renamed or
    // given an avatar by its owner, or listed once approved): the full public
    // user, merged in place. Presence keeps coming from user_online/offline.
    const onUserUpdated: MessageCallback = (message) => {
      const data = message.data as PublicUser
      if (!data?.id) return
      const current = usersStore.allUsers.find((u) => u.id === data.id)
      usersStore.updateUser({
        ...current,
        ...data,
        is_online: current?.is_online ?? data.is_online,
        // data is the full public user, and the backend omits false: an
        // official mark taken away arrives as a missing field.
        is_official_bot: !!data.is_official_bot,
      })
    }
    wsService.onGlobal("user_updated", onUserUpdated)
    onCleanup(() => wsService.offGlobal("user_updated", onUserUpdated))

    // Developer portal: a bot of yours was reviewed,
    // deleted or transferred, or someone offered you one.
    const onBotEvent: MessageCallback = () => developerStore.onServerEvent()
    for (const type of [
      "bot_updated",
      "bot_removed",
      "bot_transfer_offered",
      "bot_transfer_withdrawn",
    ]) {
      wsService.onGlobal(type, onBotEvent)
      onCleanup(() => wsService.offGlobal(type, onBotEvent))
    }

    const onOnlineUsers: MessageCallback = (message) => {
      const data = message.data as {
        users: Array<{
          id: string
          nickname: string
          avatar_url?: string
          role: string
          is_online: boolean
          custom_status?: string
          custom_status_emoji?: string
          typing_phrases?: string[]
          created_at?: string
          status?: "away"
          mobile?: boolean
          is_bot?: boolean
          is_official_bot?: boolean
        }>
      }

      data.users.forEach((user) => {
        usersStore.updateUser({
          id: user.id,
          nickname: user.nickname,
          avatar_url: user.avatar_url,
          role: user.role as PublicUser["role"],
          is_online: user.is_online,
          custom_status: user.custom_status,
          custom_status_emoji: user.custom_status_emoji,
          // updateUser replaces the whole entry: every public field must be
          // copied here, or a presence update wipes it until a reload.
          typing_phrases: user.typing_phrases,
          created_at: user.created_at,
          status: user.status,
          mobile: user.mobile,
          is_bot: user.is_bot,
          is_official_bot: user.is_official_bot,
        })
      })

      const onlineUserIds = new Set(data.users.map((u) => u.id))
      usersStore.allUsers.forEach((user) => {
        if (user.is_online && !onlineUserIds.has(user.id)) {
          usersStore.updateOnlineStatus(user.id, false)
        }
      })
    }
    wsService.onGlobal("online_users", onOnlineUsers)
    onCleanup(() => wsService.offGlobal("online_users", onOnlineUsers))

    // Away (no session in use) and mobile (only the mobile app is connected);
    // backend websocket/presence.go.
    const onUserStatus: MessageCallback = (message) => {
      const data = message.data as {
        user_id: string
        status: "online" | "away"
        mobile?: boolean
      }
      usersStore.setUserPresence(data.user_id, {
        away: data.status === "away",
        mobile: data.mobile === true,
      })
    }
    wsService.onGlobal("user_status", onUserStatus)
    onCleanup(() => wsService.offGlobal("user_status", onUserStatus))

    // Backend room members are the single source of truth for the sidebar's
    // mute/deafen/screen share/camera icons.
    const applyMediaState = (state: UserMediaState) => {
      roomStore.updateUserStatus(
        state.user_id,
        {
          is_muted: state.is_muted,
          is_deafened: state.is_deafened,
          is_screen_sharing: state.is_screen_sharing,
          is_camera_enabled: state.is_camera_enabled,
        },
        state.room_id,
      )
    }

    const onMediaStates: MessageCallback = (message) => {
      const data = message.data as MediaStatesMessage
      debugLog("[WebSocket] Received media_states:", data.states?.length ?? 0, "users")
      data.states?.forEach(applyMediaState)
    }
    wsService.onGlobal("media_states", onMediaStates)
    onCleanup(() => wsService.offGlobal("media_states", onMediaStates))

    const onUserMediaState: MessageCallback = (message) => {
      const data = message.data as UserMediaState
      debugLog("[WebSocket] User media state changed:", data)
      applyMediaState(data)
    }
    wsService.onGlobal("user_media_state", onUserMediaState)
    onCleanup(() => wsService.offGlobal("user_media_state", onUserMediaState))

    const onSoundPackChange: MessageCallback = (message) => {
      const data = message.data as {
        user_id: string
        sound_pack: string
      }
      debugLog("[WebSocket] User sound pack changed:", data.user_id, "sound_pack:", data.sound_pack)
      roomStore.updateUserSoundPack(data.user_id, data.sound_pack)
      soundPackStore.setUserPack(data.user_id, data.sound_pack)
    }
    wsService.onGlobal("sound_pack_change", onSoundPackChange)
    onCleanup(() => wsService.offGlobal("sound_pack_change", onSoundPackChange))

    const onCustomStatusChange: MessageCallback = (message) => {
      const data = message.data as {
        user_id: string
        custom_status: string
        custom_status_emoji?: string
      }
      usersStore.updateUserCustomStatus(
        data.user_id,
        data.custom_status,
        data.custom_status_emoji ?? "",
      )
    }
    wsService.onGlobal("custom_status_change", onCustomStatusChange)
    onCleanup(() => wsService.offGlobal("custom_status_change", onCustomStatusChange))

    const onAvatarChange: MessageCallback = (message) => {
      const data = message.data as { user_id: string; avatar_url?: string }
      usersStore.updateUserAvatar(data.user_id, data.avatar_url ?? "")
      // Our own upload on another device.
      if (data.user_id === userStore.userId) {
        userStore.applyAvatarUrl(data.avatar_url ?? "")
      }
    }
    wsService.onGlobal("avatar_change", onAvatarChange)
    onCleanup(() => wsService.offGlobal("avatar_change", onAvatarChange))

    const onTypingPhrases: MessageCallback = (message) => {
      const data = message.data as { user_id: string; typing_phrases?: string[] | null }
      usersStore.updateUserTypingPhrases(data.user_id, data.typing_phrases ?? [])
    }
    wsService.onGlobal("user_typing_phrases", onTypingPhrases)
    onCleanup(() => wsService.offGlobal("user_typing_phrases", onTypingPhrases))

    // A private name changed on another of this user's devices (sent only
    // to the owner's sockets; an empty name means it was removed).
    const onUserAlias: MessageCallback = (message) => {
      const data = message.data as { user_id: string; name?: string }
      usersStore.applyAlias(data.user_id, data.name ?? "")
    }
    wsService.onGlobal("user_alias", onUserAlias)
    onCleanup(() => wsService.offGlobal("user_alias", onUserAlias))

    // An account was deleted (backend websocket/accounts.go).
    const onUserDeleted: MessageCallback = (message) => {
      const data = message.data as { user_id: string }
      usersStore.forgetUser(data.user_id)
    }
    wsService.onGlobal("user_deleted", onUserDeleted)
    onCleanup(() => wsService.offGlobal("user_deleted", onUserDeleted))
  }

  const connectGlobalWebSocket = async () => {
    try {
      await wsService.connectGlobal()
    } catch (error) {
      console.error("Failed to connect global WebSocket:", error)
    }
  }

  // After a reconnect: the config may never have loaded (app started offline),
  // then catch up on text channels and send what was queued offline.
  const resyncTextChat = async () => {
    if (!configStore.isLoaded) await configStore.loadConfig()
    if (!configStore.textChannelsEnabled) return
    await textChatStore.resync()
    textChatStore.flushOutbox()
  }

  const syncRoomsData = async () => {
    try {
      const rooms = await apiService.getRooms(true)
      roomStore.setRooms(rooms)
      debugLog("[WebSocket] Synced room data after global reconnect")
    } catch (error) {
      console.error("Failed to sync rooms data:", error)
    }
  }

  // Watch for token changes to reconnect WebSocket with new auth
  watch(
    () => userStore.token,
    async (newToken, oldToken) => {
      // Only reconnect if:
      // 1. We have a new token
      // 2. We had an old token (not initial load)
      // 3. The tokens are actually different
      // This prevents reconnection when the same tab loads the token from localStorage
      if (newToken && oldToken && newToken !== oldToken) {
        debugLog("Auth token changed, reconnecting global WebSocket")
        // Wait for disconnect to complete before reconnecting to avoid race conditions
        await wsService.disconnectGlobal()
        await connectGlobalWebSocket()
      }
    },
  )

  // Global ping interval (20 seconds - must be less than backend timeout of 30s)
  const GLOBAL_PING_INTERVAL = 20000
  let globalPingInterval: ReturnType<typeof setInterval> | null = null

  // A mobile link can die without the socket noticing (no FIN ever arrives).
  // A ping left unanswered this long drops the socket so it reconnects.
  const PONG_TIMEOUT = 10000
  let pongTimer: ReturnType<typeof setTimeout> | null = null

  const clearPongTimer = () => {
    if (pongTimer) {
      clearTimeout(pongTimer)
      pongTimer = null
    }
  }

  const sendGlobalPing = () => {
    if (wsService.isGlobalConnected()) {
      wsService.sendGlobalMessage("ping", {
        user_id: userStore.userId,
        timestamp: Date.now(),
      })
      if (!pongTimer) {
        pongTimer = setTimeout(() => {
          pongTimer = null
          debugLog("Global WebSocket ping unanswered, reconnecting")
          wsService.dropGlobal()
        }, PONG_TIMEOUT)
      }
    }
  }

  const startGlobalPing = () => {
    if (globalPingInterval) {
      clearInterval(globalPingInterval)
    }
    globalPingInterval = setInterval(sendGlobalPing, GLOBAL_PING_INTERVAL)
    // Send initial ping immediately
    sendGlobalPing()
  }

  const stopGlobalPing = () => {
    clearPongTimer()
    if (globalPingInterval) {
      clearInterval(globalPingInterval)
      globalPingInterval = null
    }
  }

  // Connect to WebSocket only after auth is complete
  const connectIfAuthenticated = () => {
    connectionStore.setSocketExpected(userStore.hasCompletedAuth)
    if (userStore.hasCompletedAuth && !hasConnected.value) {
      hasConnected.value = true
      void connectGlobalWebSocket()
    }
  }

  // Auto-initialize on mount
  onMounted(() => {
    setupWebSocketListeners()
    setupGlobalWebSocketListeners()

    // Only connect if already authenticated
    connectIfAuthenticated()

    // If global WS is already connected (e.g. re-mount after admin panel),
    // manually trigger the connection handler to start ping and sync data
    if (wsService.isGlobalConnected()) {
      startGlobalPing()
      void usersStore.fetchAllUsers()
      void syncRoomsData()
    }
  })

  // Watch auth state: connect when the user signs in, and tear the socket down
  // when the session is lost (expiry/logout) so a later sign-in reconnects.
  watch(
    () => userStore.hasCompletedAuth,
    (hasCompleted) => {
      if (hasCompleted) {
        connectIfAuthenticated()
      } else {
        connectionStore.setSocketExpected(false)
        stopGlobalPing()
        wsService.disconnectGlobal()
        hasConnected.value = false
      }
    },
  )

  onUnmounted(() => {
    stopGlobalPing()
    wsService.disconnect()
    hasConnected.value = false
    for (const cleanup of cleanupFns) {
      cleanup()
    }
    cleanupFns.length = 0
  })

  return {
    setupWebSocketListeners,
    setupGlobalWebSocketListeners,
    connectGlobalWebSocket,
  }
}
