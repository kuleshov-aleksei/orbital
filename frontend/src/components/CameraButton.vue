<template>
  <div class="relative inline-block">
    <!-- Camera Button -->
    <button
      type="button"
      class="orb-button control-button"
      :class="[
        sizeClasses,
        isCameraEnabled
          ? 'orb-button-primary bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent'
          : isLocked
            ? 'orb-button-secondary bg-theme-bg-tertiary text-theme-text-muted cursor-not-allowed'
            : 'orb-button-secondary bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-secondary hover:text-theme-text-primary',
      ]"
      :title="buttonTitle"
      @click="handleClick">
      <PhCamera :class="iconClasses" />
    </button>

    <!-- Lock Icon Overlay when not permitted -->
    <div
      v-if="isLocked"
      class="absolute bottom-1 right-1 bg-theme-bg-secondary rounded-full p-0.5 border border-theme-border">
      <PhLock class="w-3 h-3 text-theme-text-muted" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhCamera, PhLock } from "@phosphor-icons/vue"
import { useCallStore, useUserStore, useRoomStore, usePermissionsStore } from "@/stores"
import { Permission } from "@/types/permissions"
import { useSounds } from "@/services/sounds"

interface Props {
  modelValue: boolean
  size?: "sm" | "md" | "lg"
  corner?: "all" | "left" | "right"
}

const props = withDefaults(defineProps<Props>(), {
  size: "md",
  corner: "all",
})

const emit = defineEmits<{
  "update:modelValue": [value: boolean]
  "toggle-camera": [enabled: boolean]
  "auth-required": []
}>()

// Stores
const callStore = useCallStore()
const userStore = useUserStore()

// Sounds
const { playCameraStart, playCameraStop } = useSounds()

// Computed properties
const roomStore = useRoomStore()
const permissionsStore = usePermissionsStore()
// UI hint only: the backend LiveKit grant is what actually blocks publishing.
// Turning it off is always allowed.
const isLocked = computed(
  () =>
    !isCameraEnabled.value &&
    !permissionsStore.can(Permission.Video, { roomId: roomStore.activeRoomId }),
)

const buttonTitle = computed(() => {
  if (isLocked.value) {
    return userStore.isGuest
      ? "Login required for camera"
      : "You don't have permission to use the camera here"
  }
  return isCameraEnabled.value ? "Turn Off Camera" : "Turn On Camera"
})

// Computed v-model
const isCameraEnabled = computed({
  get: () => props.modelValue,
  set: (value) => {
    emit("update:modelValue", value)
  },
})

// Corner radius classes (for split-button look with the switch-camera button)
const cornerClasses = computed(() => {
  switch (props.corner) {
    case "left":
      return "rounded-l-lg"
    case "right":
      return "rounded-r-lg"
    default:
      return "rounded-lg"
  }
})

// Size classes based on prop
const sizeClasses = computed(() => {
  switch (props.size) {
    case "sm":
      return `w-9 h-9 ${cornerClasses.value}`
    case "lg":
      return `h-10 w-14 ${cornerClasses.value}`
    case "md":
    default:
      return "w-10 h-10 rounded-full"
  }
})

// Icon size classes
const iconClasses = computed(() => {
  switch (props.size) {
    case "sm":
      return "w-4 h-4"
    case "lg":
      return "w-5 h-5"
    case "md":
    default:
      return "w-5 h-5"
  }
})

// Handle button click
const handleClick = () => {
  // Not allowed here: guests are prompted to sign in, others just can't
  if (isLocked.value) {
    if (userStore.isGuest) {
      emit("auth-required")
    }
    return
  }

  // Toggle camera
  const newValue = !isCameraEnabled.value
  isCameraEnabled.value = newValue

  // Play sound
  if (newValue) {
    playCameraStart()
  } else {
    playCameraStop()
  }

  // Update call store
  callStore.setCameraEnabled(newValue)

  // Emit toggle event
  emit("toggle-camera", newValue)
}
</script>

<style scoped>
/* Styles removed - now uses global .control-button from style.css */
</style>
