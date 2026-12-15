<template>
  <div
    class="orb-user-panel user-control-panel flex flex-col min-h-[var(--orb-dock-height)] transition-all duration-200 bg-theme-bg-secondary border-t border-theme-border">
    <!-- Expanded Panel - Only Visible When In Call (appears above base panel) -->
    <div v-if="isInCall" class="border-b border-theme-border p-3">
      <div class="flex items-center justify-between">
        <!-- Room Info -->
        <div class="flex items-center min-w-0 flex-1">
          <div class="w-2 h-2 rounded-full mr-2 flex-shrink-0" :class="connectionStatusColor"></div>

          <div class="min-w-0">
            <div class="text-sm font-medium text-theme-text-primary truncate">
              <EmojiText :text="roomName" />
            </div>

            <div class="text-xs text-theme-text-muted">
              {{ connectionStatusText }} • {{ ping }}ms
            </div>
          </div>
        </div>

        <!-- Call Control Buttons -->
        <div class="flex items-center space-x-2 ml-3">
          <!-- Screen Share Toggle - Hidden on mobile browsers and in spatial rooms -->
          <ScreenShareButton
            v-if="!isSpatialRoom"
            v-model="localScreenSharing"
            size="sm"
            @start-screen-share="$emit('start-screen-share')"
            @auth-required="$emit('auth-required')" />

          <!-- Stop Watching -->
          <button
            v-if="callStore.watchingUserIds.size > 0"
            type="button"
            class="orb-button orb-button-warning control-button h-9 w-12 rounded-lg bg-theme-warning-fill hover:bg-theme-warning-fill-hover text-theme-text-on-fill"
            title="Stop watching"
            @click="callStore.triggerStopWatching()">
            <PhImageBroken class="w-5 h-5" />
          </button>

          <!-- Leave Room Button -->
          <button
            v-else
            type="button"
            class="orb-button orb-button-danger control-button h-9 w-12 rounded-lg bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill"
            title="Leave Room"
            @click="leaveRoom">
            <PhSignOut class="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>

    <!-- Base Panel - Always Visible. It fills the dock height (centred), so
         the composer's row next to it ends on the same lines. -->
    <div class="flex-1 flex items-center p-3">
      <div class="flex-1 min-w-0 flex items-center justify-between">
        <!-- User Info -->
        <div class="flex items-center flex-1 min-w-0">
          <UserAvatar :user-id="userId" status="online" :size="36" class="mr-3 flex-shrink-0" />

          <div class="min-w-0">
            <div
              class="font-medium text-sm text-theme-text-primary truncate"
              :style="permissionsStore.nameStyleOf(userId)">
              {{ userStore.nickname }}
            </div>

            <div class="text-xs text-theme-text-muted">
              {{ statusText }}
            </div>
          </div>
        </div>

        <!-- Control Buttons -->
        <div class="flex items-center space-x-2 ml-2">
          <!-- Mute + Deafen split button -->
          <div class="flex items-center">
            <MicMuteButton v-model="localMuted" size="sm" corner="left" />
            <AudioDeafenButton v-model="localDeafened" size="sm" corner="right" />
          </div>

          <!-- Settings Button -->
          <button
            type="button"
            class="orb-button orb-button-secondary control-button h-8 w-10 rounded-lg bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-secondary hover:text-theme-text-primary"
            title="Settings"
            @click="openSettings">
            <PhGearSix class="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import EmojiText from "@/components/common/EmojiText.vue"
import { computed } from "vue"
import UserAvatar from "@/components/UserAvatar.vue"
import MicMuteButton from "@/components/MicMuteButton.vue"
import AudioDeafenButton from "@/components/AudioDeafenButton.vue"
import ScreenShareButton from "@/components/ScreenShareButton.vue"
import {
  useModalStore,
  useUserStore,
  useCallStore,
  useRoomStore,
  usePermissionsStore,
} from "@/stores"
import { PhSignOut, PhGearSix, PhImageBroken } from "@phosphor-icons/vue"

interface Props {
  userId: string
  isInCall: boolean
  roomName?: string
  ping?: number
  connectionQuality?: "sub-wave" | "excellent" | "good" | "fair" | "poor"
  isReconnecting?: boolean
  modelValueMuted?: boolean
  modelValueDeafened?: boolean
  modelValueScreenSharing?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  roomName: "",
  ping: 0,
  connectionQuality: "excellent",
  isReconnecting: false,
  modelValueMuted: false,
  modelValueDeafened: false,
  modelValueScreenSharing: false,
})

const emit = defineEmits<{
  "update:modelValueMuted": [value: boolean]
  "update:modelValueDeafened": [value: boolean]
  "update:modelValueScreenSharing": [value: boolean]
  "start-screen-share": []
  "auth-required": []
  "leave-room": []
  "open-settings": []
}>()

// Stores
const modalStore = useModalStore()
const userStore = useUserStore()
const callStore = useCallStore()
const roomStore = useRoomStore()
const permissionsStore = usePermissionsStore()

// Computed properties for v-model support - parent controls all state
const localMuted = computed({
  get: () => props.modelValueMuted,
  set: (value) => emit("update:modelValueMuted", value),
})

const localDeafened = computed({
  get: () => props.modelValueDeafened,
  set: (value) => emit("update:modelValueDeafened", value),
})

const localScreenSharing = computed({
  get: () => props.modelValueScreenSharing,
  set: (value) => emit("update:modelValueScreenSharing", value),
})

// Whether room is spatial (hide screenshare)
const isSpatialRoom = computed(() => roomStore.activeRoom?.type === "spatial_audio")

// Status text
const statusText = computed(() => {
  if (localDeafened.value) return "Deafened"
  if (localMuted.value) return "Muted"
  return "Online"
})

// Connection status
const connectionStatusText = computed(() => {
  if (props.isReconnecting) return "Reconnecting…"
  switch (props.connectionQuality) {
    case "excellent":
      return "Excellent"
    case "good":
      return "Good"
    case "fair":
      return "Fair"
    case "poor":
      return "Poor"
    case "sub-wave":
      return "Sub-Wave"
    default:
      return "Connected"
  }
})

const connectionStatusColor = computed(() => {
  if (props.isReconnecting) return "bg-theme-warning animate-pulse"
  switch (props.connectionQuality) {
    case "excellent":
      return "bg-theme-success"
    case "good":
      return "bg-theme-success-fill"
    case "fair":
      return "bg-theme-warning"
    case "poor":
      return "bg-theme-danger"
    case "sub-wave":
      return "bg-theme-accent"
    default:
      return "bg-theme-success"
  }
})

// Methods
const leaveRoom = () => {
  emit("leave-room")
}

const openSettings = () => {
  modalStore.openUserSettingsModal()
  emit("open-settings")
}
</script>
