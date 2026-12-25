import { defineStore } from "pinia"
import { ref, watch } from "vue"

// Local storage keys
const MUTE_STORAGE_KEY = "orbital_mic_muted"
const DEAFEN_STORAGE_KEY = "orbital_deafened"
const MUTED_BEFORE_DEAFEN_STORAGE_KEY = "orbital_muted_before_deafen"

// Helper functions for localStorage
const saveToStorage = (key: string, value: boolean) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    console.warn("Failed to save preference to localStorage:", e)
  }
}

const loadFromStorage = (key: string, defaultValue: boolean): boolean => {
  try {
    const stored = localStorage.getItem(key)
    return stored !== null ? (JSON.parse(stored) as boolean) : defaultValue
  } catch (e) {
    console.warn("Failed to load preference from localStorage:", e)
    return defaultValue
  }
}

export const useCallStore = defineStore("call", () => {
  // Mute and deafen are the user's choice for the whole app, not for one call:
  // saved on this device, and kept when a call ends.
  const isMuted = ref(loadFromStorage(MUTE_STORAGE_KEY, false))
  const isDeafened = ref(loadFromStorage(DEAFEN_STORAGE_KEY, false))
  const isScreenSharing = ref(false)
  const isCameraEnabled = ref(false)
  // Transient connection state, mirrors the LiveKit room reconnect cycle.
  // Not persisted - always starts false.
  const isReconnecting = ref(false)
  // Voice (LiveKit) is not connected for the active room: the join failed or
  // reconnection gave up. Clicking the room again retries (retryRequest).
  const voiceConnectionFailed = ref(false)
  const retryRequest = ref(0)
  // Our own leave (Leave button / room switch) is in flight. The backend's
  // POST /leave removes us from LiveKit (PARTICIPANT_REMOVED) and broadcasts
  // room_user_left before the call view tears down, so both look like a kick
  // unless we know we asked for it. Cleared when the next join starts.
  const isLeavingRoom = ref(false)
  const wasMutedBeforeDeafen = ref(loadFromStorage(MUTED_BEFORE_DEAFEN_STORAGE_KEY, false))
  // Muted because the room doesn't let this user speak. Not their choice, so it
  // isn't saved and ends with the call.
  const isMutedByRoom = ref(false)
  const watchingUserIds = ref<Set<string>>(new Set())

  let unsubscribeFnRef: ((userId: string) => Promise<void>) | null = null

  function setUnsubscribeFn(fn: (userId: string) => Promise<void>) {
    unsubscribeFnRef = fn
  }

  function registerStopWatchingHandler() {
    return () => {
      if (unsubscribeFnRef) {
        const ids = Array.from(watchingUserIds.value)
        for (const id of ids) {
          unsubscribeFnRef(id)
        }
      }
    }
  }

  // Watch for changes and persist to localStorage
  watch(
    () => isMuted.value && !isMutedByRoom.value,
    (newValue) => {
      saveToStorage(MUTE_STORAGE_KEY, newValue)
    },
  )

  watch(wasMutedBeforeDeafen, (newValue) => {
    saveToStorage(MUTED_BEFORE_DEAFEN_STORAGE_KEY, newValue)
  })

  watch(isDeafened, (newValue) => {
    saveToStorage(DEAFEN_STORAGE_KEY, newValue)
  })

  // Actions
  function setMuted(muted: boolean) {
    isMuted.value = muted
    isMutedByRoom.value = false
    // Unmuting while deafened auto-undeafens so the user can hear others again
    if (!muted && isDeafened.value) {
      isDeafened.value = false
    }
  }

  /** The active room doesn't let this user speak: mute them while they are in it. */
  function muteForRoom() {
    if (isMuted.value) return
    isMuted.value = true
    isMutedByRoom.value = true
  }

  function setDeafened(deafened: boolean) {
    if (deafened) {
      wasMutedBeforeDeafen.value = isMuted.value && !isMutedByRoom.value
      isMutedByRoom.value = false
      if (!isMuted.value) {
        isMuted.value = true
      }
    } else {
      if (!wasMutedBeforeDeafen.value) {
        isMuted.value = false
      }
    }
    isDeafened.value = deafened
  }

  function setScreenSharing(sharing: boolean) {
    isScreenSharing.value = sharing
  }

  function setCameraEnabled(enabled: boolean) {
    isCameraEnabled.value = enabled
  }

  function toggleMute() {
    isMuted.value = !isMuted.value
  }

  function toggleDeafen() {
    isDeafened.value = !isDeafened.value
  }

  function toggleScreenShare() {
    isScreenSharing.value = !isScreenSharing.value
  }

  function toggleCamera() {
    isCameraEnabled.value = !isCameraEnabled.value
  }

  function setWatchingUsers(userIds: Set<string>) {
    watchingUserIds.value = userIds
  }

  async function stopWatchingAll(unsubscribeFn: (userId: string) => Promise<void>) {
    const ids = Array.from(watchingUserIds.value)
    for (const id of ids) {
      await unsubscribeFn(id)
    }
  }

  async function triggerStopWatching() {
    if (unsubscribeFnRef) {
      const ids = Array.from(watchingUserIds.value)
      for (const id of ids) {
        await unsubscribeFnRef(id)
      }
    }
  }

  /** The call is over. Mute and deafen stay as the user left them. */
  function resetCallState() {
    if (isMutedByRoom.value) {
      isMutedByRoom.value = false
      isMuted.value = false
    }
    isScreenSharing.value = false
    isCameraEnabled.value = false
    isReconnecting.value = false
    voiceConnectionFailed.value = false
    watchingUserIds.value = new Set()
  }

  function setVoiceConnectionFailed(failed: boolean) {
    voiceConnectionFailed.value = failed
  }

  /** Asks the mounted call view to rejoin LiveKit. */
  function requestVoiceRetry() {
    retryRequest.value++
  }

  function setReconnecting(reconnecting: boolean) {
    isReconnecting.value = reconnecting
  }

  function setLeavingRoom(leaving: boolean) {
    isLeavingRoom.value = leaving
  }

  return {
    isMuted,
    isDeafened,
    isScreenSharing,
    isCameraEnabled,
    isReconnecting,
    voiceConnectionFailed,
    retryRequest,
    isLeavingRoom,
    setLeavingRoom,
    setVoiceConnectionFailed,
    requestVoiceRetry,
    watchingUserIds,
    setMuted,
    muteForRoom,
    setDeafened,
    setScreenSharing,
    setCameraEnabled,
    setReconnecting,
    setWatchingUsers,
    setUnsubscribeFn,
    registerStopWatchingHandler,
    triggerStopWatching,
    stopWatchingAll,
    toggleMute,
    toggleDeafen,
    toggleScreenShare,
    toggleCamera,
    resetCallState,
  }
})
