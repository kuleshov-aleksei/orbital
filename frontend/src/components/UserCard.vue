<template>
  <div
    class="orb-member user-card flex items-center px-3 py-2 rounded-lg hover:bg-theme-bg-hover transition-colors duration-200 cursor-pointer group relative"
    :data-testid="`user-card-${user.id}`"
    role="button"
    tabindex="0"
    @click="openProfile"
    @keydown.enter.prevent="openProfile"
    @keydown.space.prevent="openProfile"
    @contextmenu="showContextMenu">
    <!-- User Avatar -->
    <UserAvatar
      :user-id="user.id"
      :nickname="user.nickname"
      :avatar-url="user.avatar_url"
      :status="userStatus"
      :size="32"
      :grayscale="!user.is_online"
      class="mr-3" />

    <!-- User Info -->
    <div class="flex-1 min-w-0">
      <div class="flex items-center gap-1 min-w-0">
        <span
          class="font-medium text-sm truncate"
          :class="[
            user.is_online ? 'text-theme-text-primary' : 'text-theme-text-muted',
            { 'opacity-60': !user.is_online && nameStyle },
          ]"
          :style="nameStyle">
          {{ usersStore.nameOf(user.id, user.nickname) }}
        </span>
        <span
          v-if="user.is_online && user.mobile"
          class="shrink-0 text-theme-text-muted"
          title="On mobile"
          aria-label="On mobile"
          :data-testid="`user-mobile-icon-${user.id}`">
          <PhDeviceMobile class="w-3.5 h-3.5" weight="bold" />
        </span>
        <BotBadge :user-id="user.id" />
        <UserBadges :user-id="user.id" :size="15" featured />
      </div>

      <div class="text-xs text-theme-text-muted truncate">
        <span v-if="user.is_speaking" class="text-theme-speaking">Speaking...</span>

        <span v-else-if="user.is_deafened" class="text-theme-danger">Deafened</span>

        <span v-else-if="user.is_muted" class="text-theme-danger">Muted</span>

        <span
          v-else-if="user.custom_status || user.custom_status_emoji"
          :title="user.custom_status">
          <EmojiGlyph
            v-if="user.custom_status_emoji"
            :emoji-ref="user.custom_status_emoji"
            pausable
            :size="12"
            class="mr-0.5" />{{ user.custom_status }}
        </span>

        <span v-else-if="user.status === 'away'">Away</span>

        <span v-else-if="user.status === 'dnd'">Do Not Disturb</span>

        <span v-else-if="user.is_online === false">Offline</span>

        <span v-else>Online</span>
      </div>
    </div>

    <!-- Action Icons -->
    <div
      class="ml-2 flex items-center space-x-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
      <!-- Muted Icon -->
      <div v-if="user.is_muted" class="w-4 h-4 text-theme-danger">
        <svg fill="currentColor" viewBox="0 0 20 20">
          <path
            fill-rule="evenodd"
            d="M9.383 3.076A1 1 0 0110 4v12a1 1 0 01-1.707.707L4.586 13H2a1 1 0 01-1-1V8a1 1 0 011-1h2.586l3.707-3.707a1 1 0 011.09-.217zM14.657 2.929a1 1 0 011.414 0A9.972 9.972 0 0119 10a9.972 9.972 0 01-2.929 7.071 1 1 0 01-1.414-1.414A7.971 7.971 0 0017 10c0-2.21-.894-4.208-2.343-5.657a1 1 0 010-1.414zm-2.829 2.828a1 1 0 011.415 0A5.983 5.983 0 0115 10a5.984 5.984 0 01-1.757 4.243 1 1 0 01-1.415-1.415A3.984 3.984 0 0013 10a3.983 3.983 0 00-1.172-2.828 1 1 0 010-1.415z"
            clip-rule="evenodd" />
        </svg>
      </div>

      <!-- Speaking Indicator -->
      <div v-if="user.is_speaking" class="w-4 h-4 text-theme-speaking animate-pulse">
        <PhSpeakerHigh class="w-3 h-3" />
      </div>

      <!-- Deafened Icon -->
      <div v-if="user.is_deafened" class="w-4 h-4 text-theme-text-muted">
        <PhMicrophoneSlash class="w-3 h-3" />
      </div>
    </div>

    <!-- Context Menu -->
    <!-- Wrapper keeps menu/backdrop clicks from bubbling up and opening the profile -->
    <div @click.stop @keydown.stop>
      <UserContextMenu ref="contextMenuRef" :user-id="user.id" :room-id="props.roomId" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from "vue"
import { PhDeviceMobile, PhMicrophoneSlash, PhSpeakerHigh } from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import UserContextMenu from "@/components/UserContextMenu.vue"
import UserBadges from "@/components/badges/UserBadges.vue"
import BotBadge from "@/components/badges/BotBadge.vue"
import { usePermissionsStore, useUsersStore } from "@/stores"
import type { UserRole } from "@/types"

interface User {
  id: string
  nickname: string
  avatar_url?: string
  is_speaking?: boolean
  is_muted?: boolean
  is_deafened?: boolean
  is_online?: boolean
  status?: "online" | "away" | "dnd"
  mobile?: boolean
  role?: UserRole
  custom_status?: string
  custom_status_emoji?: string
}

interface Props {
  user: User
  roomId: string
  initialVolume?: number
}

const props = withDefaults(defineProps<Props>(), {
  initialVolume: 80,
})

const emit = defineEmits<{
  "open-profile": [userId: string, anchor: HTMLElement]
}>()

const contextMenuRef = useTemplateRef<InstanceType<typeof UserContextMenu>>("contextMenuRef")

const permissionsStore = usePermissionsStore()
const usersStore = useUsersStore()
// Nickname takes the colour of the user's highest coloured role
const nameStyle = computed(() => permissionsStore.nameStyleOf(props.user.id))

// Compute user status based on both status field and is_online
const userStatus = computed(() => {
  // If user is explicitly offline, return 'offline'
  if (props.user.is_online === false) {
    return "offline"
  }
  // If user has a specific status (away, dnd), use it
  if (props.user.status) {
    return props.user.status
  }
  // Default to online if is_online is true or undefined
  return "online"
})

const showContextMenu = (event: MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
  contextMenuRef.value?.show(event)
}

const openProfile = (event: Event) => {
  emit("open-profile", props.user.id, event.currentTarget as HTMLElement)
}
</script>

<style scoped>
.user-card input[type="range"]::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  background: var(--orb-success-fill);
  cursor: pointer;
  border-radius: 50%;
}

.user-card input[type="range"]::-moz-range-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  background: var(--orb-success-fill);
  cursor: pointer;
  border-radius: 50%;
  border: none;
}
</style>
