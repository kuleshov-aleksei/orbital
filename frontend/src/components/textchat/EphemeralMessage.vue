<template>
  <!-- A private reply only this user sees (docs/specs/CHAT_SYSTEM.md §7.20):
       never stored, gone on reload or Dismiss. -->
  <div
    class="ephemeral-message relative px-4 pt-2 pb-1 mt-2"
    :data-ephemeral-kind="ephemeral.kind"
    data-testid="ephemeral-message">
    <!-- A bot command: "You used /name" (not for button clicks) -->
    <div
      v-if="botId && command"
      class="flex items-center gap-1.5 ml-[52px] mb-0.5 text-xs text-theme-text-muted min-w-0"
      data-testid="ephemeral-bot-command">
      <PhTerminal class="w-3.5 h-3.5 flex-shrink-0" />
      <span class="truncate"
        >You used <span class="font-medium text-theme-text-secondary">/{{ command }}</span></span
      >
    </div>
    <div class="flex gap-3 min-w-0">
      <UserAvatar v-if="botId" :user-id="botId" :size="40" :show-status="false" />
      <div
        v-else
        class="w-10 h-10 flex-shrink-0 rounded-full bg-theme-accent flex items-center justify-center text-theme-text-on-accent"
        aria-hidden="true">
        <PhAlarm v-if="ephemeral.kind === 'reminders'" class="w-5 h-5" weight="fill" />
        <PhWarningCircle v-else class="w-5 h-5" weight="fill" />
      </div>

      <div class="flex-1 min-w-0">
        <div class="flex items-baseline gap-2">
          <template v-if="botId">
            <span class="font-semibold text-sm text-theme-text-primary truncate">{{
              botName
            }}</span>
            <BotBadge class="self-center" :user-id="botId" />
          </template>
          <span v-else class="font-semibold text-sm text-theme-text-primary">Orbital</span>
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
                  :class="[rowBtn, 'hover:!text-theme-danger']"
                  data-testid="ephemeral-reminder-cancel"
                  @click="openEditor(row, true)">
                  Cancel
                </button>
              </span>
            </li>
          </ul>
        </template>

        <!-- A bot's ephemeral answer -->
        <template v-else-if="ephemeral.kind === 'bot'">
          <MessageContent :content="ephemeral.content" data-testid="ephemeral-bot-content" />
          <MessageComponents
            v-if="ephemeral.components?.length"
            :components="ephemeral.components"
            :ctx="componentCtx" />
        </template>

        <!-- Where a bot command stands -->
        <p
          v-else-if="ephemeral.kind === 'bot_status'"
          class="text-sm break-words"
          :class="
            botStatus === 'failed' ? 'text-theme-text-primary' : 'text-theme-text-muted italic'
          "
          :data-bot-status="botStatus"
          data-testid="ephemeral-bot-status">
          <template v-if="botStatus === 'sending'">Sending…</template>
          <template v-else-if="botStatus === 'thinking'"
            ><span class="bot-thinking">{{ botName }} is thinking…</span></template
          >
          <template v-else-if="botStatus === 'no_response'">{{ botName }} didn't respond.</template>
          <template v-else>{{ ephemeral.message || "The command failed." }}</template>
        </p>

        <!-- A refused command -->
        <template v-else-if="ephemeral.kind === 'error'">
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
import { PhAlarm, PhEye, PhTerminal, PhWarningCircle } from "@phosphor-icons/vue"
import EmojiText from "@/components/common/EmojiText.vue"
import UserAvatar from "@/components/UserAvatar.vue"
import BotBadge from "@/components/badges/BotBadge.vue"
import MessageContent from "./MessageContent.vue"
import MessageComponents from "./components/MessageComponents.vue"
import type { BotComponentContext } from "./components/context"
import { formatDate, formatTime } from "@/components/common/dateTimeField"
import { emojiTextToPlain } from "@/services/emoji/inlineText"
import { useTextChatStore, useUsersStore } from "@/stores"
import { formatFullTime, formatMessageTime } from "@/utils/messageGrouping"
import type { TextEphemeral, TextReminderRow } from "@/types/textChat"
import { useNow } from "./commands/reminderPending"

const props = defineProps<{
  ephemeral: TextEphemeral
  channelName: string
}>()

const textChatStore = useTextChatStore()
const usersStore = useUsersStore()

// Bot command lines: the bot's name and avatar, and what the command did.
const botId = computed(() =>
  props.ephemeral.kind === "bot" || props.ephemeral.kind === "bot_status"
    ? props.ephemeral.bot_id
    : "",
)
const command = computed(() =>
  props.ephemeral.kind === "bot" || props.ephemeral.kind === "bot_status"
    ? props.ephemeral.command
    : "",
)
const botName = computed(() => (botId.value ? usersStore.displayName(botId.value) : ""))

// Buttons on an ephemeral answer: clicks name the line, not a message.
const componentCtx = computed<BotComponentContext>(() => ({
  roomId: props.ephemeral.room_id,
  messageId: props.ephemeral.id,
  botId: botId.value,
  ephemeral: true,
  attachments: [],
  isOwn: false,
  canManage: false,
  pending: false,
}))

const rowBtn =
  "px-1.5 py-0.5 rounded text-xs text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"

const channelLabel = computed(() => emojiTextToPlain(props.channelName))

// Rows drop out once their reminder fires (the server deletes it then).
const now = useNow(30_000)
/** A bot that deferred and never followed up has stopped answering. */
const botStatus = computed(() => {
  const e = props.ephemeral
  if (e.kind !== "bot_status") return null
  if (e.status === "thinking" && e.expires_at_ts && now.value > e.expires_at_ts) {
    return "no_response"
  }
  return e.status
})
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
.bot-thinking {
  animation: bot-thinking 1.4s ease-in-out infinite;
}
@keyframes bot-thinking {
  50% {
    opacity: 0.45;
  }
}
@media (prefers-reduced-motion: reduce) {
  .bot-thinking {
    animation: none;
  }
}
.ephemeral-message {
  box-shadow: inset 2px 0 0 var(--orb-accent);
  background-color: color-mix(in srgb, var(--orb-accent) 6%, transparent);
}
</style>
