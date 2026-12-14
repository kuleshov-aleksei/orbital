<template>
  <div
    class="orb-modal-backdrop modal-overlay fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50">
    <div class="modal-content bg-theme-bg-secondary rounded-lg p-6 w-full max-w-md">
      <!-- Modal Header -->
      <div class="flex items-center justify-between mb-6">
        <h2 class="text-xl font-semibold text-theme-text-primary">Delete Room</h2>

        <button
          type="button"
          class="text-theme-text-muted hover:text-theme-text-primary transition-colors duration-200"
          @click="$emit('close')">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- Warning Message -->
      <div
        class="mb-6 p-4 bg-theme-danger-tint bg-opacity-30 border border-theme-danger-tint rounded-lg">
        <p class="text-theme-danger text-sm">
          <strong>Delete "<EmojiText :text="roomName" />"?</strong>
          {{
            userCount > 0
              ? ` This room has ${userCount} user${userCount !== 1 ? "s" : ""} in it.`
              : " This room is empty."
          }}
          This can't be undone.
        </p>
      </div>

      <form @submit.prevent="handleSubmit">
        <!-- Action Buttons -->
        <div class="flex space-x-3">
          <button
            type="button"
            class="orb-button orb-button-secondary flex-1 px-4 py-2 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded-lg transition-colors duration-200"
            @click="$emit('close')">
            Cancel
          </button>

          <button
            type="submit"
            class="orb-button orb-button-danger flex-1 px-4 py-2 bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded-lg transition-colors duration-200">
            Delete Room
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import EmojiText from "@/components/common/EmojiText.vue"
interface Props {
  roomId: string
  roomName: string
  userCount: number
}

defineProps<Props>()

const emit = defineEmits<{
  close: []
  confirm: []
}>()

const handleSubmit = () => {
  emit("confirm")
}
</script>

<style scoped>
.modal-overlay {
  backdrop-filter: blur(4px);
}
</style>
