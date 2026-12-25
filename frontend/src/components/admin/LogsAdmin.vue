<template>
  <div>
    <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
      <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between">
        <h2 class="text-lg font-semibold text-theme-text-primary">Debug Logs</h2>

        <div class="flex items-center gap-4">
          <span class="text-sm text-theme-text-muted">{{ logs.length }} logs</span>

          <button
            type="button"
            class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
            :disabled="loadingLogs"
            @click="loadLogs">
            <span v-if="loadingLogs">Loading...</span>
            <span v-else>Refresh</span>
          </button>
        </div>
      </div>

      <div class="divide-y divide-theme-border-subtle">
        <div
          v-for="log in logs"
          :key="log.id"
          class="p-4 flex items-center justify-between hover:bg-theme-bg-tertiary/50 transition-colors">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-medium text-theme-text-primary">{{ log.username }}</span>

              <span class="text-xs px-2 py-0.5 bg-theme-bg-hover text-theme-text-secondary rounded">
                ID: {{ log.user_id.slice(0, 8) }}...
              </span>

              <span
                v-if="log.version"
                class="text-xs px-2 py-0.5 bg-theme-accent/20 text-theme-text-link rounded">
                {{ log.version }}
              </span>
            </div>

            <div class="text-sm text-theme-text-muted">
              {{ formatDate(log.created_at) }} • {{ log.log_filename }}
            </div>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="orb-button orb-button-primary px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded transition-colors"
              @click="viewLog(log.id)">
              View
            </button>

            <button
              type="button"
              class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
              @click="downloadLog(log)">
              Download
            </button>

            <button
              type="button"
              class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
              :disabled="deletingLogId === log.id"
              @click="confirmDeleteLog(log.id)">
              <span v-if="deletingLogId === log.id">Deleting...</span>
              <span v-else>Delete</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-if="logs.length === 0 && !loadingLogs" class="p-8 text-center">
        <PhFileText class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />

        <p class="text-theme-text-muted">No debug logs found</p>
      </div>
    </div>

    <!-- View Log Modal -->
    <div
      v-if="showLogModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      @click.self="showLogModal = false">
      <div
        class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-6 max-w-4xl w-full mx-4 max-h-[80vh] flex flex-col">
        <div class="flex items-center justify-between mb-4">
          <div>
            <h3 class="text-lg font-semibold text-theme-text-primary">Debug Log</h3>
            <p class="text-sm text-theme-text-muted">
              {{ selectedLog?.username }} ({{ selectedLog?.user_id }}) •
              {{ formatDate(selectedLog?.created_at || "") }}
            </p>
          </div>

          <button
            type="button"
            class="text-theme-text-muted hover:text-theme-text-primary"
            @click="showLogModal = false">
            <PhX class="w-6 h-6" />
          </button>
        </div>

        <div class="flex-1 overflow-auto bg-theme-bg-primary rounded p-4">
          <pre class="text-sm text-theme-success font-mono whitespace-pre-wrap">{{
            logContent
          }}</pre>
        </div>
      </div>
    </div>

    <!-- Delete Log Confirmation Modal -->
    <div
      v-if="showDeleteLogModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      @click.self="showDeleteLogModal = false">
      <div
        class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-6 max-w-md w-full mx-4">
        <h3 class="text-lg font-semibold text-theme-text-primary mb-4">Delete Log</h3>

        <p class="text-theme-text-secondary mb-6">
          Are you sure you want to delete this debug log? This action cannot be undone.
        </p>

        <div class="flex justify-end gap-3">
          <button
            type="button"
            class="orb-button orb-button-secondary px-4 py-2 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
            @click="showDeleteLogModal = false">
            Cancel
          </button>

          <button
            type="button"
            class="orb-button orb-button-danger px-4 py-2 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
            @click="deleteLog">
            Delete
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue"
import { PhFileText, PhX } from "@phosphor-icons/vue"
import { superadminApi } from "@/services/superadminApi"
import { formatDate } from "@/components/admin/format"
import type { DebugLog } from "@/types"

/** Superadmin console → Debug logs: logs users chose to send. */
const logs = ref<DebugLog[]>([])
const loadingLogs = ref(false)
const deletingLogId = ref<number | null>(null)
const showLogModal = ref(false)
const selectedLog = ref<DebugLog | null>(null)
const logContent = ref("")
const showDeleteLogModal = ref(false)
const logToDelete = ref<number | null>(null)

const loadLogs = async () => {
  loadingLogs.value = true
  try {
    const response = await superadminApi.getLogs()
    logs.value = response
  } catch (error) {
    console.error("Failed to load logs:", error)
  } finally {
    loadingLogs.value = false
  }
}

const viewLog = async (logId: number) => {
  try {
    const response = await superadminApi.getLog(logId)
    selectedLog.value = response.log
    logContent.value = response.content
    showLogModal.value = true
  } catch (error) {
    console.error("Failed to load log:", error)
  }
}

const downloadLog = async (log: DebugLog) => {
  try {
    const response = await superadminApi.getLog(log.id)
    const blob = new Blob([response.content], { type: "text/plain" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = response.log.log_filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  } catch (error) {
    console.error("Failed to download log:", error)
  }
}

const confirmDeleteLog = (logId: number) => {
  logToDelete.value = logId
  showDeleteLogModal.value = true
}

const deleteLog = async () => {
  if (!logToDelete.value) return

  deletingLogId.value = logToDelete.value
  showDeleteLogModal.value = false

  try {
    await superadminApi.deleteLog(logToDelete.value)
    await loadLogs()
  } catch (error) {
    console.error("Failed to delete log:", error)
  } finally {
    deletingLogId.value = null
    logToDelete.value = null
  }
}

onMounted(loadLogs)
</script>
