<template>
  <section
    ref="section"
    class="flex-1 flex flex-col min-h-0 min-w-0 bg-theme-bg-primary"
    :class="{ 'chat-swipe-surface': appStore.isMobile }"
    :style="backSwipeStyle"
    data-testid="text-channel-view"
    @keydown.escape="onEscape"
    @pointerdown="backSwipe.onPointerdown"
    @pointermove="backSwipe.onPointermove"
    @pointerup="backSwipe.onPointerup"
    @pointercancel="backSwipe.onPointercancel"
    @click.capture="backSwipe.onClickCapture">
    <header
      class="orb-header flex items-center gap-3 px-4 h-16 flex-shrink-0 border-b border-theme-border bg-theme-bg-secondary">
      <button
        v-if="appStore.isMobile"
        type="button"
        class="text-theme-text-muted hover:text-theme-text-primary"
        title="Back to channel list"
        data-testid="back-to-rooms"
        @click="backToList">
        <PhArrowLeft class="w-5 h-5" />
      </button>
      <template v-if="dmOtherId">
        <UserAvatar :user-id="dmOtherId" :size="28" :status="dmPresence" class="flex-shrink-0" />
        <div class="min-w-0 leading-tight">
          <h1
            class="font-semibold text-theme-text-primary truncate"
            data-testid="text-channel-title">
            {{ usersStore.displayName(dmOtherId) }}
          </h1>
          <p class="text-xs text-theme-text-muted truncate" data-testid="dm-presence">
            {{ PRESENCE_LABELS[dmPresence] }}
          </p>
        </div>
      </template>
      <template v-else>
        <TextChannelIcon
          :room-id="channel.id"
          class="w-5 h-5 text-theme-text-muted flex-shrink-0" />
        <h1
          class="font-semibold text-theme-text-primary truncate min-w-0"
          data-testid="text-channel-title">
          <EmojiText :text="channel.name" pausable />
        </h1>
      </template>
      <span
        v-if="!textChatStore.available"
        class="text-xs px-2 py-0.5 rounded-full bg-theme-warning-tint/50 text-theme-warning flex-shrink-0">
        Chat unavailable
      </span>

      <div class="ml-auto flex items-center gap-1 flex-shrink-0">
        <ChannelNotifyMenu v-if="!mobileSearchOpen" :room-id="channel.id" />
        <button
          v-if="dmOtherId && !mobileSearchOpen"
          type="button"
          :class="[headerBtn, dmBlocked ? headerBtnActive : '']"
          :title="dmBlocked ? 'Unblock' : 'Block'"
          :aria-label="dmBlocked ? 'Unblock' : 'Block'"
          :aria-pressed="dmBlocked"
          data-testid="dm-block-button"
          @click="toggleBlock">
          <PhProhibit class="w-5 h-5" />
        </button>
        <button
          v-if="!mobileSearchOpen"
          type="button"
          :class="[headerBtn, textChatStore.sidePanel === 'pins' ? headerBtnActive : '']"
          title="Pinned messages"
          aria-label="Pinned messages"
          :aria-pressed="textChatStore.sidePanel === 'pins'"
          data-testid="pins-button"
          @click="textChatStore.toggleSidePanel('pins')">
          <PhPushPin class="w-5 h-5" />
        </button>
        <SearchBox
          v-if="!appStore.isMobile || textChatStore.sidePanel === 'search'"
          ref="searchBox"
          class="ml-1"
          @open="textChatStore.sidePanel = 'search'"
          @close="onSearchClosed" />
        <button
          v-else
          type="button"
          :class="headerBtn"
          title="Search"
          aria-label="Search"
          @click="openSearch">
          <PhMagnifyingGlass class="w-5 h-5" />
        </button>
        <button
          v-if="appStore.isMobile"
          type="button"
          :class="headerBtn"
          title="Members"
          aria-label="Members"
          @click="appStore.toggleMobileUserSidebar()">
          <PhUsers class="w-5 h-5" />
        </button>
      </div>
    </header>

    <div class="flex-1 flex min-h-0">
      <div
        v-show="!(appStore.isMobile && textChatStore.sidePanel)"
        class="flex-1 flex flex-col min-h-0 min-w-0">
        <MessageList
          v-if="view"
          :room-id="channel.id"
          :channel-name="channel.name"
          :view="view"
          :pending="textChatStore.activePending"
          :my-user-id="userStore.userId ?? ''"
          :can-manage="canManage"
          :can-pin="canPin"
          :can-send="canSend"
          :can-react="canReact" />

        <div
          v-if="textChatStore.lastError"
          class="mx-4 mb-1 px-3 py-1.5 rounded-md bg-theme-danger-tint/50 border border-theme-danger-tint text-xs text-theme-danger flex items-center gap-2"
          role="alert">
          <span class="flex-1">{{ textChatStore.lastError }}</span>
          <button type="button" aria-label="Dismiss" @click="textChatStore.clearError()">
            <PhX class="w-3.5 h-3.5" />
          </button>
        </div>

        <p
          v-if="dmOtherId && !canSend"
          class="mx-4 mb-1 text-xs text-theme-text-muted"
          data-testid="dm-cannot-send">
          {{ dmCannotSendReason }}
        </p>
        <!-- Who's typing floats over the message list's bottom padding, so
             the composer row stays as tall as the user panel beside it. -->
        <div class="relative flex-shrink-0">
          <TypingIndicator :room-id="channel.id" class="absolute left-0 bottom-full max-w-full" />
          <MessageComposer
            ref="composer"
            :room-id="channel.id"
            :channel-name="channel.name"
            :can-send="canSend"
            :my-user-id="userStore.userId ?? ''"
            @edit-last="editLast"
            @escape="leaveChannel" />
        </div>
      </div>

      <PinsPanel
        v-if="textChatStore.sidePanel === 'pins'"
        :pins="textChatStore.pins[channel.id] ?? []"
        :loading="textChatStore.pinsLoading"
        :can-manage="canPin"
        @close="textChatStore.closeSidePanel()"
        @jump="jumpFromPanel(channel.id, $event)"
        @unpin="(id) => textChatStore.setPinned(id, false)" />
      <SearchPanel
        v-else-if="textChatStore.sidePanel === 'search'"
        @close="textChatStore.closeSidePanel()"
        @jump="(m) => jumpFromPanel(m.room_id, m.id)" />
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  useTemplateRef,
  watch,
} from "vue"
import {
  PhArrowLeft,
  PhMagnifyingGlass,
  PhProhibit,
  PhPushPin,
  PhUsers,
  PhX,
} from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import TextChannelIcon from "@/components/textchat/TextChannelIcon.vue"
import EmojiText from "@/components/common/EmojiText.vue"
import MessageList from "@/components/textchat/MessageList.vue"
import MessageComposer from "@/components/textchat/MessageComposer.vue"
import ChannelNotifyMenu from "@/components/textchat/ChannelNotifyMenu.vue"
import PinsPanel from "@/components/textchat/PinsPanel.vue"
import SearchBox from "@/components/textchat/SearchBox.vue"
import SearchPanel from "@/components/textchat/SearchPanel.vue"
import TypingIndicator from "@/components/textchat/TypingIndicator.vue"
import {
  useAppStore,
  useDirectMessagesStore,
  usePermissionsStore,
  useTextChatStore,
  useUserStore,
  useUsersStore,
} from "@/stores"
import { PRESENCE_LABELS } from "@/stores/users"
import { Permission } from "@/types/permissions"
import { isCapacitor } from "@/services/platform"
import { isMobileBrowser } from "@/services/pwa"
import { backOutcome, createSwipeTracker } from "@/components/textchat/chatSwipe"
import type { Room } from "@/types"

const props = defineProps<{ channel: Room }>()

const headerBtn =
  "w-8 h-8 flex items-center justify-center rounded text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"
const headerBtnActive = "text-theme-text-primary bg-theme-bg-hover"

const textChatStore = useTextChatStore()
const permissionsStore = usePermissionsStore()
const userStore = useUserStore()
const appStore = useAppStore()
const composer = useTemplateRef<InstanceType<typeof MessageComposer>>("composer")
const searchBox = useTemplateRef<InstanceType<typeof SearchBox>>("searchBox")
const section = useTemplateRef<HTMLElement>("section")

const view = computed(() => textChatStore.views[props.channel.id] ?? null)
// On a phone the open search box needs the header's width for itself.
const mobileSearchOpen = computed(() => appStore.isMobile && textChatStore.sidePanel === "search")

// UX hints only; the backend checks every send/delete/pin.
const canSend = computed(() =>
  permissionsStore.can(Permission.SendMessages, { roomId: props.channel.id }),
)
// Reactions and poll votes have their own bit, so read-only channels allow them.
const canReact = computed(() =>
  permissionsStore.can(Permission.AddReactions, { roomId: props.channel.id }),
)
const canManage = computed(() =>
  permissionsStore.can(Permission.ManageMessages, { roomId: props.channel.id }),
)

// Direct messages: titled after the other person; both members may pin.
const dmStore = useDirectMessagesStore()
const usersStore = useUsersStore()
const dmOtherId = computed(() =>
  props.channel.type === "dm" ? dmStore.otherUserId(props.channel.id) : null,
)
const dmPresence = computed(() =>
  dmOtherId.value ? usersStore.presenceOf(dmOtherId.value) : "offline",
)
const canPin = computed(() => canManage.value || !!dmOtherId.value)
const dmBlocked = computed(() => !!dmOtherId.value && dmStore.isBlocked(dmOtherId.value))
const dmCannotSendReason = computed(() => {
  const other = dmOtherId.value
  if (!other) return ""
  if (dmBlocked.value) return "You blocked this user. Unblock them to send messages."
  if (!usersStore.allUsers.some((u) => u.id === other))
    return "This account was deleted. You can still read the conversation."
  return "You can't send messages in this conversation."
})
async function toggleBlock() {
  const other = dmOtherId.value
  if (!other) return
  try {
    await dmStore.setBlocked(other, !dmBlocked.value)
  } catch (error) {
    appStore.setError(`Failed to change the block: ${(error as Error).message}`)
  }
}

function editLast() {
  // Command results and polls can't be edited.
  const mine = view.value?.messages.filter(
    (m) => m.sender_id === userStore.userId && !m.command && !m.poll,
  )
  const last = mine?.[mine.length - 1]
  if (last) textChatStore.startEdit(last.id)
}

function onEscape(event: KeyboardEvent) {
  // Inner handlers (edit box, picker, reply bar, search) prevent first.
  if (event.defaultPrevented) return
  // The docked emoji/GIF panel closes before the channel does.
  if (appStore.isMobile && textChatStore.composerPanel) {
    textChatStore.closeComposerPanel()
    return
  }
  leaveChannel()
}

// Escape with nothing else to close: mark read and go back to the welcome
// screen (or the call view, which stays mounted while a call is active).
function leaveChannel() {
  textChatStore.markChannelRead(props.channel.id)
  textChatStore.closeChannel()
  if (appStore.isMobile) appStore.showRoomsView()
}

function backToList() {
  textChatStore.closeChannel()
  appStore.showRoomsView()
}

async function openSearch() {
  textChatStore.sidePanel = "search"
  await nextTick()
  searchBox.value?.focus()
}

function onSearchClosed() {
  if (textChatStore.sidePanel === "search") textChatStore.closeSidePanel()
}

function jumpFromPanel(roomId: string, messageId: string) {
  if (appStore.isMobile) textChatStore.closeSidePanel()
  void textChatStore.openChannelAt(roomId, messageId)
}

// Ctrl/Cmd+F focuses the search box while a text channel is open.
function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f") {
    event.preventDefault()
    void openSearch()
  }
}

// On phones (Android app, mobile browsers, the installed web app), focusing the
// composer pops up the on-screen keyboard and hides half the channel, so
// opening a channel there leaves the input unfocused.
function autofocusComposer() {
  if (!isCapacitor() && !isMobileBrowser()) composer.value?.focus()
}

// --- Mobile: swipe right to go back to the channel list ----------------------
// The chat follows the finger; appStore.mobileBackPeek mounts the room list
// under it (MobileRoomView, MainContent).
const SETTLE_MS = 200
const swipeState = reactive({ dx: 0, settling: false })
let settleTimer: ReturnType<typeof setTimeout> | null = null

const backSwipe = createSwipeTracker({
  want: "back",
  enabled: () =>
    appStore.isMobile &&
    !textChatStore.sidePanel &&
    !textChatStore.composerPanel &&
    !textChatStore.editingId &&
    !swipeState.settling,
  onStart: () => {
    appStore.mobileBackPeek = true
  },
  onMove: (dx) => {
    swipeState.dx = Math.max(0, dx)
  },
  onEnd: (dx, v) => {
    const width = section.value?.offsetWidth ?? window.innerWidth
    if (backOutcome({ dx, v, width }) === "close") settle(width, backToList)
    else settle(0)
  },
  onCancel: () => settle(0),
})

/** Slides the chat to `to` px, then runs `done` and hides the room list. */
function settle(to: number, done?: () => void) {
  swipeState.settling = true
  swipeState.dx = to
  if (settleTimer) clearTimeout(settleTimer)
  settleTimer = setTimeout(() => {
    settleTimer = null
    done?.()
    swipeState.settling = false
    swipeState.dx = 0
    appStore.mobileBackPeek = false
  }, SETTLE_MS)
}

const backSwipeStyle = computed(() =>
  swipeState.dx || swipeState.settling
    ? {
        transform: `translateX(${swipeState.dx}px)`,
        transition: swipeState.settling ? `transform ${SETTLE_MS}ms ease-out` : "none",
        boxShadow: "-8px 0 24px rgb(0 0 0 / 0.35)",
      }
    : undefined,
)

onBeforeUnmount(() => {
  if (settleTimer) clearTimeout(settleTimer)
  appStore.mobileBackPeek = false
})

onMounted(() => {
  autofocusComposer()
  window.addEventListener("keydown", onGlobalKeydown)
})
onBeforeUnmount(() => window.removeEventListener("keydown", onGlobalKeydown))
watch(() => props.channel.id, autofocusComposer)
</script>

<style scoped>
/* Horizontal drags reach the swipe handlers instead of the browser. */
.chat-swipe-surface,
.chat-swipe-surface :deep([data-testid="text-message-list"]) {
  touch-action: pan-y pinch-zoom;
}
</style>
