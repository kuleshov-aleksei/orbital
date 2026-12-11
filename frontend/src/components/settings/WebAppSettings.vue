<template>
  <div class="space-y-4" data-testid="web-app-settings">
    <h3
      v-if="!hideHeader"
      class="text-lg font-medium text-theme-text-primary flex items-center gap-2">
      <PhDeviceMobile class="w-5 h-5 text-theme-accent" />
      App & notifications
    </h3>

    <!-- Install -->
    <div class="bg-theme-bg-tertiary rounded-lg p-4 space-y-2">
      <h4 class="text-sm font-medium text-theme-text-primary">Install</h4>
      <p v-if="standalone" class="text-sm text-theme-text-muted" data-testid="pwa-installed">
        Orbital Lite is running as an installed app.
      </p>
      <template v-else-if="ios">
        <p class="text-sm text-theme-text-muted">
          Add Orbital Lite to your Home Screen to open it like an app and get message notifications:
          tap
          <PhExport class="inline w-4 h-4 align-text-bottom" aria-label="Share" />
          <span class="font-medium text-theme-text-secondary">Share</span>, then
          <span class="font-medium text-theme-text-secondary">Add to Home Screen</span>.
        </p>
        <p class="text-xs text-theme-text-muted">
          Voice calls only continue while the app is open on screen.
        </p>
      </template>
      <template v-else>
        <p class="text-sm text-theme-text-muted">
          Install Orbital Lite as an app: its own window, a home screen or dock icon, and an icon
          badge for unread channels.
        </p>
        <button
          v-if="canInstall"
          type="button"
          class="px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg text-sm font-medium transition-colors"
          data-testid="pwa-install"
          @click="install">
          Install app
        </button>
        <p v-else class="text-xs text-theme-text-muted">
          Use your browser's menu ("Install app" or "Add to Home screen").
        </p>
      </template>
    </div>

    <!-- Notifications -->
    <div class="bg-theme-bg-tertiary rounded-lg p-4 space-y-2">
      <div class="flex items-center justify-between gap-4">
        <div>
          <h4 id="web-push-label" class="text-sm font-medium text-theme-text-primary">
            Message notifications on this device
          </h4>
          <p class="text-xs text-theme-text-muted mt-0.5">{{ statusText }}</p>
        </div>
        <button
          v-if="status === 'on' || status === 'off'"
          type="button"
          role="switch"
          :aria-checked="status === 'on'"
          aria-labelledby="web-push-label"
          :disabled="busy"
          data-testid="web-push-toggle"
          class="relative inline-flex h-6 w-12 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-theme-accent focus:ring-offset-2 focus:ring-offset-theme-bg-primary disabled:opacity-50"
          :class="status === 'on' ? 'bg-theme-accent' : 'bg-theme-bg-hover'"
          @click="toggle">
          <span
            class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform"
            :class="status === 'on' ? 'translate-x-7' : 'translate-x-1'" />
        </button>
      </div>

      <!-- Dev builds only: the backend route exists only in development mode -->
      <div v-if="isDev && status === 'on'" class="pt-2 space-y-2" data-testid="web-push-test">
        <button
          type="button"
          class="px-3 py-1.5 bg-theme-bg-hover hover:bg-theme-bg-secondary text-theme-text-primary rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          :disabled="testing"
          @click="sendTestPush">
          {{ testing ? "Sending…" : "Send test notification" }}
        </button>
        <p v-if="testError" class="text-xs text-red-400">{{ testError }}</p>
        <ul v-if="testResults" class="space-y-1 text-xs">
          <li v-if="testResults.length === 0" class="text-theme-text-muted">
            No browser subscriptions are registered for your account.
          </li>
          <li
            v-for="r in testResults"
            :key="r.endpoint"
            class="break-words"
            :class="r.error ? 'text-red-400' : 'text-green-400'">
            {{ r.host }}{{ r.endpoint === ownEndpoint ? " (this device)" : "" }}:
            {{ r.error || "accepted" }}
          </li>
        </ul>
      </div>
    </div>

    <!-- Update -->
    <div
      v-if="updateAvailable"
      class="bg-theme-bg-tertiary rounded-lg p-4 flex items-center justify-between gap-4">
      <div>
        <h4 class="text-sm font-medium text-theme-text-primary">Update available</h4>
        <p class="text-xs text-theme-text-muted mt-0.5">
          Reload to use the new version. A voice call in progress will end.
        </p>
      </div>
      <button
        type="button"
        class="px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg text-sm font-medium transition-colors flex-shrink-0"
        @click="applyUpdate">
        Reload
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { PhDeviceMobile, PhExport } from "@phosphor-icons/vue"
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

withDefaults(defineProps<{ hideHeader?: boolean }>(), { hideHeader: false })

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
