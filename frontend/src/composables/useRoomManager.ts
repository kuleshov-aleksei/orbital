import {
  useRoomStore,
  useAppStore,
  useCallStore,
  usePermissionsStore,
  useTextChatStore,
  useDirectMessagesStore,
} from "@/stores"
import { Permission } from "@/types/permissions"
import { apiService, isNetworkError, type ApiError } from "@/services/api"
import {
  JoinAbandonedError,
  joinCall,
  JoinTimeoutError,
  leaveCall,
  onLeftByServer,
} from "@/services/callMembership"
import type { CreateRoomData, UpdateRoomData, RoomType } from "@/types"
import { loadWorld } from "@/world/WorldData"

export function useRoomManager() {
  const roomStore = useRoomStore()
  const appStore = useAppStore()
  const callStore = useCallStore()
  const permissionsStore = usePermissionsStore()
  const textChatStore = useTextChatStore()
  const dmStore = useDirectMessagesStore()

  const NO_JOIN_PERMISSION = "You don't have permission to join this room."

  const loadRooms = async () => {
    // With a cached room list on screen, refresh quietly: an unreachable
    // server shows the connection pill, not a blocking overlay.
    const hasCached = roomStore.rooms.length > 0
    try {
      if (!hasCached) appStore.setLoading(true)
      appStore.clearError()
      const rooms = await apiService.getRooms(true)
      roomStore.setRooms(rooms, true)
    } catch (error) {
      console.error("Failed to load rooms:", error)
      if (!(hasCached && isNetworkError(error))) {
        appStore.setError("Failed to load rooms. Please refresh the page.")
      }
    } finally {
      appStore.setLoading(false)
    }
  }

  /** Returns whether the room was joined (or already active). */
  const handleRoomSelected = async (roomId: string): Promise<boolean> => {
    // Text channels open next to the call: no join, no leaving voice.
    const selected = roomStore.rooms.find((r) => r.id === roomId)
    if (selected?.type === "text" || dmStore.isDM(roomId)) {
      void textChatStore.openChannel(roomId)
      return true
    }
    // Picking a voice room closes the text channel view.
    textChatStore.closeChannel()

    if (roomStore.activeRoomId === roomId) {
      // Clicking the room again while voice is down retries the connection.
      if (callStore.voiceConnectionFailed) callStore.requestVoiceRetry()
      return true
    }

    // Eagerly start world data fetch for spatial_audio rooms
    const pendingRoom = roomStore.rooms.find((r) => r.id === roomId)
    if (pendingRoom?.type === "spatial_audio" && pendingRoom.world) {
      loadWorld(pendingRoom.world).catch(() => {})
    }

    // Check before leaving the current room, so a locked room doesn't kick you
    // out of the one you're in. The backend re-checks on join.
    if (permissionsStore.loaded && !permissionsStore.can(Permission.Connect, { roomId })) {
      appStore.setError(NO_JOIN_PERMISSION)
      return false
    }

    try {
      appStore.setLoading(true)
      appStore.clearError()
      await joinCall(roomId)
      return true
    } catch (error) {
      // Replaced by something newer, which reports for itself.
      if (error instanceof JoinAbandonedError) return false
      console.error("Failed to switch room:", error)
      const status = (error as ApiError).status
      appStore.setError(
        status === 403
          ? NO_JOIN_PERMISSION
          : status === 404
            ? "This room is no longer available."
            : isNetworkError(error) || error instanceof JoinTimeoutError
              ? "Can't reach the server. Check your connection and try again."
              : "Failed to switch room. Please try again.",
      )
      return false
    } finally {
      appStore.setLoading(false)
    }
  }

  const handleRoomSelectedMobile = async (roomId: string) => {
    if (await handleRoomSelected(roomId)) {
      appStore.showRoomView()
    }
  }

  const createRoom = async (
    roomName: string,
    category: string,
    maxUsers: number,
    roomType: string,
    world?: string,
  ) => {
    try {
      appStore.setLoading(true)
      appStore.clearError()

      const roomData: CreateRoomData = {
        name: roomName,
        category,
        max_users: maxUsers,
        type: roomType as RoomType,
        world: roomType === "spatial_audio" ? world : undefined,
      }

      await apiService.createRoom(roomData)
    } catch (error) {
      console.error("Failed to create room:", error)
      appStore.setError("Failed to create room. Please try again.")
      throw error
    } finally {
      appStore.setLoading(false)
    }
  }

  const updateRoom = async (roomId: string, name: string, maxUsers: number, world?: string) => {
    try {
      appStore.setLoading(true)
      appStore.clearError()

      const updates: UpdateRoomData = { name, max_users: maxUsers, world }
      await apiService.updateRoom(roomId, updates)
    } catch (error) {
      console.error("Failed to update room:", error)
      appStore.setError("Failed to update room. Please try again.")
      throw error
    } finally {
      appStore.setLoading(false)
    }
  }

  const moveRoomToCategory = async (roomId: string, targetCategoryId: string) => {
    try {
      appStore.setLoading(true)
      appStore.clearError()

      await apiService.updateRoom(roomId, { category: targetCategoryId })
    } catch (error) {
      console.error("Failed to move room:", error)
      appStore.setError("Failed to move room. Please try again.")
      throw error
    } finally {
      appStore.setLoading(false)
    }
  }

  const deleteRoom = async (roomId: string) => {
    try {
      appStore.setLoading(true)
      appStore.clearError()

      await apiService.deleteRoom(roomId)
      roomStore.removeRoom(roomId)

      onLeftByServer(roomId, "room_deleted")
    } catch (error) {
      console.error("Failed to delete room:", error)
      appStore.setError("Failed to delete room. Please try again.")
      throw error
    } finally {
      appStore.setLoading(false)
    }
  }

  return {
    loadRooms,
    handleRoomSelected,
    handleLeaveRoom: leaveCall,
    handleRoomSelectedMobile,
    createRoom,
    updateRoom,
    moveRoomToCategory,
    deleteRoom,
  }
}
