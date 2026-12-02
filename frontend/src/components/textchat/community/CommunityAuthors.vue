<template>
  <div
    class="flex items-center gap-2 min-w-0 text-xs text-theme-text-muted"
    :title="allNames"
    data-testid="community-authors">
    <div class="flex flex-shrink-0">
      <span
        v-for="(id, i) in shownAvatars"
        :key="id"
        class="rounded-full ring-2 ring-[var(--community-card-bg)]"
        :class="i > 0 ? '-ml-1.5' : ''">
        <UserAvatar :user-id="id" :size="20" :show-status="false" />
      </span>
    </div>
    <span class="truncate">
      <template v-for="(part, i) in parts" :key="i">
        <span
          v-if="part.userId"
          class="font-semibold text-theme-text-secondary"
          :style="permissionsStore.nameStyleOf(part.userId)"
          >{{ part.text }}</span
        >
        <template v-else>{{ part.text }}</template>
      </template>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import UserAvatar from "@/components/UserAvatar.vue"
import { usePermissionsStore, useUsersStore } from "@/stores"
import { authorLine } from "./authorLine"

const props = defineProps<{ authorIds: string[] }>()

const usersStore = useUsersStore()
const permissionsStore = usePermissionsStore()

const MAX_AVATARS = 5

const shownAvatars = computed(() => props.authorIds.slice(0, MAX_AVATARS))
const parts = computed(() => authorLine(props.authorIds, (id) => usersStore.displayName(id)))
const allNames = computed(() => props.authorIds.map((id) => usersStore.displayName(id)).join(", "))
</script>
