<template>
  <!-- flex-shrink-0: a fixed-size avatar must not be squeezed in flex rows (e.g. the reply quote on mobile) -->
  <div class="relative flex-shrink-0" :style="containerStyle">
    <!-- Profile Image Avatar -->
    <div class="w-full h-full rounded-full overflow-hidden">
      <img
        v-if="displayAvatarUrl && !imageError"
        :src="displayAvatarUrl"
        :alt="displayNickname"
        class="w-full h-full object-cover"
        :class="{ grayscale: grayscale }"
        @error="handleImageError" />
      <!-- Generated Avatar (fallback) -->
      <Avatar
        v-else
        :name="displayNickname"
        :colors="avatarColors"
        variant="beam"
        :size="size"
        :class="{ grayscale: grayscale }" />
    </div>
    <!-- Status Indicator -->
    <div
      v-if="showStatus"
      class="absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-theme-border-subtle"
      :class="statusClasses"
      :style="statusStyle"></div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import Avatar from "vue-boring-avatars"
import { useUserStore, useUsersStore } from "@/stores"
import { resolveUrl } from "@/services/api"

type UserStatus = "online" | "away" | "dnd" | "offline"

interface Props {
  nickname?: string
  status?: UserStatus
  size?: number
  showStatus?: boolean
  bgColor?: string
  avatarUrl?: string
  grayscale?: boolean
  userId?: string // If provided, will fetch avatar/nickname from store
}

const props = withDefaults(defineProps<Props>(), {
  nickname: undefined,
  status: "online",
  size: 32,
  showStatus: true,
  bgColor: "bg-theme-accent-hover",
  avatarUrl: undefined,
  grayscale: false,
  userId: undefined,
})

const imageError = ref(false)

const handleImageError = () => {
  imageError.value = true
}

// Stores for fetching user data by ID
const userStore = useUserStore()
const usersStore = useUsersStore()

// Get user data from store if userId is provided
const storeUser = computed(() => {
  if (!props.userId) return null

  // Check if it's the current user
  if (props.userId === userStore.userId) {
    return {
      nickname: userStore.nickname,
      avatarUrl: userStore.avatarUrl,
    }
  }

  // Check in users store
  const user = usersStore.allUsers.find((u) => u.id === props.userId)
  if (user) {
    return {
      nickname: user.nickname,
      avatarUrl: user.avatar_url,
    }
  }

  return null
})

// Display values - prioritize props, fall back to store
// The viewer's private name for the user wins (initials, alt text).
const displayNickname = computed(() =>
  usersStore.nameOf(props.userId, props.nickname ?? storeUser.value?.nickname ?? "User"),
)

const displayAvatarUrl = computed(() => {
  const url = props.avatarUrl ?? storeUser.value?.avatarUrl ?? undefined
  return url ? resolveUrl(url) : undefined
})

// Reset image error when the shown URL changes, including one that comes
// from the store (userId only): an old, deleted avatar 404s, and the error
// must not hide the new one.
watch(displayAvatarUrl, () => {
  imageError.value = false
})

// Pleasant color palette for generated avatars
const avatarColors = ["#E8F5E9", "#C8E6C9", "#A5D6A7", "#81C784", "#66BB6A"]

const containerStyle = computed(() => {
  return {
    width: `${props.size}px`,
    height: `${props.size}px`,
  }
})

const statusColors: Record<UserStatus, string> = {
  online: "bg-theme-online",
  away: "bg-theme-idle",
  dnd: "bg-theme-dnd",
  offline: "bg-theme-offline",
}

const statusClasses = computed(() => {
  return statusColors[props.status]
})

const statusStyle = computed(() => {
  const statusSize = Math.max(8, props.size * 0.375)
  return {
    width: `${statusSize}px`,
    height: `${statusSize}px`,
  }
})
</script>
