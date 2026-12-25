/**
 * The local user's place in a call: joining, leaving and being taken out of it.
 * The client half of the server's Hub.LeaveCall. Everything that starts or ends
 * a call goes through here, so no way out can skip a step.
 *
 * It owns the room socket's lifetime and its keepalive. Audio follows by itself:
 * the call view is mounted while a room is active and disconnects LiveKit when
 * it unmounts, so the active room is cleared only when the call is really over.
 */
import { apiService, generateNickname } from "@/services/api"
import { collectSystemInfo } from "@/services/systemInfo"
import { wsService } from "@/services/websocket"
import { useAppStore } from "@/stores/app"
import { useCallStore } from "@/stores/call"
import { useRoomStore } from "@/stores/room"
import { useUserStore } from "@/stores/user"
import { debugLog } from "@/utils/debug"

// Must stay below the backend's ping timeout (30 s).
const PING_INTERVAL_MS = 20_000
// Joining gives up after this long, so the "Preparing your experience" overlay
// can't block the app on a dead network.
const JOIN_DEADLINE_MS = 20_000
// Lets the old call view disconnect from LiveKit before the next one connects.
const SWITCH_PAUSE_MS = 200
const REMOVAL_NOTICE_MS = 8_000

/** Why the server says a member left (LeaveReason, backend callmembership.go). */
const REMOVAL_NOTICES: Record<string, string> = {
  kicked: "You were removed from the call.",
  permission_revoked: "You no longer have access to this room.",
  room_deleted: "This room was deleted.",
}

/** The join didn't finish in time. */
export class JoinTimeoutError extends Error {}
/** Something newer replaced this join: another join, a removal, a sign-out. */
export class JoinAbandonedError extends Error {}

let pingTimer: ReturnType<typeof setInterval> | null = null
// Bumped by everything that makes a join in flight obsolete.
let joinId = 0
let joiningRoomId: string | null = null
let rejoining = false

/** Joins a voice room, leaving the current one first. */
export async function joinCall(roomId: string): Promise<void> {
  const id = ++joinId
  const abandonIfStale = () => {
    if (id !== joinId) throw new JoinAbandonedError("Join abandoned")
  }

  if (useRoomStore().activeRoomId) {
    await requestLeave()
    endCall()
    await new Promise((resolve) => setTimeout(resolve, SWITCH_PAUSE_MS))
    abandonIfStale()
  }

  joiningRoomId = roomId
  let deadline: ReturnType<typeof setTimeout> | undefined
  const connecting = connect(roomId, abandonIfStale)
  connecting.catch(() => {}) // may settle after the deadline
  try {
    await Promise.race([
      connecting,
      new Promise<never>((_, reject) => {
        deadline = setTimeout(
          () => reject(new JoinTimeoutError("Join timed out")),
          JOIN_DEADLINE_MS,
        )
      }),
    ])
  } catch (error) {
    abandonIfStale() // whoever replaced this join owns the socket now
    joinId++
    joiningRoomId = null
    // Must not keep retrying join_room behind the user's back.
    wsService.disconnect()
    throw error
  } finally {
    clearTimeout(deadline)
  }
}

async function connect(roomId: string, abandonIfStale: () => void): Promise<void> {
  const userStore = useUserStore()
  const userId = userStore.userId
  if (!userId) throw new Error("Cannot join a call without a user")

  wsService.disconnect()
  // A new join: removals from here on are not our own leave.
  useCallStore().setLeavingRoom(false)

  await apiService.joinRoom(roomId, {
    user_id: userId,
    nickname: userStore.nickname || generateNickname(userId),
  })

  // For call analytics; joining works without it.
  let deviceInfo: string | undefined
  try {
    deviceInfo = JSON.stringify(await collectSystemInfo())
  } catch (error) {
    console.error("Failed to collect system info:", error)
  }
  abandonIfStale()

  await wsService.connect(roomId, userId, deviceInfo)
  abandonIfStale()
  joiningRoomId = null
  useRoomStore().setActiveRoom(roomId)
  startPing()
}

/** Leaves the call. Always ends it here, even if the server can't be told. */
export async function leaveCall(): Promise<void> {
  joinId++
  await requestLeave()
  endCall()
}

async function requestLeave(): Promise<void> {
  const roomId = useRoomStore().activeRoomId
  const userId = useUserStore().userId
  if (!roomId || !userId) return

  debugLog(`[Call] Leaving room ${roomId}`)
  // Before the request: the server removes us from LiveKit and broadcasts
  // room_user_left while it is still in flight.
  useCallStore().setLeavingRoom(true)
  stopPing()
  try {
    await apiService.leaveRoom(roomId, userId)
  } catch (error) {
    // The server drops the member at the ping timeout.
    console.warn("Leave request failed, leaving locally:", error)
  }
  wsService.sendMessage("leave_room", { user_id: userId })
}

/**
 * The server says the local user is no longer in a call. Safe to call for any
 * room and more than once: both sockets deliver the event.
 */
export function onLeftByServer(roomId: string, reason?: string): void {
  const isActive = useRoomStore().activeRoomId === roomId
  const isJoining = joiningRoomId === roomId
  if (!isActive && !isJoining) return
  // The echo of our own leave: leaveCall finishes the cleanup.
  if (useCallStore().isLeavingRoom) return
  // Still joining: these are about an earlier membership.
  if (isJoining && (!reason || reason === "left" || reason === "timeout")) return

  if (reason === "timeout") {
    // Only the room socket went silent. The server kept our audio, so that
    // reconnecting puts us back.
    debugLog(`[Call] Dropped from room ${roomId}, rejoining`)
    rejoin()
    return
  }

  debugLog(`[Call] Removed from room ${roomId} (reason: ${reason || "none"})`)
  endCallLocally()
  const notice = reason && REMOVAL_NOTICES[reason]
  if (notice) showNotice(notice)
}

/** Ends the call without telling the server, which already knows or can't be asked. */
export function endCallLocally(): void {
  joinId++
  endCall()
}

/** The one end state of every way out. */
function endCall(): void {
  const roomStore = useRoomStore()
  const appStore = useAppStore()
  const wasInCall = !!roomStore.activeRoomId

  joiningRoomId = null
  stopPing()
  wsService.disconnect()
  roomStore.setActiveRoom(null)
  useCallStore().resetCallState()
  if (wasInCall && appStore.isMobile) appStore.showRoomsView()
}

function rejoin(): void {
  const roomId = useRoomStore().activeRoomId
  const userId = useUserStore().userId
  if (!roomId || !userId || rejoining) return
  rejoining = true
  startPing()
  wsService
    .reopenRoom(roomId, userId)
    // The socket keeps retrying by itself.
    .catch((error) => console.warn("Rejoining the call failed:", error))
    .finally(() => {
      rejoining = false
    })
}

function sendPing(): void {
  if (!wsService.isConnected()) return
  wsService.sendMessage("ping", { user_id: useUserStore().userId, timestamp: Date.now() })
}

function startPing(): void {
  stopPing()
  pingTimer = setInterval(sendPing, PING_INTERVAL_MS)
  sendPing()
}

function stopPing(): void {
  if (pingTimer) clearInterval(pingTimer)
  pingTimer = null
}

function showNotice(message: string): void {
  const appStore = useAppStore()
  appStore.setError(message)
  setTimeout(() => {
    if (appStore.errorMessage === message) appStore.clearError()
  }, REMOVAL_NOTICE_MS)
}
