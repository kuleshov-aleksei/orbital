<template>
  <div class="fixed inset-0 z-[100] flex items-center justify-center bg-[#1a1a1a]">
    <div class="w-full max-w-md px-6">
      <div class="flex flex-col items-center">
        <img v-show="isAnimating" :src="updateAnimationUrl" alt="" class="w-80 h-auto mb-8" />

        <h2 class="text-2xl font-bold text-theme-text-primary mb-2">Updating Orbital</h2>
        <p class="text-theme-text-muted text-center mb-8">
          {{ statusText }}
        </p>

        <div v-if="showProgress" class="w-full mb-8">
          <div class="h-2 bg-theme-bg-tertiary rounded-full overflow-hidden mb-2">
            <div
              class="h-full bg-theme-accent transition-all duration-300 ease-out rounded-full"
              :style="{ width: `${updateProgress.percent}%` }"></div>
          </div>
          <div class="flex justify-between text-sm text-theme-text-muted">
            <span>{{ Math.round(updateProgress.percent) }}%</span>
            <span
              >{{ formatBytes(updateProgress.transferred) }} /
              {{ formatBytes(updateProgress.total) }}</span
            >
          </div>
        </div>

        <div
          v-if="updateError"
          class="w-full mb-8 p-4 bg-theme-danger-tint/30 border border-theme-danger-tint rounded-lg">
          <p class="text-theme-danger text-center text-sm">{{ updateError }}</p>
        </div>

        <div v-if="updateState === 'ready'" class="flex gap-3 w-full">
          <button
            type="button"
            class="orb-button orb-button-primary flex-1 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent font-semibold py-3 px-6 rounded-lg transition-colors"
            @click="install">
            Install & Restart
          </button>
        </div>

        <button
          v-if="updateState === 'error'"
          type="button"
          class="orb-button orb-button-primary w-full bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent font-semibold py-3 px-6 rounded-lg transition-colors"
          @click="$emit('retry')">
          Try Again
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { installUpdate } from "@/services/electron"
import updateAnimationUrl from "@/assets/update-animation.gif"

interface UpdateProgress {
  percent: number
  transferred: number
  total: number
}

interface Props {
  updateState: string
  updateError: string | null
  updateProgress: UpdateProgress
}

const props = defineProps<Props>()

defineEmits<{
  retry: []
}>()

const isAnimating = computed(() => {
  return (
    props.updateState === "checking" ||
    props.updateState === "available" ||
    props.updateState === "downloading" ||
    props.updateState === "installing"
  )
})

const showProgress = computed(() => {
  return props.updateState === "downloading"
})

const statusText = computed(() => {
  switch (props.updateState) {
    case "idle":
      return ""
    case "checking":
      return "Checking for updates..."
    case "available":
      return "Preparing download..."
    case "downloading":
      return "Downloading update..."
    case "ready":
      return "Update ready to install"
    case "installing":
      return "Restarting to finish the update..."
    case "error":
      return "An error occurred"
    case "not-available":
      return "No updates available"
    default:
      return ""
  }
})

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B"
  const k = 1024
  const sizes = ["B", "KB", "MB", "GB"]
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}

function install() {
  installUpdate()
}
</script>
