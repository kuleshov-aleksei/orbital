<template>
  <div
    class="screen-stream relative bg-theme-bg-primary rounded-lg overflow-hidden border border-theme-border flex flex-col"
    :class="{ 'w-full h-full': fill }"
    @mouseenter="handleMouseEnter"
    @mouseleave="handleMouseLeave">
    <!-- Video Container - placeholder background -->
    <div
      class="relative flex items-center justify-center bg-black w-full h-full"
      :class="{ 'min-h-52': !fill }">
      <!-- Placeholder background pattern -->
      <div class="absolute inset-0 bg-gradient-to-br from-theme-bg-secondary to-theme-bg-primary" />

      <!-- Thumbnail in the call strip: name and a small Watch button -->
      <template v-if="thumb">
        <div
          class="absolute top-0 left-0 right-0 bg-gradient-to-b from-black/70 to-transparent px-2 py-1 flex items-center gap-1 min-w-0 z-10">
          <PhMonitor class="w-3 h-3 flex-shrink-0 text-theme-text-secondary" />
          <span class="text-theme-text-primary text-xs font-medium truncate">{{
            userNickname
          }}</span>
        </div>
        <button
          type="button"
          class="orb-button orb-button-primary relative z-10 mt-3 px-2 py-1 bg-theme-accent hover:bg-theme-accent-hover rounded-md text-theme-text-on-accent text-xs font-medium flex items-center"
          @click="$emit('subscribe')">
          <PhPlay class="w-3 h-3 mr-1" />
          Watch
        </button>
      </template>

      <!-- User Info Overlay -->
      <div
        v-if="!thumb"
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
      <div v-if="!thumb" class="flex flex-col items-center justify-center z-10">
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
        v-if="focusAction && !thumb"
        class="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-4 py-3 opacity-0 hover:opacity-100 transition-opacity duration-200">
        <div class="flex items-center">
          <button
            type="button"
            class="orb-button orb-button-secondary px-3 py-1.5 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary text-sm flex items-center transition-colors"
            :title="focusAction === 'focus' ? 'Focus this stream' : 'Back to all streams (Esc)'"
            @click="$emit('toggle-focus')">
            <PhCornersOut v-if="focusAction === 'focus'" class="w-4 h-4 mr-1" />
            <PhCornersIn v-else class="w-4 h-4 mr-1" />
            {{ focusAction === "focus" ? "Focus" : "Exit focus" }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue"
import { PhMonitor, PhPlay, PhCornersIn, PhCornersOut } from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"

interface Props {
  userId: string
  userNickname: string
  quality?: string
  // Focus button: focus this tile, or leave focus (null: no button)
  focusAction?: "focus" | "unfocus" | null
  // Small thumbnail in the call strip
  thumb?: boolean
  // Fill the parent box exactly (grid layout sizes the tile)
  fill?: boolean
}

withDefaults(defineProps<Props>(), {
  quality: "adaptive",
  focusAction: null,
  thumb: false,
  fill: false,
})

defineEmits<{
  subscribe: []
  "toggle-focus": []
}>()

const isHovered = ref(false)

const handleMouseEnter = () => {
  isHovered.value = true
}

const handleMouseLeave = () => {
  isHovered.value = false
}
</script>
