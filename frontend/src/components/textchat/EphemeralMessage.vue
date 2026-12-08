<template>
  <!-- A private reply only this user sees (docs/specs/CHAT_SYSTEM.md §7.20):
       never stored, gone on reload or Dismiss. -->
  <div
    class="ephemeral-message relative px-4 pt-2 pb-1 mt-2"
    :data-ephemeral-kind="ephemeral.kind"
    data-testid="ephemeral-message">
    <div class="flex gap-3 min-w-0">
      <div
        class="w-10 h-10 flex-shrink-0 rounded-full bg-theme-accent flex items-center justify-center text-theme-text-on-accent"
        aria-hidden="true">
        <PhAlarm v-if="ephemeral.kind === 'reminders'" class="w-5 h-5" weight="fill" />
        <PhWarningCircle v-else class="w-5 h-5" weight="fill" />
      </div>

      <div class="flex-1 min-w-0">
        <div class="flex items-baseline gap-2">
          <span class="font-semibold text-sm text-theme-text-primary">Orbital</span>
          <span
            class="text-[11px] text-theme-text-muted flex-shrink-0"
            :title="formatFullTime(ephemeral.created_at_ts)"
            >{{ formatMessageTime(ephemeral.created_at_ts) }}</span
          >
        </div>

        <!-- /reminders -->
        <template v-if="ephemeral.kind === 'reminders'">
          <p class="text-sm text-theme-text-primary">
            <template v-if="rows.length">
              Your reminders in <span class="font-semibold">#{{ channelLabel }}</span> ({{
                rows.length
              }})
            </template>
            <template v-else>You have no reminders in this channel.</template>
          </p>
          <ul v-if="rows.length" class="mt-1.5 space-y-1" data-testid="ephemeral-reminders">
            <li
              v-for="row in rows"
              :key="row.message_id"
              class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-theme-border bg-theme-bg-secondary px-3 py-2 text-sm"
              data-testid="ephemeral-reminder-row">
              <span
                class="font-semibold tabular-nums text-theme-text-primary"
                :title="formatFullTime(row.due_at_ts)">
                {{ formatDate(row.due_at_ts) }} {{ formatTime(row.due_at_ts) }}
              </span>
              <span class="flex-1 min-w-0 truncate text-theme-text-secondary">
                <EmojiText v-if="row.note" :text="row.note" />
                <span v-else class="italic text-theme-text-muted">No note</span>
              </span>
              <span class="inline-flex items-center gap-1">
                <button
                  type="button"
                  :class="rowBtn"
                  data-testid="ephemeral-reminder-jump"
                  @click="textChatStore.jumpToMessage(ephemeral.room_id, row.message_id)">
                  Jump
                </button>
                <button
                  type="button"
                  :class="rowBtn"
                  data-testid="ephemeral-reminder-edit"
                  @click="openEditor(row, false)">
                  Edit
                </button>
                <button
                  type="button"
                  :class="[rowBtn, 'hover:!text-red-400']"
                  data-testid="ephemeral-reminder-cancel"
                  @click="openEditor(row, true)">
                  Cancel
                </button>
              </span>
            </li>
          </ul>
        </template>

        <!-- A refused command -->
        <template v-else>
          <p class="text-sm text-theme-text-primary break-words" data-testid="ephemeral-error">
            {{ ephemeral.message }}
          </p>
          <div class="mt-1.5 flex flex-wrap items-center gap-2">
            <code
              class="max-w-full truncate rounded bg-theme-bg-tertiary px-2 py-0.5 text-xs text-theme-text-secondary"
              >{{ emojiTextToPlain(ephemeral.content) }}</code
            >
            <button
              type="button"
              :class="rowBtn"
              data-testid="ephemeral-retry"
              @click="editAndRetry">
              Edit &amp; retry
            </button>
          </div>
        </template>

        <div class="mt-1 flex items-center gap-1 text-xs text-theme-text-muted">
          <PhEye class="w-3.5 h-3.5" />
          <span>Only visible to you ·</span>
          <button
            type="button"
            class="font-semibold text-theme-text-secondary hover:text-theme-text-primary hover:underline"
            data-testid="ephemeral-dismiss"
            @click="dismiss">
            Dismiss
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhAlarm, PhEye, PhWarningCircle } from "@phosphor-icons/vue"
import EmojiText from "@/components/common/EmojiText.vue"
import { formatDate, formatTime } from "@/components/common/dateTimeField"
import { emojiTextToPlain } from "@/services/emoji/inlineText"
import { useTextChatStore } from "@/stores"
import { formatFullTime, formatMessageTime } from "@/utils/messageGrouping"
import type { TextEphemeral, TextReminderRow } from "@/types/textChat"
import { useNow } from "./commands/reminderPending"

const props = defineProps<{
  ephemeral: TextEphemeral
  channelName: string
}>()

const textChatStore = useTextChatStore()

const rowBtn =
  "px-1.5 py-0.5 rounded text-xs text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"

const channelLabel = computed(() => emojiTextToPlain(props.channelName))

// Rows drop out once their reminder fires (the server deletes it then).
const now = useNow(30_000)
const rows = computed(() =>
  props.ephemeral.kind === "reminders"
    ? props.ephemeral.reminders.filter((r) => r.due_at_ts > now.value)
    : [],
)

function openEditor(row: TextReminderRow, confirmCancel: boolean) {
  textChatStore.openReminderEditor(
    { messageId: row.message_id, dueAtTs: row.due_at_ts, tz: row.tz, note: row.note },
    confirmCancel,
  )
}

function dismiss() {
  textChatStore.dismissEphemeral(props.ephemeral.room_id, props.ephemeral.id)
}

function editAndRetry() {
  if (props.ephemeral.kind !== "error") return
  textChatStore.fillComposer(props.ephemeral.room_id, props.ephemeral.content)
  dismiss()
}
</script>

<style scoped>
.ephemeral-message {
  box-shadow: inset 2px 0 0 var(--color-theme-accent);
  background-color: color-mix(in srgb, var(--color-theme-accent) 6%, transparent);
}
</style>
