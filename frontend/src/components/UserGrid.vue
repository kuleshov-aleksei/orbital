<template>
  <div v-show="isVisible" class="orb-voice-grid flex-1 p-4 lg:p-6 overflow-y-auto">
    <div
      v-if="users.length > 0"
      class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 max-w-6xl mx-auto">
      <div v-for="user in users" :key="user.id" class="relative">
        <ParticipantCard
          :user-id="user.id"
          :user-nickname="usersStore.nameOf(user.id, user.nickname || 'Unknown')"
          :room-id="currentRoomId"
          :is-screen-sharing="userScreenShareStates.get(user.id)?.isSharing || false"
          :is-current-user="user.id === currentUserId"
          :stats="getParticipantStats?.(user.id)" />
      </div>
    </div>

    <!-- Empty State -->
    <EmptyState v-else />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import ParticipantCard from "@/components/ParticipantCard.vue"
import EmptyState from "@/components/EmptyState.vue"
import { useUserStore, useRoomStore, useUsersStore } from "@/stores"
import type { User, ScreenShareQuality, ConnectionStats } from "@/types"

interface Props {
  users: User[]
  userScreenShareStates: Map<string, { isSharing: boolean; quality?: ScreenShareQuality }>
  isVisible: boolean
  getParticipantStats?: (userId: string) => ConnectionStats
}

defineProps<Props>()

const userStore = useUserStore()
const roomStore = useRoomStore()
const usersStore = useUsersStore()
const currentUserId = computed(() => userStore.userId)
const currentRoomId = computed(() => roomStore.activeRoomId || "")
</script>
