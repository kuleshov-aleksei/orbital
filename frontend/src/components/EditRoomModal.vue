<template>
  <div
    class="orb-modal-backdrop modal-overlay fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50">
    <div class="modal-content bg-theme-bg-secondary rounded-lg p-6 w-full max-w-md">
      <!-- Modal Header -->
      <div class="flex items-center justify-between mb-6">
        <h2 class="text-xl font-semibold text-theme-text-primary">{{ title }}</h2>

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

      <!-- Form -->
      <form @submit.prevent="handleSubmit">
        <!-- Room Name -->
        <div class="mb-6">
          <label for="roomName" class="block text-sm font-medium text-theme-text-secondary mb-2">
            Room Name
          </label>

          <EmojiTextInput
            id="roomName"
            v-model="roomName"
            allow-custom
            required
            placeholder="Enter room name"
            data-testid="edit-room-name-input"
            input-class="w-full px-3 py-2 bg-theme-bg-tertiary border border-theme-border rounded-lg text-theme-text-primary placeholder-theme-text-muted focus:outline-none focus:border-theme-accent focus:ring-1 focus:ring-theme-accent" />

          <div class="flex justify-between mt-1">
            <p v-if="roomNameError" class="text-theme-danger text-sm">
              {{ roomNameError }}
            </p>

            <p class="text-theme-text-faint text-xs">{{ roomNameCharCount }}/100 characters</p>
          </div>
        </div>

        <!-- Max Users (not for text channels) -->
        <div v-if="initialType !== 'text'" class="mb-6">
          <label for="maxUsers" class="block text-sm font-medium text-theme-text-secondary mb-2">
            Maximum Users ({{ configStore.minUsers }} - {{ configStore.maxUsers }})
          </label>

          <input
            id="maxUsers"
            v-model.number="maxUsers"
            type="number"
            required
            :min="configStore.minUsers"
            :max="configStore.maxUsers"
            class="orb-input w-full px-3 py-2 bg-theme-bg-tertiary border border-theme-border rounded-lg text-theme-text-primary placeholder-theme-text-muted focus:outline-none focus:border-theme-accent focus:ring-1 focus:ring-theme-accent" />

          <p v-if="maxUsersError" class="text-theme-danger text-sm mt-1">
            {{ maxUsersError }}
          </p>
        </div>

        <!-- World Type (only for spatial rooms) -->
        <div v-if="roomType === 'spatial_audio'" class="mb-6">
          <label for="roomWorld" class="block text-sm font-medium text-theme-text-secondary mb-2">
            World Type
          </label>

          <select
            id="roomWorld"
            v-model="roomWorld"
            class="orb-input w-full px-3 py-2 bg-theme-bg-tertiary border border-theme-border rounded-lg text-theme-text-primary focus:outline-none focus:border-theme-accent focus:ring-1 focus:ring-theme-accent">
            <option v-for="world in availableWorlds" :key="world.id" :value="world.id">
              {{ world.label }}
            </option>
          </select>
        </div>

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
            class="orb-button orb-button-primary flex-1 px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg transition-colors duration-200"
            :disabled="!isValid">
            Save Changes
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue"
import EmojiTextInput from "@/components/common/EmojiTextInput.vue"
import { emojiTextLength } from "@/services/emoji"
import { useConfigStore } from "@/stores"
import { AVAILABLE_WORLDS } from "@/config/worlds"

interface Props {
  title: string
  initialName?: string
  initialMaxUsers?: number
  initialType?: string
  initialWorld?: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  submit: [name: string, maxUsers: number, world: string]
}>()

const configStore = useConfigStore()

// Form data
const roomName = ref("")
const maxUsers = ref(10)
const roomType = ref("voice")
const roomWorld = ref(AVAILABLE_WORLDS[0]?.id ?? "default")

const availableWorlds = computed(() => AVAILABLE_WORLDS)

onMounted(() => {
  roomName.value = props.initialName ?? ""
  maxUsers.value = props.initialMaxUsers ?? configStore.defaultMaxUsers
  roomType.value = props.initialType ?? "voice"
  roomWorld.value = props.initialWorld ?? AVAILABLE_WORLDS[0]?.id ?? "default"
})

// Character count
const roomNameCharCount = computed(() => {
  // Count actual Unicode characters (a custom emoji counts as one), not bytes
  return emojiTextLength(roomName.value)
})

// Validation errors
const roomNameError = computed(() => {
  const trimmed = roomName.value.trim()
  if (!trimmed) {
    return "Room name is required"
  }
  if (roomNameCharCount.value > 100) {
    return "Room name is too long (max 100 characters)"
  }
  return ""
})

const maxUsersError = computed(() => {
  if (maxUsers.value < configStore.minUsers || maxUsers.value > configStore.maxUsers) {
    return `Max users must be between ${configStore.minUsers} and ${configStore.maxUsers}`
  }
  return ""
})

const isValid = computed(() => {
  const trimmed = roomName.value.trim()
  return (
    trimmed &&
    roomNameCharCount.value <= 100 &&
    maxUsers.value >= configStore.minUsers &&
    maxUsers.value <= configStore.maxUsers
  )
})

const handleSubmit = () => {
  if (!isValid.value) {
    return
  }

  emit("submit", roomName.value.trim(), maxUsers.value, roomWorld.value)
}
</script>

<style scoped>
.modal-overlay {
  backdrop-filter: blur(4px);
}
</style>
