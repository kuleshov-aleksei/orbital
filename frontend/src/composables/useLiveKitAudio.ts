import { ref, watch } from "vue"
import { useAudioSettingsStore } from "@/stores/audioSettings"
import { useCallStore } from "@/stores/call"
import { useRoomStore } from "@/stores/room"
import { usePermissionsStore } from "@/stores/permissions"
import { Permission } from "@/types/permissions"
import { getLiveKitAudioConstraints } from "@/services/livekit-audio-processors"
import {
  getTrackProcessor,
  isDeepFilterNetLoaded,
  isWasmAlgorithm,
  preloadDeepFilterNet,
} from "@/services/audio"
import type { NoiseSuppressionAlgorithm, WasmNoiseSuppressionAlgorithm } from "@/types/audio"
import { createLocalAudioTrack } from "livekit-client"
import type { LocalAudioTrack, LocalTrackPublication } from "livekit-client"
import { debugLog, debugWarn, debugError } from "@/utils/debug"
import type { LiveKitState } from "./useLiveKitState"

const RNNOISE_REQUIRED_SAMPLE_RATE = 48000

function getPublicationSid(publication: LocalTrackPublication | null): string {
  // Takes the publication as a parameter (rather than reading
  // state.localAudioPublication.value inline) so TypeScript control-flow
  // narrowing from earlier assignments in the caller can't reduce it to null.
  return publication?.trackSid ?? "none"
}

export function useLiveKitAudio(state: LiveKitState) {
  const audioSettingsStore = useAudioSettingsStore()
  const roomStore = useRoomStore()
  const permissionsStore = usePermissionsStore()

  // Without Speak the SFU rejects the microphone track, so don't try to publish
  // it (avoids a "missing permission" error). If Speak is granted later, the
  // track is published on the next unmute (see applyMuteState).
  const canPublishMicrophone = (): boolean => {
    const roomId = roomStore.activeRoomId
    if (!permissionsStore.loaded || !roomId) return true
    return permissionsStore.can(Permission.Speak, { roomId })
  }
  const activeWasmAlgorithm = ref<WasmNoiseSuppressionAlgorithm | null>(null)

  // DeepFilterNet3 failed in this call: don't try it again until the next one.
  let deepFilterNetFailed = false

  /** A new call, or a new choice in settings: DeepFilterNet3 gets another chance. */
  const resetNoiseSuppressionFallback = (): void => {
    state.noiseSuppressionNotice.value = null
    if (!deepFilterNetFailed) return
    deepFilterNetFailed = false
    // The track may be reused by the next call, with the fallback still noted.
    if (activeWasmAlgorithm.value && audioSettingsStore.noiseSuppressionEnabled) {
      if (audioSettingsStore.noiseSuppressionAlgorithm === "deepfilternet") {
        activeWasmAlgorithm.value = "deepfilternet"
      }
    }
  }
  watch(() => audioSettingsStore.noiseSuppressionAlgorithm, resetNoiseSuppressionFallback)

  // What to run when DeepFilterNet3 can't. Decided when the microphone opens:
  // once a processor is attached, the track reports the processed rate instead.
  let lightAlgorithm: "rnnoise" | "speex" = "rnnoise"

  const attachProcessor = async (
    track: LocalAudioTrack,
    algorithm: NoiseSuppressionAlgorithm,
    onFailure?: (reason: string) => void,
  ): Promise<void> => {
    const processor = getTrackProcessor(algorithm, onFailure)
    if (!processor) return
    debugLog(`[LiveKit][INFO]: Applying ${algorithm} noise suppression processor`)
    await track.setProcessor(processor)
    debugLog(`[LiveKit][INFO]: ${algorithm} noise suppression processor applied successfully`)
  }

  /** False once the call, track or algorithm moved on while something was loading. */
  const stillWantsDeepFilterNet = (track: LocalAudioTrack, room: unknown): boolean =>
    state.room.value === room &&
    state.localAudioTrack.value === track &&
    state.localAudioPublication.value !== null &&
    activeWasmAlgorithm.value === "deepfilternet"

  const fallBackFromDeepFilterNet = async (
    track: LocalAudioTrack,
    room: unknown,
    reason: unknown,
  ): Promise<void> => {
    if (!stillWantsDeepFilterNet(track, room)) return
    const fallback = lightAlgorithm
    debugWarn(`[LiveKit][WARN]: DeepFilterNet3 failed, using ${fallback} for this call:`, reason)
    deepFilterNetFailed = true
    activeWasmAlgorithm.value = fallback
    state.noiseSuppressionNotice.value = `DeepFilterNet3 couldn't run on this device. Using ${
      fallback === "rnnoise" ? "RNNoise" : "Speex"
    } for this call.`
    if (track.getProcessor()?.name !== fallback) await attachProcessor(track, fallback)
  }

  const attachDeepFilterNet = async (track: LocalAudioTrack, room: unknown): Promise<void> => {
    try {
      await attachProcessor(track, "deepfilternet", (reason) => {
        fallBackFromDeepFilterNet(track, room, reason).catch((e: unknown) =>
          debugError("[LiveKit][ERROR]: Failed to apply the fallback noise suppression:", e),
        )
      })
    } catch (error) {
      await fallBackFromDeepFilterNet(track, room, error)
    }
  }

  let deepFilterNetSwap = 0

  /** Waits for the model download, then replaces the light processor. */
  const swapToDeepFilterNet = async (track: LocalAudioTrack, room: unknown): Promise<void> => {
    const swap = ++deepFilterNetSwap
    try {
      await preloadDeepFilterNet()
    } catch (error) {
      if (swap === deepFilterNetSwap) await fallBackFromDeepFilterNet(track, room, error)
      return
    }
    if (swap !== deepFilterNetSwap || !stillWantsDeepFilterNet(track, room)) return
    await attachDeepFilterNet(track, room)
  }

  /** Attaches the active algorithm to the published microphone track. */
  const applyNoiseSuppression = async (track: LocalAudioTrack): Promise<void> => {
    const algorithm = activeWasmAlgorithm.value
    if (!algorithm) return
    if (algorithm !== "deepfilternet") {
      await attachProcessor(track, algorithm)
      return
    }
    const room = state.room.value
    if (isDeepFilterNetLoaded()) {
      await attachDeepFilterNet(track, room)
      return
    }
    // The first download can take a while: talk through a light filter until then.
    try {
      await attachProcessor(track, lightAlgorithm)
    } finally {
      swapToDeepFilterNet(track, room).catch((e: unknown) =>
        debugError("[LiveKit][ERROR]: Failed to switch to DeepFilterNet3:", e),
      )
    }
  }

  const ensureLocalStream = async (): Promise<MediaStream | null> => {
    if (!state.localAudioTrack.value) {
      await initializeAudioTrack()
    }

    if (state.localAudioTrack.value) {
      return new MediaStream([state.localAudioTrack.value.mediaStreamTrack])
    }
    return null
  }

  const initializeAudioTrack = async (): Promise<LocalAudioTrack | null> => {
    if (state.localAudioTrack.value) {
      const mediaStreamTrack = state.localAudioTrack.value.mediaStreamTrack
      if (mediaStreamTrack && mediaStreamTrack.readyState === "live") {
        // Track reused across joins (leave/rejoin, room switch, retry after an
        // abandoned join). Drop the processor left over from the previous room:
        // a processor makes `track.mediaStreamTrack` return its (2-channel)
        // processed track, so publishing would mark the mic as stereo while the
        // worklet only fills the left channel.
        const staleProcessor = state.localAudioTrack.value.getProcessor()
        if (staleProcessor) {
          debugWarn(
            `[LiveKit][WARN]: Local audio track still has the ${staleProcessor.name} processor before publishing, stopping it first`,
          )
          try {
            await state.localAudioTrack.value.stopProcessor()
          } catch (e) {
            debugWarn(`[LiveKit][WARN]: Failed to stop stale audio processor:`, e)
          }
        }
        return state.localAudioTrack.value
      }
      debugLog(`[LiveKit][INFO]: Existing audio track ended, creating new track`)
      state.localAudioTrack.value.stop()
      state.localAudioTrack.value = null
      state.localStreamPromise.value = null
      activeWasmAlgorithm.value = null
    }

    if (!state.localStreamPromise.value) {
      state.localStreamPromise.value = (async () => {
        try {
          if (!audioSettingsStore.isLoaded) {
            audioSettingsStore.loadSettings()
          }

          let selectedAlgorithm = audioSettingsStore.noiseSuppressionAlgorithm
          const noiseSuppressionEnabled = audioSettingsStore.noiseSuppressionEnabled
          activeWasmAlgorithm.value = null

          if (!noiseSuppressionEnabled) {
            selectedAlgorithm = "off"
          } else if (selectedAlgorithm === "deepfilternet" && deepFilterNetFailed) {
            selectedAlgorithm = "rnnoise"
          }

          const inputDeviceId = audioSettingsStore.inputDeviceId

          debugLog(`[LiveKit][INFO]: Initializing audio track with algorithm: ${selectedAlgorithm}`)

          if (isWasmAlgorithm(selectedAlgorithm)) {
            try {
              const audioConstraints = getLiveKitAudioConstraints(selectedAlgorithm)

              const track = await createLocalAudioTrack({
                noiseSuppression: false,
                autoGainControl: audioConstraints.autoGainControl,
                echoCancellation: audioConstraints.echoCancellation,
                // Voice is mono; asking for it explicitly keeps the capture (and
                // everything downstream) from being stereo with an empty channel.
                channelCount: 1,
                sampleRate:
                  selectedAlgorithm === "speex" ? undefined : RNNOISE_REQUIRED_SAMPLE_RATE,
                deviceId: inputDeviceId ? { exact: inputDeviceId } : undefined,
              })

              const trackSettings = track.mediaStreamTrack.getSettings()
              const actualSampleRate = trackSettings.sampleRate
              debugLog(`[LiveKit][INFO]: Audio track created with sample rate: ${actualSampleRate}`)

              // RNNoise only works at 48 kHz.
              lightAlgorithm =
                actualSampleRate === undefined || actualSampleRate === RNNOISE_REQUIRED_SAMPLE_RATE
                  ? "rnnoise"
                  : "speex"

              if (
                selectedAlgorithm === "rnnoise" &&
                actualSampleRate !== RNNOISE_REQUIRED_SAMPLE_RATE &&
                actualSampleRate !== undefined
              ) {
                debugWarn(
                  `[LiveKit][WARN]: RNNoise requires ${RNNOISE_REQUIRED_SAMPLE_RATE}Hz but got ${actualSampleRate}Hz. Falling back to speex`,
                )
                selectedAlgorithm = "speex"
              }

              if (isWasmAlgorithm(selectedAlgorithm)) {
                activeWasmAlgorithm.value = selectedAlgorithm
                state.localAudioTrack.value = track
                debugLog(
                  `[LiveKit][INFO]: Audio track initialized successfully with ${selectedAlgorithm}`,
                )
                return track
              }
            } catch (error) {
              debugError(
                `[LiveKit][ERROR]: Failed to create audio track with ${selectedAlgorithm}:`,
                error,
              )
              selectedAlgorithm = "browser-native"
            }
          }

          const audioConstraints = getLiveKitAudioConstraints(selectedAlgorithm)

          const track = await createLocalAudioTrack({
            noiseSuppression: audioConstraints.noiseSuppression,
            autoGainControl: audioConstraints.autoGainControl,
            echoCancellation: audioConstraints.echoCancellation,
            // See the WASM branch above: mono capture, always.
            channelCount: 1,
            deviceId: inputDeviceId ? { exact: inputDeviceId } : undefined,
          })

          state.localAudioTrack.value = track
          debugLog(
            `[LiveKit][INFO]: Audio track initialized successfully with algorithm: ${selectedAlgorithm}`,
          )
          return track
        } catch (error) {
          console.error("Failed to initialize audio track:", error)
          console.error(`[LiveKit][ERROR]: Failed to initialize audio: ${(error as Error).message}`)
          return null
        }
      })()
    }

    return await state.localStreamPromise.value
  }

  const publishAudioTrack = async (): Promise<void> => {
    if (!state.room.value || !state.localAudioTrack.value) {
      debugWarn(`[LiveKit][WARN]: 'Cannot publish audio: room or track not ready'}`)
      return
    }
    if (!canPublishMicrophone()) {
      debugLog(`[LiveKit][INFO]: No speak permission in this room, not publishing microphone`)
      return
    }

    try {
      const track = state.localAudioTrack.value

      // Safety net: publishing a track that still has a processor attached sends
      // the processor's 2-channel track, which LiveKit marks as stereo. With a
      // mono voice pipeline that is how listeners end up with a dead right ear.
      if (track.getProcessor()) {
        debugWarn(
          `[LiveKit][WARN]: Track has a processor attached at publish time, stopping it before publishing`,
        )
        await track.stopProcessor()
      }

      const settings = track.mediaStreamTrack.getSettings()
      debugLog(
        `[LiveKit][INFO]: 'Publishing audio track...' (capture ${settings.channelCount ?? "?"}ch)`,
      )
      // The microphone pipeline is mono: never let LiveKit promote it to a
      // stereo publication based on a track's channel count.
      const publication = await state.room.value.localParticipant.publishTrack(track, {
        forceStereo: false,
      })
      state.localAudioPublication.value = publication
      debugLog(
        `[LiveKit][INFO]: 'Audio track published successfully' (sid: ${publication.trackSid}, muted: ${publication.isMuted})`,
      )

      try {
        await applyNoiseSuppression(track)
      } catch (processorError) {
        // Non-fatal, but must be loud: the mic keeps working with raw audio while
        // noise suppression is silently off. A later retry (settings change,
        // reinitialize, reconnect recovery) can restore it.
        debugError(
          `[LiveKit][ERROR]: Failed to apply ${activeWasmAlgorithm.value} processor, continuing with raw audio:`,
          processorError,
        )
      }
    } catch (error) {
      console.error("Failed to publish audio track:", error)
      console.error(`[LiveKit][ERROR]: Failed to publish audio: ${(error as Error).message}`)
    }
  }

  const unpublishAudioTrack = async (): Promise<void> => {
    if (!state.room.value) {
      return
    }

    try {
      const localParticipant = state.room.value.localParticipant
      const audioPublications = Array.from(localParticipant.trackPublications.values())

      for (const publication of audioPublications) {
        if (publication.kind === "audio" && publication.trackSid) {
          try {
            // @ts-expect-error - trackSid can be passed as string in LiveKit
            await localParticipant.unpublishTrack(publication.trackSid)
            debugLog(`[LiveKit][INFO]: Unpublished audio track: ${publication.trackSid}`)
          } catch (e) {
            debugWarn(`[LiveKit][WARN]: Failed to unpublish track ${publication.trackSid}:`, e)
          }
        }
      }

      state.localAudioPublication.value = null
      debugLog(`[LiveKit][INFO]: 'Audio track unpublished'}`)
    } catch (error) {
      debugError("Failed to unpublish audio track:", error)
    }
  }

  const applyMuteState = async (muted: boolean): Promise<void> => {
    if (!state.room.value || !state.isConnected.value) {
      debugLog(`[LiveKit][INFO]: Cannot apply mute state - room not ready`)
      return
    }

    // The signal connection is down while reconnecting - any mute op would throw
    // (e.g. SignalRequestError from the metadata update) as an unhandled rejection.
    // Skip it: the intent is preserved in the call store and re-synced after
    // reconnect by recoverLocalAudioAfterReconnect().
    if (state.isReconnecting.value) {
      debugLog(
        `[LiveKit][INFO]: Skipping mute apply while reconnecting - will re-sync after reconnect`,
      )
      return
    }

    try {
      if (state.localAudioTrack.value) {
        // Speak may have been granted after joining: publish the track now.
        if (!muted && !state.localAudioPublication.value) {
          await publishAudioTrack()
        }
        debugLog(`[LiveKit][INFO]: Applying mute: ${muted}, using stored track`)
        if (muted) {
          await state.localAudioTrack.value.mute()
        } else {
          await state.localAudioTrack.value.unmute()
        }
        debugLog(`[LiveKit][INFO]: Microphone ${muted ? "muted" : "unmuted"}`)
      } else {
        debugWarn(`[LiveKit][WARN]: No local audio track, using setMicrophoneEnabled`)
        await state.room.value.localParticipant.setMicrophoneEnabled(!muted)
      }
    } catch (error) {
      debugError("Failed to apply mute state:", error)
    }
  }

  const applyDeafenState = (deafened: boolean): void => {
    state.remoteAudioTracks.value.forEach((track) => {
      track.setMuted(deafened)
    })
    debugLog(`[LiveKit][INFO]: Deafen ${deafened ? "enabled" : "disabled"}`)
  }

  const handleMuteToggle = (userId: string, isMuted: boolean): void => {
    const track = state.remoteAudioTracks.value.get(userId)
    if (track) {
      track.setMuted(isMuted)
    }
  }

  const reinitializeAudioStream = async (): Promise<void> => {
    debugLog(`[LiveKit][INFO]: 'Reinitializing audio stream...'`)

    if (!state.isConnected.value || !state.room.value) {
      debugWarn(`[LiveKit][WARN]: Room not connected, skipping reinitialize`)
      return
    }

    try {
      await unpublishAudioTrack()
    } catch (e) {
      debugWarn(`[LiveKit][WARN]: Error unpublishing track:`, e)
    }

    if (state.localAudioTrack.value) {
      try {
        state.localAudioTrack.value.stop()
      } catch (e) {
        debugWarn(`[LiveKit][WARN]: Error stopping track:`, e)
      }
      state.localAudioTrack.value = null
    }

    state.localStreamPromise.value = null
    state.localAudioPublication.value = null

    await new Promise((resolve) => setTimeout(resolve, 300))

    if (!state.isConnected.value || !state.room.value) {
      debugWarn(`[LiveKit][WARN]: Room disconnected during reinitialize`)
      return
    }

    await initializeAudioTrack()

    if (!state.localAudioTrack.value) {
      debugWarn(`[LiveKit][WARN]: No audio track created`)
      return
    }

    await publishAudioTrack()

    debugLog(
      `[LiveKit][INFO]: 'Audio stream reinitialized, publication:', ${getPublicationSid(state.localAudioPublication.value)}`,
    )
  }

  /**
   * Verify and repair the local microphone pipeline after a LiveKit room reconnect.
   *
   * During a reconnect the LiveKit SDK restarts the local audio track, which also
   * restarts the noise suppression processor. If that processor restart throws
   * (e.g. the RNNoise worklet failed to load while the AudioContext was being
   * torn down), the SDK's track restart aborts before the track is re-attached
   * to the sender - leaving the mic dead while the user still appears in the room.
   * Nothing in the SDK retries this, so we do it here.
   *
   * @returns true if the local audio pipeline is (or was made) healthy
   */
  const recoverLocalAudioAfterReconnect = async (): Promise<boolean> => {
    if (!state.room.value || !state.isConnected.value) {
      debugWarn(`[LiveKit][WARN]: Cannot recover local audio after reconnect - room not ready`)
      return false
    }

    try {
      const localParticipant = state.room.value.localParticipant
      const publishedAudio = Array.from(localParticipant.audioTrackPublications.values())
      const track = state.localAudioTrack.value

      if (!track || !track.mediaStreamTrack || track.mediaStreamTrack.readyState !== "live") {
        debugWarn(
          `[LiveKit][WARN]: Local audio track missing or ended after reconnect, reinitializing audio stream`,
        )
        await reinitializeAudioStream()
        return !!state.localAudioTrack.value
      }

      if (publishedAudio.length === 0) {
        debugWarn(
          `[LiveKit][WARN]: Local audio track alive but unpublished after reconnect, republishing`,
        )
        await publishAudioTrack()
        return state.localAudioPublication.value !== null
      }

      // Track is alive and published - rebuild the noise suppression pipeline,
      // since the SDK's in-reconnect processor restart may have failed.
      try {
        await applyNoiseSuppression(track)
      } catch (processorError) {
        debugError(
          `[LiveKit][ERROR]: Failed to re-apply ${activeWasmAlgorithm.value} processor after reconnect, continuing with raw audio:`,
          processorError,
        )
      }

      // Sync the SDK mute state with the call store in case it drifted during reconnect
      const callStore = useCallStore()
      if (track.isMuted !== callStore.isMuted) {
        debugWarn(
          `[LiveKit][WARN]: Local mute state drifted during reconnect, re-applying: ${callStore.isMuted}`,
        )
        await applyMuteState(callStore.isMuted)
      }

      return true
    } catch (error) {
      debugError("[LiveKit][ERROR]: Failed to recover local audio after reconnect:", error)
      return false
    }
  }

  return {
    ensureLocalStream,
    initializeAudioTrack,
    publishAudioTrack,
    unpublishAudioTrack,
    applyMuteState,
    applyDeafenState,
    handleMuteToggle,
    reinitializeAudioStream,
    recoverLocalAudioAfterReconnect,
    resetNoiseSuppressionFallback,
  }
}
