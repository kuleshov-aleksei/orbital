<template>
  <div class="py-3">
    <div
      class="flex flex-col gap-3 rounded-lg border border-theme-border bg-theme-bg-secondary/60 p-3 sm:flex-row sm:items-center">
      <SettingsButton
        :variant="isActive ? 'secondary' : 'primary'"
        :disabled="isStarting"
        class="sm:w-36"
        data-testid="settings-mic-test"
        @click="isActive ? stop() : start()">
        <PhStop v-if="isActive" class="h-4 w-4" weight="fill" />
        <PhMicrophone v-else class="h-4 w-4" />
        {{ isActive ? "Stop testing" : isStarting ? "Starting…" : "Let's check" }}
      </SettingsButton>

      <div class="min-w-0 flex-1">
        <div
          class="flex h-6 items-center gap-[3px]"
          role="meter"
          aria-label="Microphone level"
          :aria-valuenow="levelPercent"
          aria-valuemin="0"
          aria-valuemax="100">
          <span
            v-for="i in SEGMENTS"
            :key="i"
            class="h-full flex-1 rounded-sm transition-colors duration-75"
            :class="segmentClass(i)" />
        </div>
        <p
          class="mt-1.5 text-xs"
          :class="error ? 'text-theme-danger' : 'text-theme-text-muted'"
          aria-live="polite">
          {{ statusText }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, toRef, watch } from "vue"
import { PhMicrophone, PhStop } from "@phosphor-icons/vue"
import { useAudioSettingsStore } from "@/stores"
import { useMicTest } from "@/composables/useMicTest"
import SettingsButton from "./ui/SettingsButton.vue"

const props = defineProps<{ deviceId: string }>()

const SEGMENTS = 32

const audioStore = useAudioSettingsStore()
const { isActive, isStarting, error, levelPercent, isHearing, start, stop, restartIfActive } =
  useMicTest(toRef(props, "deviceId"))

const statusText = computed(() => {
  if (error.value) return error.value
  if (!isActive.value) return "Hear nothing in calls? Start a test and say something."
  return isHearing.value ? "Sounding good!" : "Say something…"
})

function segmentClass(i: number): string {
  const lit = (i / SEGMENTS) * 100 <= levelPercent.value
  if (!lit) return "bg-theme-bg-hover"
  return isHearing.value ? "bg-theme-success-fill" : "bg-theme-text-muted"
}

// Re-open the mic so the test reflects the chosen device and processing.
watch(
  () => [props.deviceId, JSON.stringify(audioStore.audioConstraints)],
  () => restartIfActive(),
)
</script>
