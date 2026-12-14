<template>
  <div class="orb-dm-list px-2 py-2" data-testid="dm-list">
    <p
      v-if="!dmStore.list.length"
      class="px-3 py-6 text-sm text-theme-text-muted text-center"
      data-testid="dm-list-empty">
      No direct messages yet. Open someone's profile and choose
      <span class="font-medium text-theme-text-primary">Message</span>.
    </p>

    <button
      v-for="dm in dmStore.list"
      :key="dm.roomId"
      type="button"
      class="orb-dm-item w-full flex items-center gap-3 px-2 py-2 rounded-lg text-left transition-colors duration-150"
      :class="
        textChatStore.activeChannelId === dm.roomId
          ? 'bg-theme-bg-tertiary text-theme-text-primary'
          : 'hover:bg-theme-bg-tertiary/60 text-theme-text-secondary'
      "
      :data-testid="`dm-item-${dm.otherUserId}`"
      :data-selected="textChatStore.activeChannelId === dm.roomId || undefined"
      @click="$emit('room-selected', dm.roomId)">
      <UserAvatar
        :user-id="dm.otherUserId"
        :size="isMobileView ? 40 : 32"
        :status="usersStore.presenceOf(dm.otherUserId)" />
      <!-- w-0: long names/previews must not widen the sidebar (mobile is
           flex-1, not a fixed width), so `truncate` can cut them off -->
      <div class="w-0 min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <span
            class="truncate text-sm"
            :class="
              textChatStore.isUnread(dm.roomId)
                ? 'font-semibold text-theme-text-primary'
                : 'font-medium'
            ">
            {{ usersStore.displayName(dm.otherUserId) }}
          </span>
          <span
            v-if="dm.lastMessage"
            class="ml-auto flex-shrink-0 text-[11px] text-theme-text-muted">
            {{ shortTime(dm.lastMessage.created_at_ts) }}
          </span>
        </div>
        <p class="truncate text-xs text-theme-text-muted">{{ preview(dm) }}</p>
      </div>
      <span
        v-if="textNotifyStore.mentionCount(dm.roomId) > 0"
        class="flex-shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-theme-danger-fill text-theme-text-on-fill text-[11px] font-semibold flex items-center justify-center"
        :data-testid="`dm-unread-${dm.otherUserId}`">
        {{ textNotifyStore.mentionCount(dm.roomId) }}
      </span>
      <span
        v-else-if="textChatStore.isUnread(dm.roomId)"
        class="flex-shrink-0 w-2 h-2 rounded-full bg-theme-text-primary"
        :data-testid="`dm-unread-${dm.otherUserId}`" />
    </button>
  </div>
</template>

<script setup lang="ts">
import UserAvatar from "@/components/UserAvatar.vue"
import {
  useDirectMessagesStore,
  usePermissionsStore,
  useTextChatStore,
  useTextNotifyStore,
  useUserStore,
  useUsersStore,
} from "@/stores"
import type { DirectMessage } from "@/stores/directMessages"
import { markupToPlain, parseMessage } from "@/utils/messageMarkup"
import { emojiTextToPlain } from "@/services/emoji/inlineText"

defineProps<{ isMobileView: boolean }>()
defineEmits<{ (e: "room-selected", roomId: string): void }>()

const dmStore = useDirectMessagesStore()
const textChatStore = useTextChatStore()
const textNotifyStore = useTextNotifyStore()
const usersStore = useUsersStore()
const userStore = useUserStore()
const permissionsStore = usePermissionsStore()

function preview(dm: DirectMessage): string {
  const msg = dm.lastMessage
  if (!msg) return "New conversation"
  const you = msg.sender_id === userStore.userId ? "You: " : ""
  const text = markupToPlain(parseMessage(msg.content), (kind, id) =>
    kind === "user"
      ? usersStore.displayName(id)
      : (permissionsStore.roles.find((r) => r.id === id)?.name ?? "role"),
  ).trim()
  if (text) return you + clip(text)
  if (msg.poll) return `${you}📊 ${clip(emojiTextToPlain(msg.poll.question))}`
  if (msg.gif) return `${you}GIF`
  const files = msg.attachments?.length ?? 0
  if (files) return `${you}📎 ${files === 1 ? "File" : `${files} files`}`
  return you.trim()
}

/** Longest preview kept (characters); CSS truncates what's visible. */
const PREVIEW_MAX_CHARS = 120

function clip(text: string): string {
  const chars = Array.from(text)
  return chars.length > PREVIEW_MAX_CHARS ? chars.slice(0, PREVIEW_MAX_CHARS).join("") : text
}

/** "14:05" today, "Mon" this week, else "12.11". */
function shortTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  }
  if (now.getTime() - d.getTime() < 6 * 24 * 3600 * 1000) {
    return d.toLocaleDateString([], { weekday: "short" })
  }
  return d.toLocaleDateString([], { day: "2-digit", month: "2-digit" })
}
</script>
