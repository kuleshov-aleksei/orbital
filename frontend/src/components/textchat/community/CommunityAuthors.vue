<template>
  <div
    class="flex items-center gap-2 min-w-0 text-xs text-theme-text-muted"
    :title="allNames"
    data-testid="community-authors">
    <div class="flex flex-shrink-0">
      <button
        v-for="(id, i) in shownAvatars"
        :key="id"
        type="button"
        class="block rounded-full ring-2 ring-[var(--community-card-bg)]"
        :class="i > 0 ? '-ml-1.5' : ''"
        :aria-label="`${usersStore.displayName(id)} profile`"
        @click.stop="userProfileStore.openFromEvent(id, $event)">
        <UserAvatar :user-id="id" :size="20" :show-status="false" />
      </button>
    </div>
    <span class="truncate">
      <template v-for="(part, i) in parts" :key="i">
        <button
          v-if="part.userId"
          type="button"
          class="font-semibold text-theme-text-secondary hover:underline"
          :style="permissionsStore.nameStyleOf(part.userId)"
          @click.stop="userProfileStore.openFromEvent(part.userId, $event)">
          {{ part.text }}
        </button>
        <template v-else>{{ part.text }}</template>
      </template>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import UserAvatar from "@/components/UserAvatar.vue"
import { usePermissionsStore, useUserProfileStore, useUsersStore } from "@/stores"
import { authorLine } from "./authorLine"

const props = defineProps<{ authorIds: string[] }>()

const usersStore = useUsersStore()
const permissionsStore = usePermissionsStore()
const userProfileStore = useUserProfileStore()

const MAX_AVATARS = 5

const shownAvatars = computed(() => props.authorIds.slice(0, MAX_AVATARS))
const parts = computed(() => authorLine(props.authorIds, (id) => usersStore.displayName(id)))
const allNames = computed(() => props.authorIds.map((id) => usersStore.displayName(id)).join(", "))
</script>
