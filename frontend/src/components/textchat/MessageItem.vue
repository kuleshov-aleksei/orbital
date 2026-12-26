<template>
  <div
    class="orb-message message-item group relative px-4 transition-colors"
    :data-mention="mentionsMe || undefined"
    :class="[
      compact ? 'py-0.5' : 'pt-2 pb-0.5 mt-2',
      highlighted ? 'message-flash' : isMobile ? '' : 'hover:bg-theme-bg-secondary/60',
      pendingStatus === 'sending' || pendingStatus === 'queued' ? 'opacity-60' : '',
      editingInComposer
        ? 'editing-in-composer'
        : mentionsMe
          ? 'mention-me'
          : message.pinned
            ? 'pinned-message'
            : '',
      isMobile && !editing ? 'touch-message' : '',
      message.community ? 'community-post' : '',
    ]"
    :data-message-id="message.id"
    data-testid="text-message"
    @pointerdown="onPointerdown"
    @pointermove="onPointermove"
    @pointerup="onPointerup"
    @pointercancel="onPointercancel"
    @click.capture="onClickCapture"
    @dblclick="onDoubleClick"
    @contextmenu="onContextMenu">
    <!-- Swipe to reply (mobile): the icon shows behind the message -->
    <div
      v-if="replySwipe.dx < 0"
      class="absolute right-4 top-1/2 w-8 h-8 rounded-full flex items-center justify-center pointer-events-none"
      :class="
        replySwipe.armed
          ? 'bg-theme-accent text-theme-text-on-accent'
          : 'bg-theme-bg-tertiary text-theme-text-secondary'
      "
      :style="replyIconStyle"
      aria-hidden="true"
      data-testid="swipe-reply-icon">
      <PhArrowBendUpLeft class="w-4 h-4" weight="bold" />
    </div>
    <div :style="replyBodyStyle">
      <!-- A bot's answer to a slash command: who ran it -->
      <div
        v-if="message.interaction"
        class="flex items-center gap-1.5 ml-[52px] mb-0.5 text-xs text-theme-text-muted min-w-0"
        data-testid="message-interaction">
        <UserAvatar :user-id="message.interaction.user_id" :size="16" :show-status="false" />
        <span class="truncate"
          ><span
            class="font-medium"
            :style="permissionsStore.nameStyleOf(message.interaction.user_id)"
            >{{ nameOf(message.interaction.user_id) }}</span
          >
          used
          <span class="font-medium text-theme-text-secondary"
            >/{{ message.interaction.command }}</span
          ></span
        >
      </div>
      <!-- Reply quote -->
      <div
        v-if="message.reply_to_id"
        class="reply-quote flex items-center gap-1.5 ml-[52px] mb-0.5 text-xs text-theme-text-muted min-w-0">
        <button
          v-if="replied"
          type="button"
          class="flex items-center gap-1.5 min-w-0 hover:text-theme-text-primary"
          data-testid="reply-quote"
          @click="$emit('jump-to-reply', replied.id)">
          <UserAvatar v-bind="authorAvatar(replied)" :size="16" :show-status="false" />
          <span
            class="font-medium flex-shrink-0"
            :style="permissionsStore.nameStyleOf(replied.sender_id)"
            >@{{ authorName(replied) }}</span
          >
          <span class="truncate">{{ replyPreview }}</span>
        </button>
        <span v-else class="italic" data-testid="reply-quote-deleted"
          >Original message was deleted</span
        >
      </div>

      <div class="flex gap-3 min-w-0">
        <!-- Gutter: avatar or hover time -->
        <div class="w-10 flex-shrink-0">
          <div
            v-if="!compact && isSystem"
            class="w-10 h-10 rounded-full bg-theme-accent flex items-center justify-center text-theme-text-on-accent"
            aria-hidden="true">
            <PhChartBarHorizontal
              v-if="message.command?.name === 'poll_closed'"
              class="w-5 h-5"
              weight="bold" />
            <PhAlarm v-else class="w-5 h-5" weight="fill" />
          </div>
          <UserAvatar
            v-else-if="!compact && message.webhook"
            v-bind="authorAvatar(message)"
            :size="40"
            :show-status="false" />
          <button
            v-else-if="!compact"
            type="button"
            class="block rounded-full"
            :aria-label="`${nameOf(message.sender_id)} profile`"
            data-testid="message-avatar"
            @click.stop="userProfileStore.openFromEvent(message.sender_id, $event)">
            <UserAvatar :user-id="message.sender_id" :size="40" :show-status="false" />
          </button>
          <span
            v-else
            class="block whitespace-nowrap text-[10px] leading-5 tabular-nums text-right text-theme-text-muted opacity-0 group-hover:opacity-100 select-none"
            :title="formatFullTime(message.created_at_ts)"
            >{{ formatShortTime(message.created_at_ts) }}</span
          >
        </div>

        <div class="flex-1 min-w-0">
          <div v-if="!compact" class="flex items-baseline gap-2">
            <span
              v-if="isSystem || message.webhook"
              class="font-semibold text-sm text-theme-text-primary truncate"
              :style="permissionsStore.nameStyleOf(message.sender_id)"
              data-testid="message-sender-plain"
              >{{ authorName(message) }}</span
            >
            <button
              v-else
              type="button"
              class="font-semibold text-sm text-theme-text-primary truncate hover:underline"
              :style="permissionsStore.nameStyleOf(message.sender_id)"
              data-testid="message-sender"
              @click.stop="userProfileStore.openFromEvent(message.sender_id, $event)">
              {{ nameOf(message.sender_id) }}
            </button>
            <WebhookBadge v-if="message.webhook" class="self-center" />
            <BotBadge v-else-if="!isSystem" class="self-center" :user-id="message.sender_id" />
            <UserBadges
              v-if="!isSystem && !message.webhook"
              class="self-center"
              :user-id="message.sender_id"
              :size="15"
              featured />
            <span
              v-if="usersStore.aliasOf(message.sender_id)"
              class="text-xs text-theme-text-muted truncate -ml-1 min-w-0"
              data-testid="message-real-name"
              >({{ usersStore.realName(message.sender_id) }})</span
            >
            <span
              class="text-[11px] text-theme-text-muted flex-shrink-0"
              :title="formatFullTime(message.created_at_ts)"
              >{{ formatMessageTime(message.created_at_ts) }}</span
            >
            <PhPushPin
              v-if="message.pinned"
              class="w-3 h-3 text-theme-text-muted self-center flex-shrink-0"
              weight="fill"
              aria-label="Pinned"
              data-testid="pinned-marker" />
            <span
              v-if="message.community"
              class="self-center flex items-center gap-1 px-1.5 py-px rounded text-[10px] font-semibold uppercase tracking-wide text-theme-accent bg-theme-accent/10 flex-shrink-0"
              data-testid="community-label">
              <PhUsersThree class="w-3 h-3" weight="bold" />
              Community post
            </span>
          </div>

          <!-- Community posts are edited live, together -->
          <CommunityPostEditor
            v-if="editing && message.community && !pendingStatus"
            :message="message"
            @done="$emit('cancel-edit')" />
          <!-- Inline edit -->
          <div v-else-if="editing" class="mt-1">
            <textarea
              ref="editInput"
              v-model="draft"
              rows="1"
              class="orb-input edit-input w-full resize-none rounded-md bg-theme-bg-tertiary border border-theme-border px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:border-theme-accent"
              data-testid="edit-message-input"
              @input="autosize"
              @keydown.enter.exact="onEditEnter"
              @keydown.escape.prevent.stop="$emit('cancel-edit')" />
            <p v-if="isMobile" class="flex gap-4 text-xs mt-1">
              <button
                type="button"
                class="text-theme-text-muted py-1"
                @click="$emit('cancel-edit')">
                Cancel
              </button>
              <button
                type="button"
                class="text-theme-accent font-semibold py-1"
                data-testid="save-edit"
                @click="saveEdit">
                Save
              </button>
              <span v-if="editError" class="text-theme-danger self-center">{{ editError }}</span>
            </p>
            <p v-else class="text-[11px] text-theme-text-muted mt-0.5">
              Escape to
              <button
                type="button"
                class="text-theme-accent hover:underline"
                @click="$emit('cancel-edit')">
                cancel
              </button>
              · Enter to
              <button type="button" class="text-theme-accent hover:underline" @click="saveEdit">
                save
              </button>
              <span v-if="editError" class="text-theme-danger ml-2">{{ editError }}</span>
            </p>
          </div>
          <MessageContent
            v-else-if="message.content || message.edited_at_ts"
            :content="message.content"
            :edited-at="message.edited_at_ts" />
          <MessageGif v-if="message.gif" :gif="message.gif" />
          <MessageCommand
            v-if="message.command && !editing && !pendingStatus"
            :command="message.command"
            :message-id="message.id"
            :animate="liveCommand"
            :is-own="isOwn" />
          <MessagePoll
            v-if="message.poll"
            :message-id="message.id"
            :poll="message.poll"
            :can-vote="canReact"
            :can-end="isOwn || canManage"
            :pending="!!pendingStatus"
            @show-voters="$emit('show-voters')" />
          <MessageComponents
            v-if="message.components?.length && !editing"
            :components="message.components"
            :ctx="componentCtx" />
          <MessageAttachments
            v-if="plainAttachments.length"
            :attachments="plainAttachments"
            :is-own="isOwn"
            :can-manage="canManage"
            :pending="!!pendingStatus" />
          <ThemeLinkCard v-for="id in themeIds" :id="id" :key="id" />
          <MessageEmbeds
            v-if="linkEmbeds.length && !message.embeds_suppressed && !editing"
            :embeds="linkEmbeds"
            :removable="(isOwn || canManage) && !pendingStatus"
            @remove="$emit('remove-embeds')" />
          <p
            v-if="hasCollabDraft && !editing"
            class="text-xs text-theme-warning mt-1 flex items-center gap-2"
            data-testid="community-draft-hint">
            You have unsaved changes to this post.
            <button
              type="button"
              class="font-semibold text-theme-accent hover:underline"
              @click="$emit('edit')">
              Continue editing
            </button>
          </p>
          <CommunityAuthors
            v-if="message.community && authorIds.length > 1"
            class="mt-2"
            :author-ids="authorIds" />

          <ReactionBar
            v-if="message.reactions.length && !pendingStatus"
            :reactions="message.reactions"
            :my-user-id="myUserId"
            :can-react="canReact"
            @toggle="(emoji) => $emit('react', emoji)"
            @add="(e) => $emit('add-reaction', e)"
            @show-reactors="(emoji) => $emit('show-reactions', emoji)" />

          <div
            v-if="pendingStatus === 'queued'"
            class="text-xs text-theme-text-muted mt-0.5 flex items-center gap-1"
            data-testid="queued-message">
            <svg
              class="w-3 h-3"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2">
              <circle cx="12" cy="12" r="9" />
              <path stroke-linecap="round" d="M12 7v5l3 2" />
            </svg>
            <span>Waiting for connection</span>
            <button
              type="button"
              class="underline hover:text-theme-text-secondary ml-1"
              @click="$emit('discard')">
              Discard
            </button>
          </div>
          <div
            v-if="pendingStatus === 'failed'"
            class="text-xs text-theme-danger mt-0.5 flex gap-2">
            <span>{{ pendingError || "Not delivered." }}</span>
            <button
              type="button"
              class="underline hover:text-theme-danger"
              data-testid="retry-message"
              @click="$emit('retry')">
              Retry
            </button>
            <button
              type="button"
              class="underline hover:text-theme-danger"
              @click="$emit('discard')">
              Discard
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Hover toolbar (mobile uses the long-press sheet: taps fake a sticky hover) -->
    <div
      v-if="!pendingStatus && !editing && !isMobile"
      class="message-toolbar absolute -top-3 right-4 hidden group-hover:flex group-focus-within:flex items-center rounded-md border border-theme-border bg-theme-bg-secondary shadow-md"
      role="toolbar"
      aria-label="Message actions">
      <template v-if="canReact">
        <button
          v-for="emoji in recentReactions"
          :key="emoji"
          type="button"
          :class="toolbarBtn"
          :title="`React with ${emojiLabel(emoji)}`"
          :aria-label="`React with ${emojiLabel(emoji)}`"
          data-testid="quick-reaction"
          @click="$emit('react', emoji)">
          <EmojiGlyph :emoji-ref="emoji" :size="18" />
        </button>
        <span class="w-px h-5 bg-theme-border mx-0.5" aria-hidden="true" />
      </template>
      <button
        v-if="canReact"
        type="button"
        :class="toolbarBtn"
        title="Add reaction"
        aria-label="Add reaction"
        data-testid="add-reaction"
        @click="$emit('add-reaction', $event)">
        <PhSmileyWink class="w-4 h-4" />
      </button>
      <button
        v-if="canReply"
        type="button"
        :class="toolbarBtn"
        title="Reply"
        aria-label="Reply"
        data-testid="reply-message"
        @click="$emit('reply')">
        <PhArrowBendUpLeft class="w-4 h-4" />
      </button>
      <button
        v-if="canEdit"
        type="button"
        :class="toolbarBtn"
        :title="editTitle"
        :aria-label="editTitle"
        :disabled="message.community && !connectionStore.isOnline"
        data-testid="edit-message"
        @click="$emit('edit')">
        <PhPencilSimple class="w-4 h-4" />
      </button>
      <template v-if="isOwn && !message.command && !message.poll && !isSystem">
        <button
          v-if="message.community"
          type="button"
          :class="toolbarBtn"
          title="Who can edit"
          aria-label="Who can edit"
          data-testid="community-editors"
          @click="$emit('manage-editors')">
          <PhUserPlus class="w-4 h-4" />
        </button>
        <button
          type="button"
          :class="[toolbarBtn, message.community ? '!text-theme-accent' : '']"
          :title="message.community ? 'Make a regular message' : 'Make a community post'"
          :aria-label="message.community ? 'Make a regular message' : 'Make a community post'"
          :aria-pressed="!!message.community"
          data-testid="toggle-community"
          @click="$emit('community', !message.community)">
          <PhUsersThree class="w-4 h-4" />
        </button>
      </template>
      <button
        v-if="canPin"
        type="button"
        :class="toolbarBtn"
        :title="message.pinned ? 'Unpin' : 'Pin'"
        :aria-label="message.pinned ? 'Unpin' : 'Pin'"
        data-testid="pin-message"
        @click="$emit('pin', !message.pinned)">
        <PhPushPinSlash v-if="message.pinned" class="w-4 h-4" />
        <PhPushPin v-else class="w-4 h-4" />
      </button>
      <button
        type="button"
        :class="toolbarBtn"
        title="Copy text"
        aria-label="Copy text"
        @click="copyText">
        <PhCopy class="w-4 h-4" />
      </button>
      <button
        v-if="isOwn || canManage || isMyReminder"
        type="button"
        :class="[toolbarBtn, '!text-theme-danger hover:!text-theme-danger']"
        title="Delete (Shift+click skips confirmation)"
        aria-label="Delete"
        data-testid="delete-message"
        @click="$emit('delete', $event.shiftKey)">
        <PhTrash class="w-4 h-4" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, useTemplateRef, watch } from "vue"
import {
  PhAlarm,
  PhArrowBendUpLeft,
  PhChartBarHorizontal,
  PhCopy,
  PhPencilSimple,
  PhPushPin,
  PhPushPinSlash,
  PhSmileyWink,
  PhTrash,
  PhUserPlus,
  PhUsersThree,
} from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import BotBadge from "@/components/badges/BotBadge.vue"
import WebhookBadge from "@/components/badges/WebhookBadge.vue"
import UserBadges from "@/components/badges/UserBadges.vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import MessageContent from "./MessageContent.vue"
import MessageGif from "./MessageGif.vue"
import ReactionBar from "./ReactionBar.vue"
import MessageAttachments from "./attachments/MessageAttachments.vue"
import MessageComponents from "./components/MessageComponents.vue"
import { galleryAttachmentIds, type BotComponentContext } from "./components/context"
import MessageEmbeds from "./embeds/MessageEmbeds.vue"
import ThemeLinkCard from "@/components/themes/ThemeLinkCard.vue"
import { isThemeLink, themeLinkIds } from "@/services/theme/links"
import MessageCommand from "./commands/MessageCommand.vue"
import MessagePoll from "./polls/MessagePoll.vue"
import CommunityAuthors from "./community/CommunityAuthors.vue"
import CommunityPostEditor from "./community/CommunityPostEditor.vue"
import {
  useAppStore,
  useConnectionStore,
  useCustomEmojisStore,
  usePermissionsStore,
  useTextChatStore,
  useUserProfileStore,
  useUsersStore,
} from "@/stores"
import { useLongPress } from "@/composables/useLongPress"
import { REPLY_TRIGGER, createSwipeTracker, replyFires, replyOffset } from "./chatSwipe"
import {
  emojiShortcode,
  emojiTextToPlain,
  extractShortcodes,
  recentReactions,
  resolveEmoji,
} from "@/services/emoji"
import { markupToPlain, parseMessage } from "@/utils/messageMarkup"
import type { MentionMap } from "@/utils/mentionText"
import { buildEdit, editDraftFor } from "./editText"
import { formatFullTime, formatMessageTime, formatShortTime } from "@/utils/messageGrouping"
import { authorAvatar, messageAuthorName, messageText } from "@/utils/messageAuthor"
import { SYSTEM_SENDER_ID, type TextMessage } from "@/types/textChat"
import { canEditMessage } from "./community/canEdit"

const props = withDefaults(
  defineProps<{
    message: TextMessage
    compact?: boolean
    /** Parent of a reply; null when the parent was deleted. */
    replied?: TextMessage | null
    isOwn?: boolean
    canManage?: boolean
    /** Pin/unpin: canManage, or a member of a direct message. */
    canPin?: boolean
    canReply?: boolean
    /** React and vote in polls (AddReactions). */
    canReact?: boolean
    highlighted?: boolean
    editing?: boolean
    /** Mobile: the bottom composer is editing this message (highlight only). */
    editingInComposer?: boolean
    pendingStatus?: "queued" | "sending" | "failed" | null
    pendingError?: string
    myUserId?: string
  }>(),
  {
    compact: false,
    replied: null,
    isOwn: false,
    canManage: false,
    canPin: false,
    canReply: true,
    canReact: true,
    highlighted: false,
    editing: false,
    editingInComposer: false,
    pendingStatus: null,
    pendingError: "",
    myUserId: "",
  },
)

const emit = defineEmits<{
  reply: []
  edit: []
  delete: [skipConfirm: boolean]
  "jump-to-reply": [messageId: string]
  "save-edit": [content: string]
  "cancel-edit": []
  retry: []
  discard: []
  react: [emoji: string]
  "add-reaction": [event: MouseEvent]
  pin: [pinned: boolean]
  /** Remove the message's link previews. */
  "remove-embeds": []
  /** Mobile long press: open the message action sheet. */
  "open-actions": []
  /** Show who voted for what in this message's poll. */
  "show-voters": []
  /** Mobile long press on a reaction: show who reacted. */
  "show-reactions": [emoji: string]
  /** Author: turn the message into a community post or back. */
  community: [community: boolean]
  /** Author: pick who may edit the community post. */
  "manage-editors": []
}>()

const toolbarBtn =
  "w-8 h-8 flex items-center justify-center text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover first:rounded-l-md last:rounded-r-md transition-colors"

const usersStore = useUsersStore()
const userProfileStore = useUserProfileStore()
const permissionsStore = usePermissionsStore()
const customEmojisStore = useCustomEmojisStore()
const textChatStore = useTextChatStore()
const appStore = useAppStore()
const connectionStore = useConnectionStore()
const isMobile = computed(() => appStore.isMobile)

// Slash commands: fired reminders come from the server ("system") and may be
// dismissed by the user they remind. The /vrandom wheel spins only for a
// message that just arrived (checked once, when this item mounts).
const isSystem = computed(() => props.message.sender_id === SYSTEM_SENDER_ID)
const isMyReminder = computed(
  () =>
    props.message.command?.name === "reminder" &&
    !!props.myUserId &&
    props.message.command.reminder_for === props.myUserId,
)
const liveCommand = props.message.command
  ? textChatStore.consumeLiveCommand(props.message.id)
  : false

// --- Mobile long press ---------------------------------------------------
const canOpenActions = () => isMobile.value && !props.pendingStatus && !props.editing
const longPress = useLongPress(() => emit("open-actions"), { enabled: canOpenActions })

// --- Mobile swipe left to reply -----------------------------------------
const replySwipe = reactive({ dx: 0, armed: false, settling: false })
const swipe = createSwipeTracker({
  want: "reply",
  enabled: () =>
    isMobile.value && props.canReply && !props.pendingStatus && !props.editing && !isSystem.value,
  onStart: () => {
    longPress.cancel()
    replySwipe.settling = false
  },
  onMove: (dx) => {
    const armed = replyFires(dx)
    if (armed && !replySwipe.armed) navigator.vibrate?.(10)
    replySwipe.armed = armed
    replySwipe.dx = replyOffset(dx)
  },
  onEnd: (dx) => {
    if (replyFires(dx)) emit("reply")
    settleReplySwipe()
  },
  onCancel: settleReplySwipe,
})

let settleTimer: ReturnType<typeof setTimeout> | null = null
function settleReplySwipe() {
  replySwipe.settling = true
  replySwipe.armed = false
  replySwipe.dx = 0
  // Drop the transform once it has slid back: a lingering one would make the
  // body the containing block of fixed-position children.
  if (settleTimer) clearTimeout(settleTimer)
  settleTimer = setTimeout(() => {
    settleTimer = null
    if (!replySwipe.dx) replySwipe.settling = false
  }, 200)
}
onBeforeUnmount(() => {
  if (settleTimer) clearTimeout(settleTimer)
})

const replyBodyStyle = computed(() =>
  replySwipe.dx || replySwipe.settling
    ? {
        transform: `translateX(${replySwipe.dx}px)`,
        transition: replySwipe.settling ? "transform 180ms ease-out" : "none",
      }
    : undefined,
)
const replyIconStyle = computed(() => {
  const p = Math.min(1, -replySwipe.dx / REPLY_TRIGGER)
  return { opacity: p, transform: `translateY(-50%) scale(${0.6 + 0.4 * p})` }
})

function onPointerdown(e: PointerEvent) {
  longPress.onPointerdown(e)
  swipe.onPointerdown(e)
}
function onPointermove(e: PointerEvent) {
  longPress.onPointermove(e)
  swipe.onPointermove(e)
}
function onPointerup(e: PointerEvent) {
  longPress.onPointerup()
  swipe.onPointerup(e)
}
function onPointercancel(e: PointerEvent) {
  longPress.onPointercancel()
  swipe.onPointercancel(e)
}
function onClickCapture(e: MouseEvent) {
  longPress.onClickCapture(e)
  swipe.onClickCapture(e)
}

// --- Bot components ---------------------------------------------------------
// Files a media gallery shows leave the plain file list.
const plainAttachments = computed(() => {
  const shown = galleryAttachmentIds(props.message.components)
  return shown.size
    ? props.message.attachments.filter((a) => !shown.has(a.id))
    : props.message.attachments
})
const componentCtx = computed<BotComponentContext>(() => ({
  roomId: props.message.room_id,
  messageId: props.message.id,
  botId: props.message.sender_id,
  ephemeral: false,
  attachments: props.message.attachments,
  isOwn: props.isOwn,
  canManage: props.canManage,
  pending: !!props.pendingStatus,
}))

// --- Desktop double-click to reply ----------------------------------------
const NO_DBLCLICK_REPLY =
  "a, button, input, textarea, select, video, audio, img, [contenteditable], [data-no-long-press]"

function onDoubleClick(e: MouseEvent) {
  if (isMobile.value || !props.canReply || props.pendingStatus || props.editing || isSystem.value)
    return
  const target = e.target as Element | null
  if (target?.closest?.(NO_DBLCLICK_REPLY)) return
  // The double-click also selected a word; the reply replaces that.
  window.getSelection()?.removeAllRanges()
  emit("reply")
}

// Android also reports a long press as contextmenu (text selection / link
// callout); the action sheet replaces it. Attachments keep their own menu.
function onContextMenu(e: MouseEvent) {
  if (!canOpenActions()) return
  const target = e.target as Element | null
  if (target?.closest?.("[data-no-long-press]")) return
  e.preventDefault()
}

// --- Community posts (§7.19) ----------------------------------------------
// The server decides; this only shows the Edit button to those it accepts.
const canEdit = computed(() =>
  canEditMessage(
    props.message,
    props.myUserId,
    props.isOwn,
    permissionsStore.roleIdsOf(props.myUserId),
  ),
)
const editTitle = computed(() =>
  props.message.community && !connectionStore.isOnline ? "Editing needs a connection" : "Edit",
)
const hasCollabDraft = computed(() => !!textChatStore.collabDrafts[props.message.id])
const authorIds = computed(() => [props.message.sender_id, ...(props.message.co_author_ids ?? [])])

function nameOf(userId: string): string {
  return usersStore.displayName(userId)
}
const authorName = (m: TextMessage) => messageAuthorName(m, nameOf)

// Highlighted when it mentions you directly or through one of your roles.
// Gallery theme links render as theme cards (services/theme/links.ts), not link previews.
const themeIds = computed(() => (props.editing ? [] : themeLinkIds(props.message.content ?? "")))
const linkEmbeds = computed(() => (props.message.embeds ?? []).filter((e) => !isThemeLink(e.url)))

const mentionsMe = computed(() => {
  const me = props.myUserId
  if (!me || props.message.sender_id === me) return false
  if (props.message.mention_user_ids.includes(me)) return true
  const mine = permissionsStore.roleIdsOf(me)
  return props.message.mention_role_ids.some((id) => mine.includes(id))
})

function emojiLabel(ref: string): string {
  const emoji = resolveEmoji(ref)
  return emoji ? `:${emojiShortcode(emoji.name)}:` : ref
}

function roleName(id: string): string | undefined {
  return permissionsStore.roles.find((r) => r.id === id)?.name
}

const replyPreview = computed(() => {
  if (!props.replied) return ""
  const text = markupToPlain(parseMessage(messageText(props.replied)), (kind, id) =>
    kind === "user" ? nameOf(id) : (roleName(id) ?? "unknown-role"),
  ).slice(0, 200)
  if (text) return text
  if (props.replied.poll) return `📊 ${emojiTextToPlain(props.replied.poll.question)}`
  if (props.replied.gif) return "GIF"
  const n = props.replied.attachments.length
  return n ? `📎 ${n === 1 ? props.replied.attachments[0].filename : `${n} files`}` : ""
})

// --- Inline edit -------------------------------------------------------
// The textarea shows custom emojis as :shortcode: and saves tokens.
const draft = ref("")
const editError = ref("")
let editMentions: MentionMap = new Map()
const editInput = useTemplateRef<HTMLTextAreaElement>("editInput")

function autosize() {
  const el = editInput.value
  if (!el) return
  el.style.height = "auto"
  el.style.height = `${Math.min(el.scrollHeight, 300)}px`
}

watch(
  () => props.editing,
  async (editing) => {
    if (!editing) return
    const start = editDraftFor(props.message.content, (id) => usersStore.knownName(id), roleName)
    editMentions = start.mentions
    draft.value = start.text
    editError.value = ""
    await nextTick()
    autosize()
    const el = editInput.value
    el?.focus()
    el?.setSelectionRange(draft.value.length, draft.value.length)
  },
  { immediate: true },
)

// Enter saves on desktop; on mobile it inserts a newline (Save button saves).
function onEditEnter(e: KeyboardEvent) {
  if (isMobile.value || e.isComposing) return
  e.preventDefault()
  void saveEdit()
}

async function saveEdit() {
  const text = draft.value.trim()
  // Custom emojis load on demand: resolve typed :shortcode:s before encoding.
  await customEmojisStore.resolveShortcodes(extractShortcodes(text))
  const result = buildEdit(props.message, text, editMentions, (code) =>
    customEmojisStore.idForShortcode(code),
  )
  if ("error" in result) editError.value = result.error
  else if ("unchanged" in result) emit("cancel-edit")
  else emit("save-edit", result.content)
}

function copyText() {
  void navigator.clipboard?.writeText(emojiTextToPlain(messageText(props.message)))
}
</script>

<style scoped>
/* The global *:focus-visible outline (style.css) is unlayered, so it beats
   Tailwind's layered outline utilities; the surrounding box shows focus. */
.edit-input:focus-visible {
  outline: none;
}
.message-flash {
  animation: message-flash 2s ease-out;
}
/* Long press opens the action sheet instead of selecting text. */
.touch-message {
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

@keyframes message-flash {
  0%,
  40% {
    background-color: color-mix(in srgb, var(--orb-accent) 22%, transparent);
  }
  100% {
    background-color: transparent;
  }
}

/* Community post: a card, so it reads as a shared document. Its border
   comes from the accent so it stays apart from mentions (amber). */
.community-post {
  --community-card-bg: var(--orb-bg-secondary);
  margin: 0.5rem 0.75rem;
  border: 1px solid color-mix(in srgb, var(--orb-accent) 30%, var(--orb-border));
  border-radius: 0.5rem;
  background-color: var(--community-card-bg);
  padding-top: 0.75rem;
  padding-bottom: 0.75rem;
}

.mention-me {
  background-color: var(--orb-mention-bg);
  box-shadow: inset 2px 0 0 var(--orb-mention-border);
}

/* Being edited in the bottom composer (mobile). */
.editing-in-composer {
  background-color: color-mix(in srgb, var(--orb-accent) 12%, transparent);
  box-shadow: inset 3px 0 0 var(--orb-accent);
}

/* Pinned: accent tint so it reads apart from the amber mention highlight. */
.pinned-message {
  background-color: color-mix(in srgb, var(--orb-accent) 7%, transparent);
  box-shadow: inset 2px 0 0 var(--orb-accent);
}

@media (prefers-reduced-motion: reduce) {
  .message-flash {
    animation: none;
    background-color: color-mix(in srgb, var(--orb-accent) 15%, transparent);
  }
}
</style>
