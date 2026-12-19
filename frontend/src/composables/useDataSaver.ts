/**
 * Data saver (Settings → Data usage): chat images, GIFs, link preview images
 * and video previews wait for a tap instead of loading by themselves.
 *
 * "On mobile data" reads navigator.connection.type, which Chrome on Android
 * and the Android WebView expose; desktop browsers and Electron don't, so
 * there the mode never holds anything back (an unknown type loads).
 */
import { computed, ref, watch, type ComputedRef } from "vue"
import { useAppSettingsStore, type DataSaverMode } from "@/stores/appSettings"
import {
  initMediaCache,
  isMediaCached,
  mediaCacheAvailable,
} from "@/services/attachments/mediaCache"

interface NetworkInformationLike {
  type?: string
  addEventListener?: (type: "change", listener: () => void) => void
}

/** Whether auto-loading media should wait for a tap, given the mode and connection type. */
export function shouldHoldMedia(mode: DataSaverMode, connectionType: string | undefined): boolean {
  if (mode === "always") return true
  if (mode === "cellular") return connectionType === "cellular"
  return false
}

function networkInfo(): NetworkInformationLike | undefined {
  if (typeof navigator === "undefined") return undefined
  return (navigator as Navigator & { connection?: NetworkInformationLike }).connection
}

/** Whether this device reports its connection type (so "On mobile data" can work). */
export function cellularDetectable(): boolean {
  return typeof networkInfo()?.type === "string"
}

const connectionType = ref<string | undefined>()
let wired = false

function wireConnection() {
  if (wired) return
  wired = true
  const info = networkInfo()
  if (!info) return
  connectionType.value = info.type
  info.addEventListener?.("change", () => (connectionType.value = info.type))
}

/** Whether data saver currently applies (setting × connection). */
export function useDataSaver(): { holdMedia: ComputedRef<boolean> } {
  wireConnection()
  const settings = useAppSettingsStore()
  return { holdMedia: computed(() => shouldHoldMedia(settings.dataSaver, connectionType.value)) }
}

/**
 * Per-element hold state. `held` is true while data saver applies and the
 * user hasn't tapped to load. Once media was allowed to load it stays loaded
 * (switching to mobile data never blanks what is already on screen).
 *
 * `cacheKey`: the on-device media cache key (Electron/Android). A file that
 * is already cached costs no traffic, so it loads without a tap.
 */
export function useMediaHold(cacheKey?: () => string | null): {
  held: ComputedRef<boolean>
  release: () => void
} {
  const { holdMedia } = useDataSaver()
  const released = ref(false)
  const cached = ref(false)

  if (cacheKey && mediaCacheAvailable()) {
    watch(
      cacheKey,
      async (key) => {
        cached.value = false
        if (!key) return
        await initMediaCache()
        if (key === cacheKey()) cached.value = isMediaCached(key)
      },
      { immediate: true },
    )
  }

  const held = computed(() => holdMedia.value && !released.value && !cached.value)
  watch(
    held,
    (isHeld) => {
      if (!isHeld) released.value = true
    },
    { immediate: true },
  )

  return { held, release: () => (released.value = true) }
}
