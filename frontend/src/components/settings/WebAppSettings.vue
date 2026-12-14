<template>
  <div data-testid="web-app-settings">
    <SettingsSection id="install" title="Install">
      <div class="space-y-3 py-3">
        <p v-if="standalone" class="text-sm text-theme-text-secondary" data-testid="pwa-installed">
          Orbital Lite is running as an installed app.
        </p>
        <template v-else-if="ios">
          <p class="text-sm text-theme-text-secondary">
            Add Orbital Lite to your Home Screen to open it like an app and get message
            notifications: tap
            <PhExport class="inline w-4 h-4 align-text-bottom" aria-label="Share" />
            <span class="font-medium text-theme-text-primary">Share</span>, then
            <span class="font-medium text-theme-text-primary">Add to Home Screen</span>.
          </p>
          <p class="text-[13px] text-theme-text-muted">
            Voice calls only continue while the app is open on screen.
          </p>
        </template>
        <SettingRow
          v-else
          label="Install Orbital Lite"
          description="Its own window, a home screen or dock icon, and an icon badge for unread channels."
          setting="install">
          <SettingsButton
            v-if="canInstall"
            variant="primary"
            data-testid="pwa-install"
            @click="install">
            <PhDownloadSimple class="w-4 h-4" />
            Install app
          </SettingsButton>
          <span v-else class="block max-w-48 text-right text-xs text-theme-text-muted">
            Use your browser's menu ("Install app" or "Add to Home screen").
          </span>
        </SettingRow>
      </div>
    </SettingsSection>

    <SettingsSection id="push" title="Notifications">
      <SettingRow
        id="web-push-label"
        label="Message notifications on this device"
        :description="statusText"
        setting="push">
        <ToggleSwitch
          v-if="status === 'on' || status === 'off'"
          :model-value="status === 'on'"
          labelledby="web-push-label"
          :disabled="busy"
          data-testid="web-push-toggle"
          @update:model-value="toggle" />
      </SettingRow>

      <!-- Dev builds only: the backend route exists only in development mode -->
      <div v-if="isDev && status === 'on'" class="py-3 space-y-2" data-testid="web-push-test">
        <SettingsButton :disabled="testing" @click="sendTestPush">
          {{ testing ? "Sending…" : "Send test notification" }}
        </SettingsButton>
        <p v-if="testError" class="text-xs text-theme-danger">{{ testError }}</p>
        <ul v-if="testResults" class="space-y-1 text-xs">
          <li v-if="testResults.length === 0" class="text-theme-text-muted">
            No browser subscriptions are registered for your account.
          </li>
          <li
            v-for="r in testResults"
            :key="r.endpoint"
            class="break-words"
            :class="r.error ? 'text-theme-danger' : 'text-theme-success'">
            {{ r.host }}{{ r.endpoint === ownEndpoint ? " (this device)" : "" }}:
            {{ r.error || "accepted" }}
          </li>
        </ul>
      </div>
    </SettingsSection>

    <SettingsSection v-if="updateAvailable" id="updates" title="Updates">
      <SettingRow
        label="Update available"
        description="Reload to use the new version. A voice call in progress will end.">
        <SettingsButton variant="primary" @click="applyUpdate">Reload</SettingsButton>
      </SettingRow>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { PhDownloadSimple, PhExport } from "@phosphor-icons/vue"
import {
  applyUpdate,
  canInstall,
  isIOS,
  promptInstall,
  standalone,
  updateAvailable,
} from "@/services/pwa"
import { apiService, type WebPushTestResult } from "@/services/api"
import {
  currentWebPushEndpoint,
  disableWebPush,
  enableWebPush,
  refreshWebPushStatus,
  webPushStatus as status,
} from "@/services/webPush"
import { useConfigStore } from "@/stores/config"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"

const configStore = useConfigStore()
const ios = isIOS()
const busy = ref(false)

const statusText = computed(() => {
  switch (status.value) {
    case "on":
      return "You get a notification for new messages while Orbital is closed or in the background."
    case "off":
      return "Get a notification for new messages while Orbital is closed or in the background."
    case "install":
      return "On iPhone and iPad, add Orbital to your Home Screen first, then turn this on there."
    case "denied":
      return "Notifications are blocked for this site. Allow them in your browser or system settings."
    case "unavailable":
      return "This server doesn't send browser notifications."
    case "dev-off":
      return "Push is off on this dev server: restart it with VITE_PWA_DEV=true make dev."
    default:
      return "This browser doesn't support push notifications."
  }
})

async function toggle() {
  busy.value = true
  try {
    if (status.value === "on") await disableWebPush(configStore.webPushKey)
    else await enableWebPush(configStore.webPushKey)
  } finally {
    busy.value = false
  }
}

// Dev-only test push (POST /api/push/test).
const isDev = import.meta.env.DEV
const testing = ref(false)
const testResults = ref<WebPushTestResult[] | null>(null)
const testError = ref("")
const ownEndpoint = ref<string | null>(null)

async function sendTestPush() {
  testing.value = true
  testError.value = ""
  try {
    ownEndpoint.value = await currentWebPushEndpoint()
    testResults.value = await apiService.testWebPush()
  } catch (error) {
    testResults.value = null
    testError.value = error instanceof Error ? error.message : String(error)
  } finally {
    testing.value = false
  }
}

async function install() {
  await promptInstall()
}

onMounted(() => void refreshWebPushStatus(configStore.webPushKey))
</script>
