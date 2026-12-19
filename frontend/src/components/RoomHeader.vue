<template>
  <header
    class="orb-header bg-theme-bg-secondary px-6 py-4 border-b border-theme-border overflow-hidden h-16 max-w-full">
    <div class="flex items-center justify-between">
      <div class="flex items-center">
        <!-- Back to room list button (mobile only, doesn't leave room) -->
        <button
          v-if="isMobile"
          type="button"
          data-testid="back-to-rooms"
          class="mr-4 text-theme-text-muted hover:text-theme-text-primary transition-colors duration-200"
          title="Back to room list"
          @click="$emit('show-room-list')">
          <PhArrowLeft class="w-5 h-5" />
        </button>

        <!-- Leave room button (desktop only) -->
        <button
          v-else
          type="button"
          data-testid="leave-room-header"
          class="mr-4 text-theme-text-muted hover:text-theme-text-primary transition-colors duration-200"
          @click="$emit('leave-room')">
          <PhArrowLeft class="w-5 h-5" />
        </button>

        <div v-if="!chatStore.isOpen">
          <h1 class="text-xl font-semibold text-theme-text-primary" data-testid="room-title">
            <EmojiText :text="roomName || 'Voice Room'" />
          </h1>
        </div>
      </div>

      <div class="flex items-center space-x-2">
        <!-- Slot for additional header actions (e.g., chat toggle) -->
        <slot name="actions" />

        <!-- Mobile: Users count button to toggle sidebar -->
        <button
          v-if="isMobile"
          type="button"
          class="orb-button orb-button-secondary flex items-center px-3 py-1.5 bg-theme-bg-tertiary rounded-lg hover:bg-theme-bg-primary transition-colors duration-200"
          @click="$emit('toggle-user-sidebar')">
          <PhUsers class="w-4 h-4 m-1" />
        </button>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import EmojiText from "@/components/common/EmojiText.vue"
import { PhArrowLeft, PhUsers } from "@phosphor-icons/vue"
import { useChatStore } from "@/stores"

withDefaults(defineProps<Props>(), {
  isMobile: false,
})

defineEmits<{
  "leave-room": []
  "show-room-list": []
  "toggle-user-sidebar": []
}>()

const chatStore = useChatStore()

interface Props {
  roomName: string
  isMobile?: boolean
}
</script>
