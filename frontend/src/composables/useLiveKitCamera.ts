import { computed } from "vue"
import { createLocalVideoTrack, Track } from "livekit-client"
import type { LocalVideoTrack, RemoteVideoTrack, VideoResolution } from "livekit-client"
import { debugLog } from "@/utils/debug"
import {
  buildCameraOptions,
  pickCameraCodec,
  verifyHardwareEncoder,
} from "@/services/videoEncoding"
import { useUsersStore } from "@/stores/users"
import { useVideoSettingsStore } from "@/stores"
import type { LiveKitState } from "./useLiveKitState"

export function useLiveKitCamera(state: LiveKitState) {
  const usersStore = useUsersStore()
  const videoSettingsStore = useVideoSettingsStore()

  const getNickname = (userId: string): string => {
    return usersStore.knownName(userId) || userId
  }

  const stopCamera = async (): Promise<void> => {
    if (!state.room.value || state.isStoppingCamera.value) {
      return
    }

    const trackToStop = state.localCameraTrack.value
    const publicationToUnpublish = state.localCameraPublication.value

    if (!trackToStop && !publicationToUnpublish) {
      return
    }

    state.isStoppingCamera.value = true

    try {
      debugLog(`[LiveKit][INFO]: 'Stopping camera...'`)

      if (trackToStop) {
        try {
          await state.room.value.localParticipant.unpublishTrack(trackToStop)
        } catch {
          if (publicationToUnpublish?.trackSid) {
            try {
              await state.room.value.localParticipant.unpublishTrack(
                // @ts-expect-error - trackSid can be passed as string in LiveKit
                publicationToUnpublish.trackSid,
              )
            } catch (sidError) {
              debugLog(
                `[LiveKit][WARN]: Failed to unpublish camera: ${(sidError as Error).message}`,
              )
            }
          }
        }
      } else if (publicationToUnpublish?.trackSid) {
        try {
          // @ts-expect-error - trackSid can be passed as string in LiveKit
          await state.room.value.localParticipant.unpublishTrack(publicationToUnpublish.trackSid)
        } catch (error) {
          debugLog(`[LiveKit][WARN]: Failed to unpublish camera: ${(error as Error).message}`)
        }
      }

      if (trackToStop) {
        const mediaStreamTrack = trackToStop.mediaStreamTrack
        if (mediaStreamTrack && mediaStreamTrack.readyState === "live") {
          mediaStreamTrack.stop()
        }
      }

      state.localCameraPublication.value = null
      state.localCameraTrack.value = null
      state.isCameraEnabled.value = false
      state.cameraVersion.value++
      state.userCameraStates.value.set(state.getCurrentUserId(), false)

      debugLog(`[LiveKit][INFO]: 'Camera stopped'`)
    } catch (error) {
      console.error("Error stopping camera:", error)
      console.error(`[LiveKit][ERROR]: Error stopping camera: ${(error as Error).message}`)
    } finally {
      state.isStoppingCamera.value = false
    }
  }

  const startCamera = async (): Promise<void> => {
    if (!state.room.value) {
      throw new Error("Not connected to room")
    }

    if (state.isStartingCamera.value) {
      return
    }

    if (state.localCameraTrack.value) {
      return
    }

    state.isStartingCamera.value = true

    try {
      // Hardware H.264 when available (1080p, 360/720/1080 layers), else VP8
      // at 720p (360/720 layers). See services/videoEncoding.ts.
      const codec = await pickCameraCodec({ width: 1920, height: 1080, frameRate: 30 })
      const { resolution, publishOptions } = buildCameraOptions(codec)

      const videoOptions: { resolution: VideoResolution; deviceId?: string } = { resolution }

      if (videoSettingsStore.selectedDeviceId) {
        videoOptions.deviceId = videoSettingsStore.selectedDeviceId
      }

      const videoTrack = await createLocalVideoTrack(videoOptions)

      // Camera permission is granted now, so the browser exposes the real
      // camera list (before that, Android WebView shows a single placeholder).
      // Refresh it so the switch-camera button can appear.
      void videoSettingsStore.enumerateDevices()

      const trackToPublish = videoTrack

      const settings = trackToPublish.mediaStreamTrack.getSettings()
      debugLog(
        `[Camera] Publishing ${codec} ${settings.width ?? "?"}x${settings.height ?? "?"}@${settings.frameRate ?? "?"}`,
      )

      const publication = await state.room.value.localParticipant.publishTrack(trackToPublish, {
        source: Track.Source.Camera,
        ...publishOptions,
      })

      if (publication) {
        void verifyHardwareEncoder(trackToPublish, codec, { label: "Camera" })

        state.localCameraPublication.value = publication
        state.localCameraTrack.value = trackToPublish
        state.isCameraEnabled.value = true
        state.cameraVersion.value++
        state.userCameraStates.value.set(state.getCurrentUserId(), true)

        debugLog(`[LiveKit][INFO]: Local camera track published: ${publication.trackSid}`)

        trackToPublish.on("ended", () => {
          if (!state.isStoppingCamera.value) {
            debugLog(`[LiveKit][INFO]: 'Camera track ended (external)'`)
            void stopCamera()
          }
        })
      }

      debugLog(`[LiveKit][INFO]: 'Camera started successfully'`)
    } catch (error) {
      console.error("Failed to start camera:", error)
      console.error(`[LiveKit][ERROR]: Camera failed: ${(error as Error).message}`)
      throw error
    } finally {
      state.isStartingCamera.value = false
    }
  }

  const toggleCamera = async (): Promise<void> => {
    if (state.isCameraEnabled.value) {
      await stopCamera()
    } else {
      await startCamera()
    }
  }

  const flipCamera = async (): Promise<void> => {
    if (videoSettingsStore.switchableDevices.length < 2) {
      await videoSettingsStore.enumerateDevices()
    }
    const devices = videoSettingsStore.switchableDevices
    if (devices.length < 2) {
      return
    }

    let currentDeviceId: string | undefined
    try {
      currentDeviceId =
        state.localCameraTrack.value?.mediaStreamTrack.getSettings().deviceId ||
        videoSettingsStore.selectedDeviceId ||
        undefined
    } catch {
      currentDeviceId = videoSettingsStore.selectedDeviceId || undefined
    }

    const currentIndex = devices.findIndex((d) => d.deviceId === currentDeviceId)
    const nextDevice = devices[(currentIndex + 1) % devices.length]

    videoSettingsStore.setSelectedDeviceId(nextDevice.deviceId)

    if (state.isCameraEnabled.value) {
      await stopCamera()
      await startCamera()
    }
  }

  const cameraData = computed(() => {
    void state.cameraVersion.value
    const currentUserId = state.getCurrentUserId()

    const cameras: Array<{
      userId: string
      userNickname: string
      videoTrack: RemoteVideoTrack | LocalVideoTrack | null
      connectionState: string
      isSelfView?: boolean
    }> = []

    if (state.isCameraEnabled.value && state.localCameraTrack.value) {
      cameras.push({
        userId: currentUserId,
        userNickname: "Your Camera",
        videoTrack: state.localCameraTrack.value,
        connectionState: "self-view",
        isSelfView: true,
      })
    }

    state.userCameraStates.value.forEach((isEnabled, userId) => {
      if (isEnabled && userId !== currentUserId) {
        const track = state.remoteCameraTracks.value.get(userId)

        cameras.push({
          userId,
          userNickname: getNickname(userId),
          videoTrack: track || null,
          connectionState: "connected",
        })
      }
    })

    return cameras
  })

  return {
    startCamera,
    stopCamera,
    toggleCamera,
    flipCamera,
    cameraData,
  }
}
