<template>
  <div>
    <SettingsSection
      id="logs"
      title="Logs"
      description="For troubleshooting. Errors always go to the console, whatever these say.">
      <SettingRow
        v-slot="{ labelId }"
        label="Debug logs"
        description="Show verbose LiveKit and WebSocket logs in the browser console. Useful for troubleshooting connection issues."
        setting="debug-logs">
        <ToggleSwitch
          :model-value="debugLogsEnabled"
          :labelledby="labelId"
          data-testid="debug-logs-toggle"
          @update:model-value="debugStore.toggleDebugLogs" />
      </SettingRow>

      <SettingRow
        label="Send logs"
        description="Upload your recent logs so an administrator can look into a problem. Only administrators can read them."
        setting="send-logs">
        <SettingsButton :disabled="sendingLogs" @click="sendLogs">
          <PhPaperPlaneTilt class="w-4 h-4" />
          {{ sendingLogs ? "Sending…" : "Send logs" }}
        </SettingsButton>
        <template v-if="sendLogsStatus" #description>
          Upload your recent logs so an administrator can look into a problem. Only administrators
          can read them.
          <span
            class="mt-1 block font-medium"
            :class="sendLogsSuccess ? 'text-theme-success' : 'text-theme-danger'"
            role="status">
            {{ sendLogsStatus }}
          </span>
        </template>
      </SettingRow>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue"
import { useDebugSettingsStore } from "@/stores/debugSettings"
import { useUserStore } from "@/stores/user"
import { apiService } from "@/services/api"
import { getLogBuffer } from "@/utils/debug"
import { buildLogReport } from "@/services/systemInfo"
import { PhPaperPlaneTilt } from "@phosphor-icons/vue"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"

declare const __APP_VERSION__: string

const debugStore = useDebugSettingsStore()
const userStore = useUserStore()

const debugLogsEnabled = computed(() => debugStore.isDebugLogsEnabled)

const appVersion = __APP_VERSION__

const sendingLogs = ref(false)
const sendLogsStatus = ref("")
const sendLogsSuccess = ref(false)

async function sendLogs() {
  if (!userStore.currentUser) {
    sendLogsStatus.value = "You must be logged in to send logs"
    sendLogsSuccess.value = false
    return
  }

  sendingLogs.value = true
  sendLogsStatus.value = ""

  try {
    const logMessages = getLogBuffer()
    if (logMessages.length === 0) {
      sendLogsStatus.value = "No logs to send"
      sendLogsSuccess.value = false
      return
    }

    const { logs, system_info } = await buildLogReport()
    await apiService.sendLogs(
      userStore.currentUser.id,
      userStore.currentUser.nickname,
      appVersion,
      logs,
      system_info,
    )
    sendLogsStatus.value = "Logs sent successfully!"
    sendLogsSuccess.value = true
  } catch (error) {
    console.error("Failed to send logs:", error)
    sendLogsStatus.value = "Failed to send logs"
    sendLogsSuccess.value = false
  } finally {
    sendingLogs.value = false
  }
}
</script>
