<template>
  <!-- Mobile long-press menu for a message: quick reactions + the hover toolbar's actions. -->
  <Teleport to="body">
    <Transition name="sheet" appear>
      <div
        v-if="message"
        class="fixed inset-0 z-50 flex flex-col justify-end"
        @keydown.escape.prevent.stop="close">
        <div class="absolute inset-0 bg-black/50" @click="close" />
        <div
          ref="panel"
          class="orb-menu sheet-panel relative rounded-t-2xl border-t border-theme-border bg-theme-bg-secondary shadow-2xl"
          role="menu"
          aria-label="Message actions"
          tabindex="-1"
          data-testid="message-action-sheet">
          <div class="mx-auto mt-2 mb-1 h-1 w-10 rounded-full bg-theme-border" aria-hidden="true" />

          <div v-if="canReact" class="flex items-center justify-between gap-1 px-3 py-2">
            <button
              v-for="emoji in recentReactions"
              :key="emoji"
              type="button"
              :class="reactionBtn"
              :aria-label="`React with ${emojiLabel(emoji)}`"
              data-testid="sheet-quick-reaction"
              @click="act('react', emoji)">
              <EmojiGlyph :emoji-ref="emoji" :size="26" />
            </button>
            <button
              type="button"
              :class="[reactionBtn, 'text-theme-text-secondary']"
              aria-label="Add reaction"
              data-testid="sheet-add-reaction"
              @click="act('add-reaction')">
              <SmileyPlusIcon :size="24" />
            </button>
          </div>

          <div class="px-2 pb-2 border-t border-theme-border pt-1">
            <button
              v-if="canReply"
              type="button"
              role="menuitem"
              :class="row"
              data-testid="sheet-reply"
              @click="act('reply')">
              <PhArrowBendUpLeft class="w-5 h-5" /> Reply
            </button>
            <button
              v-if="canEdit"
              type="button"
              role="menuitem"
              :class="row"
              :disabled="message.community && !connectionStore.isOnline"
              data-testid="sheet-edit"
              @click="act('edit')">
              <PhPencilSimple class="w-5 h-5" /> Edit
            </button>
            <template v-if="isOwn && !message.command && !message.poll">
              <button
                v-if="message.community"
                type="button"
                role="menuitem"
                :class="row"
                data-testid="sheet-community-editors"
                @click="act('manage-editors')">
                <PhUserPlus class="w-5 h-5" /> Who can edit
              </button>
              <button
                type="button"
                role="menuitem"
                :class="row"
                data-testid="sheet-toggle-community"
                @click="act('community', !message.community)">
                <PhUsersThree class="w-5 h-5" />
                {{ message.community ? "Make a regular message" : "Make a community post" }}
              </button>
            </template>
            <button
              v-if="canChangeReminder"
              type="button"
              role="menuitem"
              :class="row"
              data-testid="sheet-edit-reminder"
              @click="editReminder">
              <PhAlarm class="w-5 h-5" /> Edit reminder
            </button>
            <button
              v-if="canPin"
              type="button"
              role="menuitem"
              :class="row"
              data-testid="sheet-pin"
              @click="act('pin', !message.pinned)">
              <template v-if="message.pinned"><PhPushPinSlash class="w-5 h-5" /> Unpin</template>
              <template v-else><PhPushPin class="w-5 h-5" /> Pin</template>
            </button>
            <button
              v-if="messageText(message)"
              type="button"
              role="menuitem"
              :class="row"
              data-testid="sheet-copy"
              @click="act('copy')">
              <PhCopy class="w-5 h-5" /> Copy text
            </button>
            <button
              v-if="isOwn || canManage || isMyReminder"
              type="button"
              role="menuitem"
              :class="[row, '!text-theme-danger']"
              data-danger
              data-testid="sheet-delete"
              @click="act('delete')">
              <PhTrash class="w-5 h-5" /> Delete
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { messageText } from "@/utils/messageAuthor"
import { computed, nextTick, useTemplateRef, watch } from "vue"
import {
  PhAlarm,
  PhArrowBendUpLeft,
  PhCopy,
  PhPencilSimple,
  PhPushPin,
  PhPushPinSlash,
  PhTrash,
  PhUserPlus,
  PhUsersThree,
} from "@phosphor-icons/vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import SmileyPlusIcon from "./SmileyPlusIcon.vue"
import { emojiShortcode, recentReactions, resolveEmoji } from "@/services/emoji"
import type { TextMessage } from "@/types/textChat"
import { useConnectionStore, usePermissionsStore, useTextChatStore, useUserStore } from "@/stores"
import { canEditMessage } from "./community/canEdit"
import { isReminderPending } from "./commands/reminderPending"

const props = defineProps<{
  message: TextMessage | null
  isOwn: boolean
  canManage: boolean
  /** Pin/unpin: canManage, or a member of a direct message. */
  canPin: boolean
  canReply: boolean
  /** React (AddReactions; works in read-only channels). */
  canReact: boolean
}>()

const emit = defineEmits<{
  react: [emoji: string]
  "add-reaction": []
  reply: []
  edit: []
  pin: [pinned: boolean]
  copy: []
  delete: []
  community: [community: boolean]
  "manage-editors": []
  close: []
}>()

const userStore = useUserStore()
const permissionsStore = usePermissionsStore()
const connectionStore = useConnectionStore()
const canEdit = computed(
  () =>
    !!props.message &&
    canEditMessage(
      props.message,
      userStore.userId,
      props.isOwn,
      permissionsStore.roleIdsOf(userStore.userId),
    ),
)
// A fired reminder may be dismissed by the user it reminds.
const isMyReminder = computed(
  () =>
    props.message?.command?.name === "reminder" &&
    props.message.command.reminder_for === userStore.userId,
)

// The owner of a pending /remindme may move or cancel it (opens the modal
// in its card, outside this sheet).
const textChatStore = useTextChatStore()
const canChangeReminder = computed(
  () => props.isOwn && !!props.message && isReminderPending(props.message.command, Date.now()),
)
function editReminder() {
  const m = props.message
  if (m?.command?.due_at_ts) {
    const { due_at_ts: dueAtTs, tz, note } = m.command
    textChatStore.openReminderEditor({ messageId: m.id, dueAtTs, tz, note })
  }
  close()
}

const reactionBtn =
  "w-11 h-11 flex items-center justify-center rounded-full bg-theme-bg-tertiary active:bg-theme-bg-hover transition-colors"
const row =
  "orb-menu-item w-full flex items-center gap-3 px-3 py-3 rounded-lg text-left text-[15px] text-theme-text-primary active:bg-theme-bg-hover transition-colors"

const panel = useTemplateRef<HTMLDivElement>("panel")

watch(
  () => props.message,
  async (m) => {
    if (!m) return
    await nextTick()
    panel.value?.focus()
  },
)

function emojiLabel(ref: string): string {
  const emoji = resolveEmoji(ref)
  return emoji ? `:${emojiShortcode(emoji.name)}:` : ref
}

function close() {
  emit("close")
}

type Action =
  | "react"
  | "add-reaction"
  | "reply"
  | "edit"
  | "pin"
  | "copy"
  | "delete"
  | "community"
  | "manage-editors"

// The action goes out before close: the parent still knows the message.
function act(action: Action, arg?: string | boolean) {
  switch (action) {
    case "react":
      emit("react", arg as string)
      break
    case "pin":
      emit("pin", arg as boolean)
      break
    case "add-reaction":
      emit("add-reaction")
      break
    case "reply":
      emit("reply")
      break
    case "edit":
      emit("edit")
      break
    case "copy":
      emit("copy")
      break
    case "delete":
      emit("delete")
      break
    case "community":
      emit("community", arg as boolean)
      break
    case "manage-editors":
      emit("manage-editors")
      break
  }
  close()
}
</script>

<style scoped>
.sheet-panel {
  padding-bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
}
.sheet-panel:focus-visible {
  outline: none;
}
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity 0.18s ease;
}
.sheet-enter-active .sheet-panel,
.sheet-leave-active .sheet-panel {
  transition: transform 0.18s ease;
}
.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}
.sheet-enter-from .sheet-panel,
.sheet-leave-to .sheet-panel {
  transform: translateY(100%);
}
@media (prefers-reduced-motion: reduce) {
  .sheet-enter-active .sheet-panel,
  .sheet-leave-active .sheet-panel {
    transition: none;
  }
}
</style>
