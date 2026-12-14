import { defineStore } from "pinia"
import { ref, computed } from "vue"

const VIDEO_SETTINGS_STORAGE_KEY = "orbital_video_settings"

export interface VideoDevice {
  deviceId: string
  label: string
}

export interface VideoSettings {
  selectedDeviceId: string | null
  isMirrored: boolean
}

const defaultVideoSettings: VideoSettings = {
  selectedDeviceId: null,
  isMirrored: true,
}

export const useVideoSettingsStore = defineStore("videoSettings", () => {
  const settings = ref<VideoSettings>({ ...defaultVideoSettings })
  const isLoaded = ref(false)
  const availableDevices = ref<VideoDevice[]>([])

  const selectedDeviceId = computed(() => settings.value.selectedDeviceId)
  const isMirrored = computed(() => settings.value.isMirrored)

  // Cameras that can actually be selected. Without camera permission the
  // browser (notably Android WebView) lists a single placeholder entry with an
  // empty deviceId, which must not count as a camera to switch to.
  const switchableDevices = computed(() => availableDevices.value.filter((d) => d.deviceId))

  // Overlapping enumerations (mount, devicechange, camera start) can resolve out
  // of order; only the latest call may write the list.
  let enumerateSeq = 0

  async function enumerateDevices(): Promise<VideoDevice[]> {
    const seq = ++enumerateSeq
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const videoDevices = devices
        .filter((d) => d.kind === "videoinput")
        .map((d) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${d.deviceId.slice(0, 8)}`,
        }))
      if (seq === enumerateSeq) {
        availableDevices.value = videoDevices
      }
      return videoDevices
    } catch (e) {
      console.warn("Failed to enumerate video devices:", e)
      return []
    }
  }

  async function requestPermissionsAndEnumerate(): Promise<VideoDevice[]> {
    try {
      // Labels are only exposed after a grant; release the camera right away.
      const stream = await navigator.mediaDevices.getUserMedia({ video: true })
      stream.getTracks().forEach((t) => t.stop())
      return await enumerateDevices()
    } catch (e) {
      console.warn("Failed to request camera permissions:", e)
      return await enumerateDevices()
    }
  }

  function setSelectedDeviceId(deviceId: string | null) {
    settings.value.selectedDeviceId = deviceId
    saveSettings()
  }

  function setIsMirrored(value: boolean) {
    settings.value.isMirrored = value
    saveSettings()
  }

  function saveSettings() {
    try {
      localStorage.setItem(VIDEO_SETTINGS_STORAGE_KEY, JSON.stringify(settings.value))
    } catch (e) {
      console.warn("Failed to save video settings to localStorage:", e)
    }
  }

  function loadSettings() {
    try {
      const stored = localStorage.getItem(VIDEO_SETTINGS_STORAGE_KEY)
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<VideoSettings>
        settings.value = {
          ...defaultVideoSettings,
          ...parsed,
        }
      }
      isLoaded.value = true
    } catch (e) {
      console.warn("Failed to load video settings from localStorage:", e)
      isLoaded.value = true
    }
  }

  function resetSettings() {
    settings.value = { ...defaultVideoSettings }
    saveSettings()
  }

  return {
    settings,
    isLoaded,
    availableDevices,
    switchableDevices,
    selectedDeviceId,
    isMirrored,
    enumerateDevices,
    requestPermissionsAndEnumerate,
    setSelectedDeviceId,
    setIsMirrored,
    loadSettings,
    saveSettings,
    resetSettings,
  }
})
