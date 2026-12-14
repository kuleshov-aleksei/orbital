<template>
  <div class="mt-1" data-testid="community-editor">
    <!-- Our text from before a reconnect that couldn't be merged safely -->
    <div
      v-if="collab.conflictText.value"
      class="mb-1.5 rounded-md border border-theme-warning-fill/40 bg-theme-warning-fill/10 px-3 py-2 text-xs text-theme-text-secondary"
      role="alert"
      data-testid="community-editor-conflict">
      <p>
        The post changed while you were away, so your unsaved changes weren't applied. The editor
        shows the current version.
      </p>
      <p class="flex gap-3 mt-1">
        <button
          type="button"
          class="text-theme-accent font-semibold hover:underline"
          @click="copyConflict">
          {{ copied ? "Copied" : "Copy my version" }}
        </button>
        <button
          type="button"
          class="hover:underline"
          data-testid="community-editor-conflict-dismiss"
          @click="collab.dismissConflict()">
          Dismiss
        </button>
      </p>
      <details class="mt-1">
        <summary class="cursor-pointer select-none">Show my version</summary>
        <pre
          class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans text-theme-text-primary select-text"
          >{{ collab.conflictText.value }}</pre>
      </details>
    </div>
    <textarea
      ref="input"
      :value="collab.text.value"
      :readonly="!collab.ready.value"
      rows="3"
      class="orb-input edit-input w-full resize-none rounded-md bg-theme-bg-tertiary border border-theme-border px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:border-theme-accent"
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
      <span :class="overLimit ? 'text-theme-danger' : ''"
        >{{ length }}/{{ COMMUNITY_MAX_LENGTH }}</span
      >
      <span class="ml-auto flex items-center gap-3">
        <!-- A failed Done keeps the editor open; leaving then loses the text -->
        <button
          v-if="saveFailed"
          type="button"
          class="text-theme-danger hover:underline"
          data-testid="community-editor-discard"
          @click="discard">
          Discard changes
        </button>
        <span v-if="!isMobile">Esc or</span>
        <button
          type="button"
          class="text-theme-accent font-semibold hover:underline disabled:opacity-50"
          :disabled="closing"
          data-testid="community-editor-done"
          @click="done">
          {{ closing ? "Saving…" : "Done" }}
        </button>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue"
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
// A later successful save clears the "Discard changes" offer.
watch(collab.status, (value) => {
  if (value === "saved") saveFailed.value = false
})
const statusClass = computed(() => (collab.status.value === "error" ? "text-theme-danger" : ""))

const closing = ref(false)
/** Done couldn't save: offer to leave without saving. */
const saveFailed = ref(false)

async function done() {
  if (closing.value) return
  closing.value = true
  try {
    if (await collab.close()) emit("done")
    else saveFailed.value = true
  } finally {
    closing.value = false
  }
}

function discard() {
  collab.discard()
  emit("done")
}

const copied = ref(false)
async function copyConflict() {
  const value = collab.conflictText.value
  if (!value) return
  try {
    await navigator.clipboard?.writeText(value)
    copied.value = true
  } catch {
    // Clipboard blocked: "Show my version" still has the text.
  }
}
</script>

<style scoped>
/* See MessageItem.vue: the box shows focus. */
.edit-input:focus-visible {
  outline: none;
}
</style>
