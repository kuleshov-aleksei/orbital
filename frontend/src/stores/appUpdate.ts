import { defineStore } from "pinia"
import { computed, ref } from "vue"
import { apiService, type LatestRelease } from "@/services/api"
import { appVersion, compareVersions } from "@/services/appVersion"
import { isCapacitor } from "@/services/platform"
import { stage as stageOta } from "@/services/ota"
import { useOtaStore } from "@/stores/ota"
import { debugLog } from "@/utils/debug"

// Older builds kept the dismissed version here forever, so a declined update
// was never offered again. Drop it so those users get asked again; this
// cleanup can go once every client has run a build with it.
const LEGACY_DISMISSED_KEY = "orbital_update_dismissed_version"

function clearLegacyDismissed(): void {
  try {
    localStorage.removeItem(LEGACY_DISMISSED_KEY)
  } catch {
    // Blocked storage: nothing to clean up.
  }
}

/**
 * Android app updates (docs/notes/ANDROID_UPDATES.md). A release built for this
 * APK's shell arrives over the air (services/ota.ts, stores/ota.ts) and never
 * shows the APK prompt. Otherwise the app offers the APK link, which opens in
 * the system browser, and Android's installer takes over.
 * - `updateAvailable`: a newer release exists → dismissible AppUpdatePrompt.
 *   Dismissing hides it only until the next app launch (kept in memory).
 * - `required`: this build is below the admin-set minimum (from the release
 *   info, or a 426 / WS 4426 from the backend) → blocking AppOutdatedScreen.
 */
export const useAppUpdateStore = defineStore("appUpdate", () => {
  const currentVersion = appVersion()
  const latestVersion = ref<string | null>(null)
  const downloadUrl = ref<string | null>(null)
  const minVersion = ref<string | null>(null)
  /** Refused by the backend; cleared by a check that finds the build allowed again. */
  const refused = ref(false)
  clearLegacyDismissed()
  /** In memory on purpose: a declined update is offered again on the next launch. */
  const dismissedVersion = ref<string | null>(null)
  const checking = ref(false)
  /** The bundle download broke this time: retry it instead of offering the APK. */
  const stageFailed = ref(false)

  const belowMinimum = computed(
    () => !!minVersion.value && compareVersions(currentVersion, minVersion.value) === -1,
  )
  const required = computed(() => refused.value || belowMinimum.value)

  const otaStore = useOtaStore()

  const updateAvailable = computed(
    () =>
      !required.value &&
      !stageFailed.value &&
      !!latestVersion.value &&
      !!downloadUrl.value &&
      latestVersion.value !== dismissedVersion.value &&
      // Already downloaded over the air: applies by itself (stores/ota.ts).
      latestVersion.value !== otaStore.readyVersion &&
      compareVersions(currentVersion, latestVersion.value) === -1,
  )

  function applyRelease(release: LatestRelease): void {
    latestVersion.value = release.version || null
    downloadUrl.value = release.android_url || null
    minVersion.value = release.android_min_version || null
    // A fresh answer decides; a stale 426 must not keep the app locked
    // after the admin lowers or clears the minimum.
    refused.value = false
  }

  /** The backend refused this build (426 / WS close 4426). */
  function markRefused(min: string | null = null): void {
    if (min) minVersion.value = min
    refused.value = true
    // Fetch the download link for the blocking screen.
    if (!downloadUrl.value) void check()
  }

  /** Fetches the latest release. Android only; failures are silent (next trigger retries). */
  async function check(): Promise<void> {
    if (!isCapacitor() || checking.value) return
    checking.value = true
    stageFailed.value = false
    try {
      const release = await apiService.getLatestRelease()
      // Try the over-the-air bundle before deciding on the APK prompt.
      if (release.android_ota_manifest_url && release.version !== currentVersion) {
        const res = await stageOta(release.android_ota_manifest_url)
        if (res.result === "staged" && res.version) otaStore.setReady(res.version)
        // A broken download retries on the next check; the APK prompt would send
        // the user through a full reinstall for a transient error.
        if (res.result === "failed") stageFailed.value = true
      }
      applyRelease(release)
      // Below the minimum but the new bundle is here: switch to it right away.
      if (required.value && otaStore.readyVersion) void otaStore.apply(true)
    } catch (err) {
      debugLog("[AppUpdate] release check failed", err)
    } finally {
      checking.value = false
    }
  }

  /**
   * "Later" / "Download": hide the prompt for this version until the app is
   * started again. Resume and the periodic check keep it hidden.
   */
  function dismiss(): void {
    if (!latestVersion.value) return
    dismissedVersion.value = latestVersion.value
  }

  return {
    currentVersion,
    latestVersion,
    downloadUrl,
    minVersion,
    dismissedVersion,
    checking,
    required,
    updateAvailable,
    applyRelease,
    markRefused,
    check,
    dismiss,
  }
})
