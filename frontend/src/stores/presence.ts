import { defineStore } from "pinia"
import { ref, shallowRef, computed, watch } from "vue"
import {
  Room,
  RoomEvent,
  Track,
  type Participant,
  type RemoteParticipant,
  type LocalParticipant,
} from "livekit-client"
import { useRoomStore } from "./room"
import { useCallStore } from "./call"
import { useUserStore } from "./user"
import { useSoundPackStore } from "./soundPack"
import {
  playRemoteMute,
  playRemoteUnmute,
  playRemoteDeafen,
  playRemoteUndeafen,
  playRemoteJoinRoom,
  playRemoteLeaveRoom,
  playRemoteCameraStart,
  playRemoteCameraStop,
  playRemoteScreenShareStart,
  playRemoteScreenShareStop,
  playRemoteViewerJoined,
  playRemoteViewerLeft,
} from "@/services/sounds"
import {
  SCREEN_VIEWER_EVENT_TYPE,
  type ScreenViewerEvent,
} from "@/composables/useLiveKitScreenShare"
import { debugLog } from "@/utils/debug"

// Debounce helper for batching updates
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function debounce<T extends (...args: any[]) => void>(
  fn: T,
  delay: number,
  { leading = false, trailing = true }: { leading?: boolean; trailing?: boolean } = {},
): (...args: Parameters<T>) => void {
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  let lastArgs: Parameters<T> | null = null

  return (...args: Parameters<T>) => {
    lastArgs = args

    const shouldCallNow = leading && !timeoutId

    if (timeoutId) {
      clearTimeout(timeoutId)
    }

    timeoutId = setTimeout(() => {
      if (trailing && lastArgs) {
        fn(...lastArgs)
      }
      timeoutId = null
      lastArgs = null
    }, delay)

    if (shouldCallNow) {
      fn(...args)
    }
  }
}

// Participant metadata stored in LiveKit attributes
interface ParticipantMetadata {
  user_id: string
  nickname: string
  avatar_url?: string
  is_muted: boolean
  is_deafened: boolean
}

// Presence state for a participant
interface PresenceState {
  userId: string
  nickname: string
  avatarUrl?: string
  isSpeaking: boolean
  isMuted: boolean
  isDeafened: boolean
  isScreenSharing: boolean
  isCameraEnabled: boolean
  audioLevel: number
}

// Tracks whether a "start" sound was played for a remote participant's track,
// used to avoid duplicate sounds and to only play "stop" sounds after "start"
interface TrackSoundState {
  camera: boolean
  screenShare: boolean
}

export const usePresenceStore = defineStore("presence", () => {
  // State
  const room = ref<Room | null>(null)
  const participants = ref<Map<string, PresenceState>>(new Map())
  const localParticipant = shallowRef<LocalParticipant | null>(null)
  const isConnected = ref(false)

  const trackSoundStates = new Map<string, TrackSoundState>()

  const getTrackSoundState = (userId: string): TrackSoundState => {
    let state = trackSoundStates.get(userId)
    if (!state) {
      state = { camera: false, screenShare: false }
      trackSoundStates.set(userId, state)
    }
    return state
  }

  let dataReceivedHandler: ((payload: Uint8Array, participant?: Participant) => void) | null = null

  // Getters
  const participantList = computed(() => Array.from(participants.value.values()))

  const speakingParticipants = computed(() =>
    participantList.value.filter((p) => p.isSpeaking && !p.isMuted),
  )

  const getParticipant = computed(() => (userId: string) => participants.value.get(userId))

  // Speaking state for the call we are connected to. Only call participants
  // have this data (it comes from our own LiveKit connection), and it is
  // cleared on disconnect. The local user uses the mic analyser level from
  // VoiceCallView; spatial rooms don't run it, so fall back to LiveKit's flag.
  const isUserSpeaking = computed(() => (userId: string) => {
    if (userId && userId === useUserStore().userId) {
      if (useRoomStore().localAudioLevel > 0.01) return true
    }
    return participants.value.get(userId)?.isSpeaking ?? false
  })

  // Helper to extract metadata from LiveKit participant attributes
  const extractMetadata = (participant: Participant): ParticipantMetadata => {
    const attributes = participant.attributes || {}
    return {
      user_id: attributes.user_id || participant.identity,
      nickname: attributes.nickname || participant.name || participant.identity,
      avatar_url: attributes.avatar_url,
      is_muted: attributes.is_muted === "true",
      is_deafened: attributes.is_deafened === "true",
    }
  }

  // Update participant state from LiveKit participant
  const updateParticipantFromLiveKit = (lkParticipant: Participant) => {
    const metadata = extractMetadata(lkParticipant)

    // Check if camera is enabled by looking for camera tracks
    const hasCameraTrack = Array.from(lkParticipant.trackPublications.values()).some(
      (pub) => pub.track && pub.source === "camera",
    )

    const presenceState: PresenceState = {
      userId: metadata.user_id,
      nickname: metadata.nickname,
      avatarUrl: metadata.avatar_url,
      isSpeaking: lkParticipant.isSpeaking || false,
      isMuted: metadata.is_muted,
      isDeafened: metadata.is_deafened,
      isScreenSharing: lkParticipant.isScreenShareEnabled || false,
      isCameraEnabled: hasCameraTrack,
      audioLevel: lkParticipant.audioLevel || 0,
    }

    participants.value.set(metadata.user_id, presenceState)

    // Only speaking state goes to the room store from LiveKit. Mute/deafen/
    // screen share/camera in the sidebar come solely from the backend
    // (user_media_state) so there is one writer and no flip-flopping.
    const roomStore = useRoomStore()
    roomStore.updateUserStatus(
      metadata.user_id,
      { is_speaking: presenceState.isSpeaking },
      roomStore.activeRoomId ?? undefined,
    )
  }

  // Initialize presence tracking with a LiveKit room
  const initializePresence = async (lkRoom: Room) => {
    room.value = lkRoom
    localParticipant.value = lkRoom.localParticipant
    isConnected.value = true

    // Set up local participant attributes
    const userStore = useUserStore()
    const callStore = useCallStore()

    // Initialize local attributes
    const currentUser = userStore.currentUser
    await updateLocalAttributes({
      user_id: userStore.userId,
      nickname: currentUser?.nickname ?? userStore.userId,
      avatar_url: currentUser?.avatarUrl,
      is_muted: callStore.isMuted,
      is_deafened: callStore.isDeafened,
    })

    // Subscribe to participant events
    const getEffectivePack = (participant: Participant): string => {
      const metadata = extractMetadata(participant)
      const soundPackStore = useSoundPackStore()
      return soundPackStore.getEffectivePack(metadata.user_id)
    }

    lkRoom.on(RoomEvent.ParticipantConnected, async (participant: RemoteParticipant) => {
      debugLog("[Presence] Participant connected:", participant.identity)
      updateParticipantFromLiveKit(participant)
      const metadata = extractMetadata(participant)
      const soundPackStore = useSoundPackStore()
      const effectivePack = soundPackStore.getEffectivePack(metadata.user_id)
      playRemoteJoinRoom(effectivePack)

      // Seed track sound state so subsequent mute/unpublish events trigger
      // "stop" sounds without playing sounds on join
      const trackState = getTrackSoundState(metadata.user_id)
      trackState.camera = Array.from(participant.trackPublications.values()).some(
        (pub) => pub.track && pub.source === "camera",
      )
      trackState.screenShare = participant.isScreenShareEnabled
    })

    lkRoom.on(RoomEvent.ParticipantDisconnected, async (participant: RemoteParticipant) => {
      debugLog("[Presence] Participant disconnected:", participant.identity)
      const metadata = extractMetadata(participant)
      participants.value.delete(metadata.user_id)
      trackSoundStates.delete(metadata.user_id)
      const soundPackStore = useSoundPackStore()
      const effectivePack = soundPackStore.getEffectivePack(metadata.user_id)
      playRemoteLeaveRoom(effectivePack)
    })

    lkRoom.on(RoomEvent.TrackPublished, (publication, participant: RemoteParticipant) => {
      debugLog("[Presence] Track published:", participant.identity, publication.source)
      const trackState = getTrackSoundState(extractMetadata(participant).user_id)

      if (publication.source === Track.Source.Camera && !trackState.camera) {
        trackState.camera = true
        playRemoteCameraStart(getEffectivePack(participant))
      } else if (publication.source === Track.Source.ScreenShare && !trackState.screenShare) {
        trackState.screenShare = true
        playRemoteScreenShareStart(getEffectivePack(participant))
      }

      updateParticipantFromLiveKit(participant)
    })

    lkRoom.on(RoomEvent.TrackUnpublished, (publication, participant: RemoteParticipant) => {
      debugLog("[Presence] Track unpublished:", participant.identity, publication.source)

      // Participant is disconnecting - only the leave_room sound should play
      if (!lkRoom.remoteParticipants.has(participant.identity)) {
        debugLog("[Presence] Participant disconnecting, skipping track sounds")
        return
      }

      const trackState = getTrackSoundState(extractMetadata(participant).user_id)

      if (publication.source === Track.Source.Camera && trackState.camera) {
        trackState.camera = false
        playRemoteCameraStop(getEffectivePack(participant))
      } else if (publication.source === Track.Source.ScreenShare && trackState.screenShare) {
        trackState.screenShare = false
        playRemoteScreenShareStop(getEffectivePack(participant))
      }

      updateParticipantFromLiveKit(participant)
    })

    lkRoom.on(
      RoomEvent.ParticipantAttributesChanged,
      async (changedAttributes: Record<string, string | undefined>, participant: Participant) => {
        debugLog("[Presence] Participant attributes changed:", {
          identity: participant?.identity,
          name: participant?.name,
          attributes: participant?.attributes,
          changedAttributes,
          isLocal: participant === lkRoom.localParticipant,
        })

        // Only play sounds for remote participants (local sounds are played in button components)
        const isLocal = participant === lkRoom.localParticipant

        // Check if mute or deafen status changed
        const isMutedChanged = "is_muted" in changedAttributes
        const isDeafenedChanged = "is_deafened" in changedAttributes

        if (!isLocal && (isMutedChanged || isDeafenedChanged)) {
          const metadata = extractMetadata(participant)
          const newIsMuted = participant.attributes?.is_muted === "true"
          const newIsDeafened = participant.attributes?.is_deafened === "true"

          // Get the user's sound pack from the sound pack store
          const soundPackStore = useSoundPackStore()
          const effectivePack = soundPackStore.getEffectivePack(metadata.user_id)

          if (newIsDeafened) {
            playRemoteDeafen(effectivePack)
          } else if (newIsMuted) {
            playRemoteMute(effectivePack)
          } else if (isDeafenedChanged && !newIsDeafened) {
            playRemoteUndeafen(effectivePack)
          } else if (isMutedChanged && !newIsMuted) {
            playRemoteUnmute(effectivePack)
          }
        }

        if (participant) {
          updateParticipantFromLiveKit(participant)
        }
      },
    )

    // Track current active speakers to detect when someone stops speaking
    let activeSpeakers: Set<string> = new Set()

    // Debounced batch update for ActiveSpeakersChanged to reduce reactive churn
    const debouncedBatchUpdate = debounce(
      (speakers: Participant[]) => {
        const newActiveSpeakers = new Set(speakers.map((s) => s.identity))

        // Update speakers who are no longer active (stopped speaking)
        activeSpeakers.forEach((identity) => {
          if (!newActiveSpeakers.has(identity)) {
            const participant =
              lkRoom.getParticipantByIdentity(identity) ||
              (identity === lkRoom.localParticipant.identity ? lkRoom.localParticipant : null)
            if (participant) {
              updateParticipantFromLiveKit(participant)
            }
          }
        })

        // Update current active speakers
        speakers.forEach((speaker) => {
          updateParticipantFromLiveKit(speaker)
        })

        activeSpeakers = newActiveSpeakers
      },
      50,
      { leading: true, trailing: false },
    )

    lkRoom.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
      debouncedBatchUpdate(speakers)
    })

    lkRoom.on(RoomEvent.TrackMuted, (track, participant: Participant) => {
      debugLog("[Presence] Track muted:", participant.identity, track.source)
      const isLocal = participant === lkRoom.localParticipant

      if (!isLocal && track.source === Track.Source.Camera) {
        const trackState = getTrackSoundState(extractMetadata(participant).user_id)
        if (trackState.camera) {
          trackState.camera = false
          playRemoteCameraStop(getEffectivePack(participant))
        }
      }

      updateParticipantFromLiveKit(participant)
    })

    lkRoom.on(RoomEvent.TrackUnmuted, (track, participant: Participant) => {
      debugLog("[Presence] Track unmuted:", participant.identity, track.source)
      const isLocal = participant === lkRoom.localParticipant

      if (!isLocal && track.source === Track.Source.Camera) {
        const trackState = getTrackSoundState(extractMetadata(participant).user_id)
        if (!trackState.camera) {
          trackState.camera = true
          playRemoteCameraStart(getEffectivePack(participant))
        }
      }

      updateParticipantFromLiveKit(participant)
    })

    // Handle targeted screen viewer notifications (join/leave) for our own stream
    const onDataReceived = (payload: Uint8Array, participant?: Participant) => {
      if (!participant || participant.identity === lkRoom.localParticipant?.identity) return
      try {
        const msg = JSON.parse(new TextDecoder().decode(payload)) as Partial<ScreenViewerEvent>
        if (msg.type !== SCREEN_VIEWER_EVENT_TYPE) return
        if (msg.sharerId !== lkRoom.localParticipant?.identity) return
        const pack = getEffectivePack(participant)
        if (msg.action === "join") {
          playRemoteViewerJoined(pack)
        } else if (msg.action === "leave") {
          playRemoteViewerLeft(pack)
        }
      } catch {
        // Ignore malformed messages
      }
    }
    lkRoom.on(RoomEvent.DataReceived, onDataReceived)
    dataReceivedHandler = onDataReceived

    // Load existing participants
    lkRoom.remoteParticipants.forEach((participant) => {
      updateParticipantFromLiveKit(participant)

      // Seed track sound state so subsequent mute/unpublish events
      // correctly trigger "stop" sounds without playing sounds on join
      const trackState = getTrackSoundState(extractMetadata(participant).user_id)
      trackState.camera = Array.from(participant.trackPublications.values()).some(
        (pub) => pub.track && pub.source === "camera",
      )
      trackState.screenShare = participant.isScreenShareEnabled
    })

    // Load local participant
    updateParticipantFromLiveKit(lkRoom.localParticipant)

    // Watch for local mute/deafen changes and sync to LiveKit
    watch(
      () => [callStore.isMuted, callStore.isDeafened] as const,
      ([newMuted, newDeafened]) => {
        // While LiveKit is reconnecting the signal connection is down - any
        // participant/metadata op would fail as an unhandled rejection. Skip the
        // LiveKit calls; presence still syncs over the backend WebSocket, and the
        // track mute state re-syncs after reconnect.
        if (callStore.isReconnecting) return
        void updateLocalAttributes({
          is_muted: newMuted,
          is_deafened: newDeafened,
        })
        // Also update microphone enabled state in LiveKit
        void lkRoom.localParticipant.setMicrophoneEnabled(!newMuted)
      },
    )
  }

  // Update local participant attributes
  const updateLocalAttributes = async (attributes: Partial<ParticipantMetadata>) => {
    if (!localParticipant.value) return

    const currentAttributes = localParticipant.value.attributes || {}
    const newAttributes: Record<string, string> = {}

    // Convert all values to strings for LiveKit attributes
    Object.entries(attributes).forEach(([key, value]) => {
      if (value !== undefined) {
        newAttributes[key] = String(value)
      }
    })

    await localParticipant.value.setAttributes({
      ...currentAttributes,
      ...newAttributes,
    })

    // Check if camera is enabled for local participant
    const hasCameraTrack = Array.from(localParticipant.value.trackPublications.values()).some(
      (pub) => pub.track && pub.source === "camera",
    )

    // Update local state
    const metadata = extractMetadata(localParticipant.value)
    const presenceState: PresenceState = {
      userId: metadata.user_id,
      nickname: metadata.nickname,
      avatarUrl: metadata.avatar_url,
      isSpeaking: localParticipant.value.isSpeaking || false,
      isMuted: metadata.is_muted,
      isDeafened: metadata.is_deafened,
      isScreenSharing: localParticipant.value.isScreenShareEnabled || false,
      isCameraEnabled: hasCameraTrack,
      audioLevel: localParticipant.value.audioLevel || 0,
    }
    participants.value.set(metadata.user_id, presenceState)
  }

  // Set microphone enabled (mute/unmute)
  const setMicrophoneEnabled = async (enabled: boolean) => {
    if (!localParticipant.value) return

    await localParticipant.value.setMicrophoneEnabled(enabled)
    await updateLocalAttributes({ is_muted: !enabled })
  }

  // Set deafened state
  const setDeafened = async (deafened: boolean) => {
    if (!localParticipant.value) return

    await updateLocalAttributes({ is_deafened: deafened })
  }

  // Cleanup
  const cleanup = () => {
    if (room.value && dataReceivedHandler) {
      room.value.off(RoomEvent.DataReceived, dataReceivedHandler)
    }
    dataReceivedHandler = null
    room.value = null
    localParticipant.value = null
    participants.value.clear()
    trackSoundStates.clear()
    isConnected.value = false
  }

  return {
    // State
    room,
    participants,
    localParticipant,
    isConnected,
    // Getters
    participantList,
    speakingParticipants,
    getParticipant,
    isUserSpeaking,
    // Actions
    initializePresence,
    updateLocalAttributes,
    setMicrophoneEnabled,
    setDeafened,
    cleanup,
  }
})
