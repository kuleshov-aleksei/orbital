<template>
  <div class="orb-chat relative flex-1 min-h-0">
    <div
      ref="scroller"
      class="h-full overflow-y-auto overflow-x-hidden pb-4 [overflow-anchor:none]"
      data-testid="text-message-list"
      @scroll.passive="onScroll">
      <!-- Channel start -->
      <div
        v-if="!view.hasMoreBefore && !view.loading"
        class="px-4 pt-8 pb-4"
        data-testid="channel-start">
        <template v-if="dmOtherId">
          <button
            type="button"
            class="block rounded-full mb-3"
            :aria-label="`${usersStore.displayName(dmOtherId)} profile`"
            @click.stop="userProfileStore.openFromEvent(dmOtherId, $event)">
            <UserAvatar :user-id="dmOtherId" :size="64" :show-status="false" />
          </button>
          <h2 class="text-2xl font-bold text-theme-text-primary">
            <button
              type="button"
              class="hover:underline"
              @click.stop="userProfileStore.openFromEvent(dmOtherId, $event)">
              {{ usersStore.displayName(dmOtherId) }}
            </button>
          </h2>
          <p class="text-sm text-theme-text-muted mt-1">
            This is the start of your direct messages. Only the two of you can read them.
          </p>
        </template>
        <template v-else>
          <div
            class="w-16 h-16 rounded-full bg-theme-bg-tertiary flex items-center justify-center mb-3">
            <TextChannelIcon :room-id="roomId" class="w-9 h-9 text-theme-text-secondary" />
          </div>
          <h2 class="text-2xl font-bold text-theme-text-primary">
            Welcome to #<EmojiText :text="channelName" />
          </h2>
          <p class="text-sm text-theme-text-muted mt-1">This is the start of the channel.</p>
        </template>
      </div>
      <div v-else-if="view.loadingOlder" class="py-3 flex justify-center">
        <PhSpinner class="w-5 h-5 animate-spin text-theme-text-muted" />
      </div>
      <div v-else class="h-6" />

      <template v-for="item in timeline" :key="item.key">
        <div
          v-if="item.kind === 'day'"
          class="flex items-center gap-2 px-4 my-3 text-[11px] font-semibold text-theme-text-muted select-none"
          role="separator">
          <div class="flex-1 h-px bg-theme-border" />
          <span>{{ formatDay(item.ts) }}</span>
          <div class="flex-1 h-px bg-theme-border" />
        </div>
        <div
          v-else-if="item.kind === 'new'"
          ref="divider"
          class="flex items-center gap-2 px-4 my-2 text-[11px] font-bold text-theme-danger select-none"
          role="separator"
          data-testid="new-messages-divider">
          <div class="flex-1 h-px bg-theme-danger-fill/70" />
          <span>New messages</span>
        </div>
        <EphemeralMessage
          v-else-if="item.kind === 'line' && item.line.kind === 'ephemeral'"
          :ephemeral="item.line.ephemeral"
          :channel-name="channelName" />
        <div
          v-else-if="item.kind === 'line' && item.line.kind === 'pin'"
          class="flex items-center gap-2 px-4 py-1 ml-[52px] text-xs text-theme-text-muted"
          data-testid="pin-system-line">
          <PhPushPin class="w-3.5 h-3.5 flex-shrink-0" weight="fill" />
          <span>
            <span class="font-semibold" :style="permissionsStore.nameStyleOf(item.line.user_id)">{{
              nameOf(item.line.user_id)
            }}</span>
            pinned
            <button
              type="button"
              class="font-semibold text-theme-text-secondary hover:underline"
              @click="textChatStore.jumpToMessage(roomId, item.line.message_id)">
              a message</button
            >.
          </span>
        </div>
        <MessageItem
          v-else-if="item.kind === 'message'"
          :message="item.message"
          :compact="item.compact"
          :replied="item.message.reply_to_id ? (repliedOf(item.message.reply_to_id) ?? null) : null"
          :is-own="item.message.sender_id === myUserId"
          :can-manage="canManage"
          :can-pin="canPin"
          :can-reply="canSend"
          :can-react="canReact"
          :highlighted="view.highlightId === item.message.id"
          :editing="textChatStore.editingId === item.message.id && !editsInComposer(item.message)"
          :editing-in-composer="
            textChatStore.editingId === item.message.id && editsInComposer(item.message)
          "
          :pending-status="pendingById.get(item.message.id)?.status ?? null"
          :pending-error="pendingById.get(item.message.id)?.error"
          :my-user-id="myUserId"
          @react="(emoji) => textChatStore.toggleReaction(item.message.id, emoji)"
          @add-reaction="(e) => openReactionPicker(item.message.id, e)"
          @open-actions="actionsFor = item.message"
          @pin="(pinned) => textChatStore.setPinned(item.message.id, pinned)"
          @community="(on) => textChatStore.setCommunity(item.message.id, on)"
          @manage-editors="editorsFor = item.message.id"
          @remove-embeds="textChatStore.suppressEmbeds(item.message.id)"
          @reply="textChatStore.startReply(item.message)"
          @edit="textChatStore.startEdit(item.message.id)"
          @delete="(skip) => requestDelete(item.message, skip)"
          @jump-to-reply="(id) => textChatStore.jumpToMessage(roomId, id)"
          @save-edit="(content) => textChatStore.editMessage(item.message.id, content)"
          @cancel-edit="textChatStore.cancelEdit()"
          @retry="textChatStore.retrySend(item.message.id)"
          @discard="textChatStore.discardPending(item.message.id)"
          @show-voters="votersFor = item.message.id"
          @show-reactions="(emoji) => (reactionsFor = { messageId: item.message.id, emoji })" />
      </template>

      <div v-if="view.loadingNewer" class="py-3 flex justify-center">
        <PhSpinner class="w-5 h-5 animate-spin text-theme-text-muted" />
      </div>
    </div>

    <div
      v-if="view.loading && !view.messages.length"
      class="absolute inset-0 flex items-center justify-center">
      <PhSpinner class="w-6 h-6 animate-spin text-theme-text-muted" />
    </div>
    <div
      v-else-if="view.error"
      class="absolute inset-x-0 top-4 mx-auto w-fit px-4 py-2 rounded-lg bg-theme-danger-tint/60 border border-theme-danger-tint text-sm text-theme-danger">
      {{ view.error }}
      <button type="button" class="ml-2 underline" @click="textChatStore.openChannel(roomId)">
        Retry
      </button>
    </div>

    <button
      v-if="showJumpToPresent"
      type="button"
      class="orb-button orb-button-primary absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-theme-accent text-theme-text-on-accent text-xs font-semibold shadow-lg hover:bg-theme-accent-hover flex items-center gap-1"
      data-testid="jump-to-present"
      @click="jumpToPresent">
      Jump to present
      <PhArrowDown class="w-3.5 h-3.5" />
    </button>

    <Teleport v-if="reactionPicker" to="body">
      <div
        class="fixed inset-0 z-40"
        :class="{ 'bg-black/50': appStore.isMobile }"
        @pointerdown="closeReactionPicker" />
      <div
        v-if="appStore.isMobile"
        class="reaction-picker-docked fixed inset-x-2 z-50"
        data-testid="reaction-picker-docked">
        <EmojiPicker @select="pickReaction" @close="closeReactionPicker" />
      </div>
      <div
        v-else
        class="fixed z-50 w-[352px]"
        :style="{ top: `${reactionPicker.top}px`, left: `${reactionPicker.left}px` }">
        <EmojiPicker @select="pickReaction" @close="closeReactionPicker" />
      </div>
    </Teleport>

    <MessageActionSheet
      :message="actionsFor"
      :is-own="actionsFor?.sender_id === myUserId"
      :can-manage="canManage"
      :can-pin="canPin"
      :can-reply="canSend"
      :can-react="canReact"
      @close="actionsFor = null"
      @react="(emoji) => withActionsMessage((m) => textChatStore.toggleReaction(m.id, emoji))"
      @add-reaction="withActionsMessage((m) => openReactionPicker(m.id))"
      @reply="withActionsMessage((m) => textChatStore.startReply(m))"
      @edit="withActionsMessage((m) => textChatStore.startEdit(m.id))"
      @pin="(pinned) => withActionsMessage((m) => textChatStore.setPinned(m.id, pinned))"
      @copy="withActionsMessage(copyMessage)"
      @community="(on) => withActionsMessage((m) => textChatStore.setCommunity(m.id, on))"
      @manage-editors="withActionsMessage((m) => (editorsFor = m.id))"
      @delete="withActionsMessage((m) => requestDelete(m, false))" />

    <CommunityEditorsModal
      v-if="editorsMessage"
      :message="editorsMessage"
      @close="editorsFor = null" />

    <PollVotersModal v-if="votersPoll" :poll="votersPoll" @close="votersFor = null" />

    <ReactionsModal
      v-if="reactionsFor && shownReactions.length"
      :reactions="shownReactions"
      :initial-emoji="reactionsFor.emoji"
      :my-user-id="myUserId"
      @close="reactionsFor = null" />

    <DeleteMessageModal
      v-if="deleting"
      :message="deleting"
      @close="deleting = null"
      @confirm="confirmDelete" />
  </div>
</template>

<script setup lang="ts">
import { messageText } from "@/utils/messageAuthor"
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue"
import { PhArrowDown, PhPushPin, PhSpinner } from "@phosphor-icons/vue"
import TextChannelIcon from "@/components/textchat/TextChannelIcon.vue"
import UserAvatar from "@/components/UserAvatar.vue"
import EmojiText from "@/components/common/EmojiText.vue"
import EmojiPicker from "@/components/EmojiPicker.vue"
import {
  useAppStore,
  useDirectMessagesStore,
  usePermissionsStore,
  useUserProfileStore,
  useUsersStore,
} from "@/stores"
import { emojiTextToPlain, type EmojiPickOptions } from "@/services/emoji"
import MessageItem from "./MessageItem.vue"
import MessageActionSheet from "./MessageActionSheet.vue"
import DeleteMessageModal from "./DeleteMessageModal.vue"
import CommunityEditorsModal from "./community/CommunityEditorsModal.vue"
import PollVotersModal from "./polls/PollVotersModal.vue"
import ReactionsModal from "./ReactionsModal.vue"
import { useTextChatStore, type ChannelView, type PendingTextMessage } from "@/stores/textChat"
import { wsService } from "@/services/websocket"
import { buildTimeline, formatDay } from "@/utils/messageGrouping"
import EphemeralMessage from "./EphemeralMessage.vue"
import type { TextMessage, TextPoll, TextPollInput } from "@/types/textChat"

const props = defineProps<{
  roomId: string
  channelName: string
  view: ChannelView
  pending: PendingTextMessage[]
  myUserId: string
  canManage: boolean
  /** Pin/unpin (canManage, or a member of a direct message). */
  canPin: boolean
  canSend: boolean
  /** React and vote in polls (AddReactions; works in read-only channels). */
  canReact: boolean
}>()

const textChatStore = useTextChatStore()
const permissionsStore = usePermissionsStore()
const usersStore = useUsersStore()
const userProfileStore = useUserProfileStore()
const dmStore = useDirectMessagesStore()
/** The other person when this is a direct message. */
const dmOtherId = computed(() => dmStore.otherUserId(props.roomId))
const appStore = useAppStore()
/** Mobile edits plain messages in the bottom composer (MessageComposer);
 * community posts keep their live co-editor in the list. */
function editsInComposer(message: TextMessage): boolean {
  return appStore.isMobile && !message.community
}

function nameOf(userId: string): string {
  return usersStore.displayName(userId)
}
const scroller = useTemplateRef<HTMLDivElement>("scroller")
const divider = useTemplateRef<HTMLDivElement[]>("divider")

const LOAD_THRESHOLD_PX = 400
const BOTTOM_THRESHOLD_PX = 40

// Optimistic messages render after the real ones, styled as pending.
const pendingAsMessages = computed<TextMessage[]>(() =>
  props.view.hasMoreAfter
    ? []
    : props.pending.map((p) => ({
        id: p.nonce,
        seq: Number.MAX_SAFE_INTEGER,
        room_id: p.room_id,
        sender_id: props.myUserId,
        content: p.content,
        created_at_ts: p.created_at_ts,
        edited_at_ts: null,
        reply_to_id: p.reply_to_id,
        mention_user_ids: [],
        mention_role_ids: [],
        reactions: [],
        pinned: false,
        pinned_at_ts: null,
        pinned_by: null,
        attachments: p.attachments,
        gif: p.gif ?? null,
        ...(p.poll ? { poll: pendingPoll(p.poll) } : {}),
        ...(p.community ? { community: true, co_author_ids: [] } : {}),
      })),
)

/** How a poll not sent yet looks: no votes, nothing to click. */
function pendingPoll(input: TextPollInput): TextPoll {
  return {
    question: input.question,
    options: input.options.map((text, i) => ({ id: `o${i + 1}`, text })),
    multiple: input.multiple,
    anonymous: input.anonymous,
    allow_change: input.allow_change,
    closes_at_ts: input.closes_at_ts,
    closed: false,
    closed_at_ts: null,
    closed_by: null,
    voter_count: 0,
    my_votes: [],
    results_visible: false,
  }
}

// The poll whose voters are shown; looked up live so new votes appear.
// Who reacted (mobile long press on a reaction). Live: the sheet follows
// reaction updates and closes once the message or its last reaction is gone.
const reactionsFor = ref<{ messageId: string; emoji: string } | null>(null)
const shownReactions = computed(
  () => props.view.messages.find((m) => m.id === reactionsFor.value?.messageId)?.reactions ?? [],
)
// Forget it once closed that way, so a later reaction doesn't reopen it.
watch(
  () => shownReactions.value.length,
  (n) => {
    if (n === 0) reactionsFor.value = null
  },
)

// The community post whose editors are being picked (looked up live).
const editorsFor = ref<string | null>(null)
const editorsMessage = computed(
  () => props.view.messages.find((m) => m.id === editorsFor.value) ?? null,
)

const votersFor = ref<string | null>(null)
const votersPoll = computed(
  () => props.view.messages.find((m) => m.id === votersFor.value)?.poll ?? null,
)
const pendingById = computed(() => new Map(props.pending.map((p) => [p.nonce, p])))

// Pin lines only make sense next to the newest messages.
const systemLines = computed(() =>
  props.view.hasMoreAfter ? [] : (textChatStore.systemLines[props.roomId] ?? []),
)

const timeline = computed(() =>
  buildTimeline(
    [...props.view.messages, ...pendingAsMessages.value],
    props.view.dividerSeq,
    systemLines.value,
  ),
)

function repliedOf(id: string): TextMessage | undefined {
  return (
    props.view.replied[id] ?? props.view.messages.find((m) => m.id === id) // parent may be on screen
  )
}

// --- Scroll state --------------------------------------------------------

const distanceFromBottom = ref(0)
const showJumpToPresent = computed(
  () =>
    props.view.hasMoreAfter ||
    distanceFromBottom.value > (scroller.value?.clientHeight ?? 600) * 1.5,
)

function measure() {
  const el = scroller.value
  if (!el) return
  distanceFromBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight
  textChatStore.setAtBottom(
    props.roomId,
    distanceFromBottom.value < BOTTOM_THRESHOLD_PX && !props.view.hasMoreAfter,
  )
}

/** Keeps the first visible message in place while content changes above it. */
async function withAnchor(update: () => Promise<void> | void) {
  const el = scroller.value
  if (!el) return update()
  const box = el.getBoundingClientRect()
  let anchor: HTMLElement | null = null
  for (const node of el.querySelectorAll<HTMLElement>("[data-message-id]")) {
    if (node.getBoundingClientRect().bottom > box.top) {
      anchor = node
      break
    }
  }
  const id = anchor?.dataset.messageId
  const before = anchor?.getBoundingClientRect().top ?? 0
  await update()
  await nextTick()
  if (!id) return
  const same = el.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`)
  if (same) el.scrollTop += same.getBoundingClientRect().top - before
}

let scrollFrame = 0
function onScroll() {
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0
    measure()
    maybeLoad()
    updateReadPosition()
  })
}

function maybeLoad() {
  const el = scroller.value
  if (!el || props.view.loading) return
  if (el.scrollTop < LOAD_THRESHOLD_PX && props.view.hasMoreBefore && !props.view.loadingOlder) {
    void withAnchor(() => textChatStore.loadOlder(props.roomId))
  } else if (
    distanceFromBottom.value < LOAD_THRESHOLD_PX &&
    props.view.hasMoreAfter &&
    !props.view.loadingNewer
  ) {
    void withAnchor(() => textChatStore.loadNewer(props.roomId))
  }
}

/**
 * Reports the newest message the user has actually seen: window focused and
 * the session active (visible, used in the last 10 minutes). A hidden or idle
 * session still gets live messages; marking them read would make the server
 * remove the push it just sent (an Android WebView keeps focus after the
 * screen locks).
 */
function updateReadPosition() {
  const el = scroller.value
  if (!el || !document.hasFocus() || !wsService.isClientActive() || !props.view.messages.length)
    return
  const bottom = el.getBoundingClientRect().bottom
  const nodes = el.querySelectorAll<HTMLElement>("[data-message-id]")
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (nodes[i].getBoundingClientRect().top < bottom) {
      const id = nodes[i].dataset.messageId
      const msg = props.view.messages.find((m) => m.id === id)
      if (msg) textChatStore.markRead(props.roomId, msg.seq)
      return
    }
  }
}

function scrollToBottom() {
  const el = scroller.value
  if (el) el.scrollTop = el.scrollHeight
}

// Media has no stable size until its bytes arrive, so it can grow the list
// after a scroll-to-bottom already ran (the open scroll, a send). While the
// user is still at the bottom, keep the newest message in view. `load` and
// `loadeddata` don't bubble, hence the capture listener on the scroller.
// atBottom is the pre-load value: a late load fires no scroll event.
let repinFrame = 0

function onContentMediaLoad(event: Event) {
  if (repinFrame) return
  const target = event.target
  if (!(target instanceof HTMLElement) || !target.closest("[data-message-id]")) return
  if (!props.view.atBottom) return
  repinFrame = requestAnimationFrame(() => {
    repinFrame = 0
    scrollToBottom()
    measure()
    updateReadPosition()
  })
}

// Scroll requests from the store (open, jump, send).
watch(
  () => props.view.scrollRequest,
  async (req) => {
    if (!req) return
    await nextTick()
    const el = scroller.value
    if (!el) return
    if (req.kind === "bottom") {
      scrollToBottom()
    } else if (req.kind === "divider") {
      const d = divider.value?.[0]
      if (d) el.scrollTop = Math.max(0, d.offsetTop - el.clientHeight * 0.25)
      else scrollToBottom()
    } else {
      const node = el.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(req.id)}"]`)
      node?.scrollIntoView({ block: "center" })
      if (req.highlight) {
        const id = req.id
        setTimeout(() => textChatStore.clearHighlight(props.roomId, id), 2000)
      }
    }
    textChatStore.consumeScrollRequest(props.roomId)
    measure()
    updateReadPosition()
  },
  { immediate: true },
)

// Live messages: stick to the bottom when the user was there.
watch(
  () => [
    props.view.messages.length,
    props.pending.length,
    props.view.messages[props.view.messages.length - 1]?.id,
    systemLines.value.length,
  ],
  async () => {
    const stick = props.view.atBottom
    await nextTick()
    if (stick) scrollToBottom()
    measure()
    updateReadPosition()
  },
)

// The list shrinks when the on-screen keyboard opens (Android) or the composer
// grows. scrollTop doesn't change then, so the newest messages would slide
// under the composer: stay at the bottom if the user was there, otherwise
// keep the message at the bottom edge in place.
let resizeObserver: ResizeObserver | null = null
let lastClientHeight = 0

function onScrollerResize() {
  const el = scroller.value
  // 0 = hidden by v-show (mobile side panel): nothing to keep in view.
  if (!el || el.clientHeight === 0 || el.clientHeight === lastClientHeight) return
  const delta = lastClientHeight - el.clientHeight
  lastClientHeight = el.clientHeight
  // atBottom is still the pre-resize value: a resize alone fires no scroll event.
  if (props.view.atBottom) scrollToBottom()
  else el.scrollTop += delta
  measure()
  updateReadPosition()
}

function onFocus() {
  updateReadPosition()
}

// Back from hidden or idle: what is on screen now counts as read. The input
// listener runs after wsService's own (registered at import), which refreshes
// the activity first.
function onVisibilityChange() {
  if (!document.hidden) updateReadPosition()
}

onMounted(() => {
  window.addEventListener("focus", onFocus)
  document.addEventListener("visibilitychange", onVisibilityChange)
  window.addEventListener("pointerdown", onFocus, { passive: true, capture: true })
  window.addEventListener("keydown", onFocus, { passive: true, capture: true })
  measure()
  if (scroller.value) {
    lastClientHeight = scroller.value.clientHeight
    resizeObserver = new ResizeObserver(onScrollerResize)
    resizeObserver.observe(scroller.value)
    scroller.value.addEventListener("load", onContentMediaLoad, true)
    scroller.value.addEventListener("loadeddata", onContentMediaLoad, true)
  }
})
onBeforeUnmount(() => {
  window.removeEventListener("focus", onFocus)
  document.removeEventListener("visibilitychange", onVisibilityChange)
  window.removeEventListener("pointerdown", onFocus, { capture: true })
  window.removeEventListener("keydown", onFocus, { capture: true })
  if (scrollFrame) cancelAnimationFrame(scrollFrame)
  if (repinFrame) cancelAnimationFrame(repinFrame)
  scroller.value?.removeEventListener("load", onContentMediaLoad, true)
  scroller.value?.removeEventListener("loadeddata", onContentMediaLoad, true)
  resizeObserver?.disconnect()
})

function jumpToPresent() {
  void textChatStore.jumpToPresent(props.roomId)
}

// --- Reactions -------------------------------------------------------------

const PICKER_W = 352
const PICKER_H = 420
const reactionPicker = ref<{ messageId: string; top: number; left: number } | null>(null)

// On mobile the picker is docked to the bottom of the screen (see template).
function openReactionPicker(messageId: string, event?: MouseEvent) {
  if (!event || appStore.isMobile) {
    reactionPicker.value = { messageId, top: 0, left: 0 }
    return
  }
  const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect()
  const x = rect ? rect.right - PICKER_W : event.clientX - PICKER_W
  const y = rect ? rect.bottom + 4 : event.clientY
  reactionPicker.value = {
    messageId,
    left: Math.max(8, Math.min(x, window.innerWidth - PICKER_W - 8)),
    top: y + PICKER_H > window.innerHeight - 8 ? Math.max(8, (rect?.top ?? y) - PICKER_H - 4) : y,
  }
}

function closeReactionPicker() {
  reactionPicker.value = null
}

function pickReaction(emoji: string, opts?: EmojiPickOptions) {
  if (reactionPicker.value) textChatStore.toggleReaction(reactionPicker.value.messageId, emoji)
  // Shift-picks keep the picker open to add several reactions.
  if (!opts?.keepOpen) closeReactionPicker()
}

// --- Mobile action sheet (long press) --------------------------------------

const actionsFor = ref<TextMessage | null>(null)
const actionsIsPending = computed(
  () => !!actionsFor.value && pendingById.value.has(actionsFor.value.id),
)

function withActionsMessage(fn: (m: TextMessage) => void) {
  const m = actionsFor.value
  if (m && !actionsIsPending.value) fn(m)
}

function copyMessage(m: TextMessage) {
  void navigator.clipboard?.writeText(emojiTextToPlain(messageText(m)))
}

// --- Delete ----------------------------------------------------------------

const deleting = ref<TextMessage | null>(null)

function requestDelete(message: TextMessage, skipConfirm: boolean) {
  if (skipConfirm) textChatStore.deleteMessage(message.id)
  else deleting.value = message
}

function confirmDelete() {
  if (deleting.value) textChatStore.deleteMessage(deleting.value.id)
  deleting.value = null
}

defineExpose({ scrollToBottom })
</script>

<style scoped>
.reaction-picker-docked {
  bottom: calc(0.5rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)));
}
</style>
