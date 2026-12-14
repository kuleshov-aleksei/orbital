<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50 p-4"
      data-testid="community-editors-modal"
      @click.self="$emit('close')"
      @keydown.escape="$emit('close')">
      <div
        class="bg-theme-bg-secondary rounded-lg p-6 w-full max-w-md shadow-xl flex flex-col max-h-[85vh]">
        <h2 class="text-lg font-semibold text-theme-text-primary">Who can edit this post</h2>
        <p class="text-sm text-theme-text-secondary mt-1 mb-4">
          People you pick here can edit the post with you, live. Everyone who edits it shows up as
          an author.
        </p>

        <input
          ref="search"
          v-model="query"
          type="search"
          placeholder="Search people and roles"
          class="orb-input w-full rounded-md bg-theme-bg-tertiary border border-theme-border px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:border-theme-accent mb-3"
          data-testid="community-editors-search" />

        <div class="flex-1 min-h-0 overflow-y-auto -mx-2 px-2">
          <template v-if="shownRoles.length">
            <h3
              class="text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted mb-1">
              Roles
            </h3>
            <label
              v-for="role in shownRoles"
              :key="role.id"
              class="flex items-center gap-3 px-2 py-1.5 rounded-md hover:bg-theme-bg-hover cursor-pointer">
              <input
                v-model="roleIds"
                type="checkbox"
                :value="role.id"
                class="accent-[var(--orb-accent)]"
                data-testid="community-editor-role" />
              <span
                class="w-3 h-3 rounded-full flex-shrink-0"
                :style="{ backgroundColor: role.color || 'var(--orb-text-muted)' }" />
              <span class="text-sm text-theme-text-primary truncate">{{ role.name }}</span>
            </label>
          </template>

          <h3
            class="text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted mt-3 mb-1">
            People
          </h3>
          <label
            v-for="user in shownUsers"
            :key="user.id"
            class="flex items-center gap-3 px-2 py-1.5 rounded-md hover:bg-theme-bg-hover cursor-pointer">
            <input
              v-model="userIds"
              type="checkbox"
              :value="user.id"
              class="accent-[var(--orb-accent)]"
              data-testid="community-editor-user" />
            <UserAvatar :user-id="user.id" :size="24" :show-status="false" />
            <span class="text-sm truncate" :style="permissionsStore.nameStyleOf(user.id)">{{
              user.nickname
            }}</span>
          </label>
          <p v-if="!shownUsers.length" class="text-sm text-theme-text-muted px-2 py-1.5">
            Nobody matches.
          </p>
        </div>

        <p v-if="tooMany" class="text-xs text-theme-danger mt-3">
          Pick at most {{ MAX_EDITORS }} people and {{ MAX_EDITORS }} roles.
        </p>
        <div class="flex gap-3 mt-4">
          <button
            type="button"
            class="orb-button orb-button-secondary flex-1 px-4 py-2 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded-lg transition-colors"
            @click="$emit('close')">
            Cancel
          </button>
          <button
            type="button"
            class="orb-button orb-button-primary flex-1 px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg transition-colors disabled:opacity-50"
            :disabled="tooMany"
            data-testid="community-editors-save"
            @click="save">
            Save
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue"
import UserAvatar from "@/components/UserAvatar.vue"
import { usePermissionsStore, useTextChatStore, useUsersStore } from "@/stores"
import type { TextMessage } from "@/types/textChat"

const props = defineProps<{ message: TextMessage }>()
const emit = defineEmits<{ close: [] }>()

/** Mirrors chatstore.MaxCommunityEditors. */
const MAX_EDITORS = 25

const usersStore = useUsersStore()
const permissionsStore = usePermissionsStore()
const textChatStore = useTextChatStore()

const userIds = ref<string[]>([...(props.message.editor_user_ids ?? [])])
const roleIds = ref<string[]>([...(props.message.editor_role_ids ?? [])])
const query = ref("")
const search = useTemplateRef<HTMLInputElement>("search")
onMounted(() => search.value?.focus())

const needle = computed(() => query.value.trim().toLowerCase())

// @everyone and Guest can't be granted (the server drops them too).
const shownRoles = computed(() =>
  permissionsStore.roles.filter(
    (r) =>
      r.system_key !== "everyone" &&
      r.system_key !== "guest" &&
      (!needle.value || r.name.toLowerCase().includes(needle.value)),
  ),
)

// Picked people first, then the rest by name; never the author.
const shownUsers = computed(() => {
  const picked = new Set(userIds.value)
  return usersStore.allUsers
    .filter((u) => u.id !== props.message.sender_id)
    .filter((u) => !needle.value || u.nickname.toLowerCase().includes(needle.value))
    .sort(
      (a, b) =>
        Number(picked.has(b.id)) - Number(picked.has(a.id)) || a.nickname.localeCompare(b.nickname),
    )
    .slice(0, 100)
})

const tooMany = computed(
  () => userIds.value.length > MAX_EDITORS || roleIds.value.length > MAX_EDITORS,
)

function save() {
  if (tooMany.value) return
  textChatStore.setCommunityEditors(props.message.id, userIds.value, roleIds.value)
  emit("close")
}
</script>
