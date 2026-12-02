<template>
  <div class="mt-1" data-testid="community-editor">
    <textarea
      ref="input"
      :value="collab.text.value"
      :readonly="!collab.ready.value"
      rows="3"
      class="edit-input w-full resize-none rounded-md bg-theme-bg-tertiary border border-theme-border px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:border-theme-accent"
      :class="{ 'opacity-60': !collab.ready.value }"
      :aria-busy="!collab.ready.value"
      aria-label="Edit community post"
      data-testid="community-editor-input"
      @input="onInput"
      @keydown.escape.prevent.stop="done" />
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-theme-text-muted mt-1">
      <span
        v-if="others.length"
        class="flex items-center gap-1.5"
        data-testid="community-editing-now">
        <span class="flex">
          <span
            v-for="(id, i) in others"
            :key="id"
            class="rounded-full ring-2 ring-theme-bg-secondary"
            :class="i > 0 ? '-ml-1' : ''"
            :title="usersStore.displayName(id)">
            <UserAvatar :user-id="id" :size="16" :show-status="false" />
          </span>
        </span>
        <span>{{ editingNowText }}</span>
      </span>
      <span :class="statusClass" data-testid="community-editor-status">{{ statusText }}</span>
      <span :class="overLimit ? 'text-red-400' : ''">{{ length }}/{{ COMMUNITY_MAX_LENGTH }}</span>
      <span class="ml-auto flex gap-3">
        <span v-if="!isMobile">Esc or</span>
        <button
          type="button"
          class="text-theme-accent font-semibold hover:underline"
          data-testid="community-editor-done"
          @click="done">
          Done
        </button>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from "vue"
import UserAvatar from "@/components/UserAvatar.vue"
import { useAppStore, useTextChatStore, useUserStore, useUsersStore } from "@/stores"
import { COMMUNITY_MAX_LENGTH, useCollabEdit } from "@/composables/useCollabEdit"
import { emojiTextLength } from "@/services/emoji"
import type { TextMessage } from "@/types/textChat"

const props = defineProps<{ message: TextMessage }>()
const emit = defineEmits<{ done: [] }>()

const usersStore = useUsersStore()
const userStore = useUserStore()
const textChatStore = useTextChatStore()
const isMobile = computed(() => useAppStore().isMobile)
const input = useTemplateRef<HTMLTextAreaElement>("input")

const collab = useCollabEdit(() => props.message, input)

function autosize() {
  const el = input.value
  if (!el) return
  el.style.height = "auto"
  el.style.height = `${Math.min(el.scrollHeight, 480)}px`
}

function onInput(e: Event) {
  const el = e.target as HTMLTextAreaElement
  collab.onInput(el.value, el.selectionStart)
  autosize()
}

watch(collab.text, () => void nextTick(autosize))

// Focus once the shared text arrived, caret at the end.
watch(collab.ready, async (ready, was) => {
  if (!ready || was) return
  await nextTick()
  const el = input.value
  if (!el || document.activeElement === el) return
  el.focus()
  el.setSelectionRange(el.value.length, el.value.length)
})

const CLOSED_REASONS: Record<string, string> = {
  access_revoked: "You can no longer edit this post.",
  deleted: "The post was deleted.",
  not_community: "This is no longer a community post.",
}

watch(collab.closedReason, (reason) => {
  if (!reason) return
  textChatStore.lastError = CLOSED_REASONS[reason] ?? "Editing ended."
  emit("done")
})

const others = computed(() => collab.participants.value.filter((id) => id !== userStore.userId))
const editingNowText = computed(() => {
  const names = others.value.map((id) => usersStore.displayName(id))
  if (names.length === 1) return `${names[0]} is editing`
  if (names.length === 2) return `${names[0]} and ${names[1]} are editing`
  return `${names.length} people are editing`
})

const length = computed(() => emojiTextLength(collab.text.value))
const overLimit = computed(() => length.value > COMMUNITY_MAX_LENGTH)

const statusText = computed(() => {
  switch (collab.status.value) {
    case "connecting":
      return "Connecting…"
    case "unsaved":
    case "saving":
      return "Saving…"
    case "error":
      return collab.error.value || "Not saved"
    case "closed":
      return "Closed"
    default:
      return "Saved"
  }
})
const statusClass = computed(() => (collab.status.value === "error" ? "text-red-400" : ""))

async function done() {
  await collab.close()
  emit("done")
}
</script>

<style scoped>
/* See MessageItem.vue: the box shows focus. */
.edit-input:focus-visible {
  outline: none;
}
</style>
