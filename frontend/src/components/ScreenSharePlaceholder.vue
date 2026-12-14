<template>
  <div
    class="screen-stream relative bg-theme-bg-primary rounded-lg overflow-hidden border border-theme-border flex flex-col"
    :class="{ 'border-theme-accent ring-2 ring-theme-accent/50': isFocused, 'w-full h-full': fill }"
    @mouseenter="handleMouseEnter"
    @mouseleave="handleMouseLeave">
    <!-- Video Container - placeholder background -->
    <div
      class="relative flex items-center justify-center bg-black w-full h-full"
      :class="{ 'min-h-52': !fill }">
      <!-- Placeholder background pattern -->
      <div class="absolute inset-0 bg-gradient-to-br from-theme-bg-secondary to-theme-bg-primary" />

      <!-- User Info Overlay -->
      <div
        class="absolute top-0 left-0 right-0 bg-gradient-to-b from-black/70 to-transparent px-4 py-3 z-10">
        <div class="flex items-center justify-between">
          <div class="flex items-center">
            <UserAvatar class="mr-2" :user-id="userId" :size="24" :show-status="false" />

            <div>
              <div class="text-theme-text-primary font-medium text-sm">
                {{ userNickname }}
              </div>

              <div class="text-xs text-theme-text-secondary flex items-center">
                <PhMonitor class="w-3 h-3 mr-1" />
                Screen Share Available
              </div>
            </div>
          </div>

          <!-- Pending indicator -->
          <div class="flex items-center text-xs">
            <div class="w-2 h-2 rounded-full mr-1 bg-theme-warning" />

            <span class="text-theme-text-secondary">Waiting</span>
          </div>
        </div>
      </div>

      <!-- Center View Button -->
      <div class="flex flex-col items-center justify-center z-10">
        <button
          type="button"
          class="orb-button orb-button-primary px-6 py-3 bg-theme-accent hover:bg-theme-accent-hover rounded-lg text-theme-text-on-accent text-base font-medium flex items-center transition-colors shadow-lg"
          @click="$emit('subscribe')">
          <PhPlay class="w-5 h-5 mr-2" />
          View Screen Share
        </button>

        <p class="text-theme-text-muted text-sm mt-3">Click to start watching</p>
      </div>

      <!-- Controls Overlay (minimal) -->
      <div
        class="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-4 py-3 opacity-0 hover:opacity-100 transition-opacity duration-200">
        <div class="flex items-center justify-center">
          <div v-if="!isFocused && showFocusButton" class="absolute left-4">
            <button
              type="button"
              class="orb-button orb-button-secondary px-3 py-1.5 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary text-sm flex items-center transition-colors"
              @click="$emit('make-focused')">
              <PhArrowsOut class="w-4 h-4 mr-1" />
              Focus
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue"
import { PhMonitor, PhPlay, PhArrowsOut } from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"

interface Props {
  userId: string
  userNickname: string
  quality?: string
  isFocused?: boolean
  showFocusButton?: boolean
  // Fill the parent box exactly (grid layout sizes the tile)
  fill?: boolean
}

withDefaults(defineProps<Props>(), {
  quality: "adaptive",
  isFocused: false,
  showFocusButton: false,
  fill: false,
})

defineEmits<{
  subscribe: []
  "make-focused": []
}>()

const isHovered = ref(false)

const handleMouseEnter = () => {
  isHovered.value = true
}

const handleMouseLeave = () => {
  isHovered.value = false
}
</script>
