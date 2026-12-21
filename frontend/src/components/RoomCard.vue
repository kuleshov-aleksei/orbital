<template>
  <div
    :data-testid="`sidebar-room-${room.id}`"
    class="orb-room-item room-card px-2 py-1.5 rounded-lg cursor-pointer transition-all duration-200 group"
    :class="{
      'bg-transparent hover:bg-theme-bg-hover text-theme-text-primary': isActive,
      'bg-transparent hover:bg-theme-bg-hover active:bg-theme-bg-hover text-theme-text-secondary hover:text-theme-text-primary':
        !isActive && !isLocked,
      'bg-transparent text-theme-text-muted opacity-60 cursor-not-allowed': isLocked && !isActive,
      'opacity-50': isDragging,
      'touch-room': touchActions,
    }"
    :title="isLocked ? 'You don\'t have permission to join this room' : undefined"
    :data-locked="isLocked || undefined"
    :data-selected="isActive || undefined"
    :data-unread="(isUnread && !isActive) || undefined"
    v-bind="isDraggable ? { draggable: true } : {}"
    @click="$emit('click')"
    @click.capture="longPress.onClickCapture"
    @pointerdown="longPress.onPointerdown"
    @pointermove="longPress.onPointermove"
    @pointerup="longPress.onPointerup"
    @pointercancel="longPress.onPointercancel"
    @contextmenu.prevent="showContextMenu"
    @dragstart="$emit('dragstart', $event)"
    @dragend="$emit('dragend', $event)"
    @dragover.prevent="$emit('dragover', $event)"
    @drop="$emit('drop', $event)"
    @dragenter.prevent="$emit('dragenter', $event)"
    @dragleave="$emit('dragleave', $event)">
    <!-- Room Header -->
    <div class="flex items-center">
      <!-- Room Icon -->
      <div class="mr-2">
        <div
          class="w-6 h-6 rounded-md flex items-center justify-center"
          :class="{
            'bg-theme-accent text-theme-text-on-accent': isActive,
            'text-theme-text-muted': !isActive,
          }">
          <TextChannelIcon v-if="room.type === 'text'" :room-id="room.id" class="w-4 h-4" />
          <PhWaveform v-else-if="room.type !== 'spatial_audio'" class="w-4 h-4" />
          <PhGameController v-else class="w-4 h-4" />
        </div>
      </div>

      <!-- Room Info -->
      <div class="flex-1 min-w-0">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5 min-w-0">
            <EmojiText
              :text="room.name"
              pausable
              class="text-sm truncate"
              :class="[
                isUnread && !isActive ? 'font-bold text-theme-text-primary' : 'font-medium',
                notifyMode === 'muted' && !isActive ? 'opacity-50' : '',
              ]" />
            <PhBellSlash
              v-if="notifyMode === 'muted'"
              class="w-3 h-3 flex-shrink-0 opacity-70"
              aria-label="Muted"
              data-testid="text-channel-muted" />
            <PhBellSimpleSlash
              v-else-if="notifyMode === 'no_mentions'"
              class="w-3 h-3 flex-shrink-0 opacity-70"
              aria-label="Mentions off" />
            <PhLock
              v-if="isLocked"
              class="w-3 h-3 flex-shrink-0"
              aria-label="No permission to join" />
            <span
              v-if="room.type === 'spatial_audio'"
              class="text-[10px] px-1.5 py-0.5 rounded-full bg-theme-accent/20 text-theme-accent font-medium flex-shrink-0">
              Spatial
            </span>
          </div>

          <span
            v-if="room.type === 'text' && mentionCount > 0"
            class="ml-2 min-w-[1.25rem] h-5 px-1.5 rounded-full bg-theme-danger-fill text-theme-text-on-fill text-[11px] font-bold flex items-center justify-center flex-shrink-0"
            data-testid="text-channel-mentions"
            :aria-label="`${mentionCount} unread ${mentionCount === 1 ? 'mention' : 'mentions'}`"
            >{{ mentionCount > 99 ? "99+" : mentionCount }}</span
          >
          <span
            v-else-if="room.type === 'text'"
            v-show="isUnread && !isActive"
            class="ml-2 w-2 h-2 rounded-full bg-theme-text-primary flex-shrink-0"
            data-testid="text-channel-unread"
            aria-label="Unread messages" />
          <div v-else class="text-xs opacity-70 ml-2 flex-shrink-0">
            {{ room.user_count }}/{{ room.max_users }}
          </div>
        </div>
      </div>
    </div>

    <!-- Users List -->
    <div v-if="room.users && room.users.length > 0" class="mt-1 pl-8">
      <div class="space-y-0.5">
        <div
          v-for="user in room.users"
          :key="user.id"
          class="flex items-center justify-between text-xs py-0.5 pr-1 rounded hover:bg-theme-bg-hover cursor-pointer"
          role="button"
          tabindex="0"
          data-no-long-press
          :data-testid="`room-user-${user.id}`"
          @click.stop="userProfileStore.openFromEvent(user.id, $event)"
          @keydown.enter.prevent.stop="userProfileStore.openFromEvent(user.id, $event)"
          @contextmenu="showUserContextMenu($event, user.id)">
          <div class="flex items-center min-w-0">
            <!-- Avatar, ringed while speaking (only known inside our own call) -->
            <span
              class="relative mr-2 flex-shrink-0 rounded-full transition-shadow duration-200"
              :class="{ 'ring-2 ring-theme-speaking': isSpeaking(user.id) }"
              :data-speaking="isSpeaking(user.id) || undefined">
              <UserAvatar
                :user-id="user.id"
                :nickname="user.nickname"
                :size="24"
                :show-status="false" />
            </span>

            <!-- Nickname -->
            <span class="truncate opacity-90" :style="permissionsStore.nameStyleOf(user.id)">{{
              usersStore.nameOf(user.id, user.nickname)
            }}</span>
            <BotBadge class="ml-1" :user-id="user.id" />
            <UserBadges class="ml-1" :user-id="user.id" :size="14" featured />
          </div>

          <!-- Status Icons (right side) -->
          <div class="flex items-center gap-1 flex-shrink-0">
            <PhMicrophone
              v-if="!user.is_muted && !user.is_deafened"
              class="w-3.5 h-3.5 text-theme-success" />

            <PhMicrophoneSlash v-if="user.is_muted" class="w-3.5 h-3.5 text-theme-danger" />

            <PhHeadphones v-if="user.is_deafened" class="w-3.5 h-3.5 text-theme-danger" />

            <PhVideoCamera
              v-if="user.is_camera_enabled"
              class="w-3.5 h-3.5 text-theme-info"
              aria-label="Camera on" />

            <PhMonitor
              v-if="user.is_screen_sharing"
              class="w-3.5 h-3.5 text-theme-info"
              aria-label="Sharing screen" />
          </div>
        </div>
      </div>
    </div>

    <!-- User Context Menu -->
    <UserContextMenu ref="userContextMenuRef" :room-id="room.id" />
  </div>
</template>

<script setup lang="ts">
import TextChannelIcon from "@/components/textchat/TextChannelIcon.vue"
import EmojiText from "@/components/common/EmojiText.vue"
import { computed, useTemplateRef } from "vue"
import {
  PhWaveform,
  PhGameController,
  PhMicrophone,
  PhHeadphones,
  PhMicrophoneSlash,
  PhMonitor,
  PhVideoCamera,
  PhLock,
  PhBellSlash,
  PhBellSimpleSlash,
} from "@phosphor-icons/vue"
import UserAvatar from "./UserAvatar.vue"
import UserContextMenu from "./UserContextMenu.vue"
import BotBadge from "./badges/BotBadge.vue"
import UserBadges from "./badges/UserBadges.vue"
import {
  usePermissionsStore,
  usePresenceStore,
  useRoomStore,
  useUserProfileStore,
  useUsersStore,
} from "@/stores"
import { useLongPress } from "@/composables/useLongPress"
import type { Room } from "@/types"

const props = withDefaults(defineProps<Props>(), {
  isDraggable: true,
  isLocked: false,
  isUnread: false,
  notifyMode: "all",
  mentionCount: 0,
  touchActions: false,
})

const emit = defineEmits<{
  click: []
  "show-context-menu": [event: MouseEvent, room: Room]
  /** Touch long press (only with touchActions): opens the mobile action sheet. */
  "long-press": [room: Room]
  dragstart: [event: DragEvent]
  dragend: [event: DragEvent]
  dragover: [event: DragEvent]
  drop: [event: DragEvent]
  dragenter: [event: DragEvent]
  dragleave: [event: DragEvent]
}>()

const permissionsStore = usePermissionsStore()
const usersStore = useUsersStore()
const userProfileStore = useUserProfileStore()
const roomStore = useRoomStore()
const presenceStore = usePresenceStore()

interface Props {
  room: Room
  isActive: boolean
  isDragging?: boolean
  isDraggable?: boolean
  /** The user can see but not join (no Connect): rendered grayed out with a lock. */
  isLocked?: boolean
  /** Text channel with messages newer than the read position. */
  isUnread?: boolean
  notifyMode?: "all" | "no_mentions" | "muted"
  mentionCount?: number
  /** Mobile: a long press emits long-press (the sheet replaces the popover). */
  touchActions?: boolean
}

// The voice room we are connected to (isActive is the room selected in the UI).
// Speaking state comes from our own LiveKit connection, so it exists only there.
const isCallRoom = computed(() => roomStore.isInRoom && roomStore.activeRoomId === props.room.id)
const isSpeaking = (userId: string) => isCallRoom.value && presenceStore.isUserSpeaking(userId)

const showContextMenu = (event: MouseEvent) => {
  // Android also reports a long press as contextmenu; the long press handles it.
  if (props.touchActions) return
  emit("show-context-menu", event, props.room)
}

const longPress = useLongPress(() => emit("long-press", props.room), {
  enabled: () => props.touchActions,
})

const userContextMenuRef =
  useTemplateRef<InstanceType<typeof UserContextMenu>>("userContextMenuRef")

const showUserContextMenu = (event: MouseEvent, userId: string) => {
  event.preventDefault()
  event.stopPropagation()
  userContextMenuRef.value?.show(event, userId)
}
</script>

<style scoped>
/* Long press opens the action sheet instead of selecting text. */
.touch-room {
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
</style>
