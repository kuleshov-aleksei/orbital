<template>
  <Teleport to="body">
    <div
      v-if="user && anchor"
      ref="popoverRef"
      class="orb-popover fixed z-50 w-86 max-w-[calc(100vw-16px)] rounded-xl overflow-x-hidden overflow-y-auto bg-theme-bg-secondary border border-theme-border shadow-2xl"
      :style="positionStyle"
      role="dialog"
      :aria-label="`${alias ?? user.nickname} profile`"
      data-testid="user-profile-popover">
      <!-- Banner -->
      <div class="h-16 bg-theme-accent opacity-80"></div>

      <!-- Avatar overlapping banner -->
      <div class="px-4 -mt-9 flex items-end justify-between">
        <div class="rounded-full p-1 bg-theme-bg-secondary">
          <UserAvatar
            :user-id="user.id"
            :nickname="user.nickname"
            :avatar-url="user.avatar_url"
            :status="status"
            :size="72"
            :grayscale="!user.is_online" />
        </div>
      </div>

      <div class="p-3 pt-2">
        <div class="rounded-lg bg-theme-bg-tertiary p-3 space-y-3">
          <!-- Name -->
          <div>
            <input
              v-if="isEditingNickname"
              ref="nicknameInput"
              v-model="nicknameDraft"
              type="text"
              maxlength="32"
              :placeholder="isSelf ? undefined : user.nickname"
              :aria-label="isSelf ? 'Nickname' : 'Private name'"
              class="orb-input w-full px-2 py-1 text-base font-semibold bg-theme-bg-primary border border-theme-border rounded focus:outline-none focus:border-theme-accent text-theme-text-primary"
              data-testid="profile-name-input"
              @blur="saveNickname"
              @keydown.enter="saveNickname"
              @keydown.escape.stop="isEditingNickname = false" />
            <!-- Your own name edits your nickname; anyone else's sets a
                 private name that only you see. -->
            <button
              v-else
              type="button"
              class="group/name flex items-center gap-1.5 max-w-full text-left"
              :title="isSelf ? 'Edit nickname' : 'Set a private name (only you see it)'"
              data-testid="profile-name-edit"
              @click="startEditingNickname">
              <span
                class="text-lg font-semibold text-theme-text-primary truncate"
                :style="permissionsStore.nameStyleOf(user.id)">
                {{ alias ?? user.nickname }}
              </span>
              <BotBadge :user-id="user.id" />
              <PhPencilSimple
                class="w-3.5 h-3.5 flex-shrink-0 text-theme-text-muted opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100 transition-opacity" />
            </button>
            <div v-if="isEditingNickname && !isSelf" class="mt-1 text-[11px] text-theme-text-muted">
              Only you see this name. Leave it empty to use their nickname.
            </div>
            <div
              v-else-if="alias"
              class="flex items-center gap-1.5 text-xs text-theme-text-muted min-w-0"
              data-testid="profile-real-name">
              <span class="truncate" title="Their real nickname">({{ user.nickname }})</span>
              <button
                type="button"
                class="shrink-0 underline hover:text-theme-text-primary"
                title="Remove the private name"
                @click="resetAlias">
                Reset
              </button>
            </div>
            <div v-if="aliasError" class="mt-1 text-[11px] text-theme-danger">{{ aliasError }}</div>
            <div class="text-xs text-theme-text-muted">{{ presenceLabel }}</div>
          </div>

          <!-- Custom status -->
          <div v-if="isEditingStatus">
            <div class="relative">
              <button
                type="button"
                class="absolute left-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded hover:bg-theme-bg-hover transition-colors"
                :class="{ 'bg-theme-bg-hover': isPickerOpen }"
                :title="emojiDraft ? 'Change emoji' : 'Add emoji'"
                :aria-expanded="isPickerOpen"
                data-testid="custom-status-emoji-button"
                @mousedown.prevent
                @click="togglePicker">
                <EmojiGlyph v-if="emojiDraft" :emoji-ref="emojiDraft" :size="16" />
                <PhSmiley v-else class="w-4 h-4 text-theme-text-muted" />
              </button>
              <input
                ref="statusInput"
                v-model="statusDraft"
                type="text"
                :maxlength="MAX_STATUS_LENGTH"
                placeholder="What's up?"
                class="orb-input w-full pl-8 pr-8 py-1.5 text-sm bg-theme-bg-primary border border-theme-border rounded focus:outline-none focus:border-theme-accent text-theme-text-primary"
                data-testid="custom-status-input"
                @keydown.enter="saveStatus"
                @keydown.escape.stop="cancelStatus" />
              <button
                v-if="statusDraft || emojiDraft"
                type="button"
                class="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-theme-text-muted hover:text-theme-text-primary"
                title="Clear"
                @mousedown.prevent
                @click="clearDraft">
                <PhX class="w-3.5 h-3.5" />
              </button>
            </div>
            <EmojiPicker
              v-if="isPickerOpen"
              class="mt-1.5"
              @select="selectEmoji"
              @close="closePicker" />
            <div class="mt-1.5 flex items-center justify-between text-[11px] text-theme-text-muted">
              <span>{{ statusDraft.length }}/{{ MAX_STATUS_LENGTH }}</span>
              <div class="flex gap-2">
                <button type="button" class="hover:text-theme-text-primary" @click="cancelStatus">
                  Cancel
                </button>
                <button
                  type="button"
                  class="font-semibold text-theme-accent hover:text-theme-accent-hover disabled:opacity-50"
                  :disabled="isSavingStatus"
                  @click="saveStatus">
                  {{ isSavingStatus ? "Saving…" : "Save" }}
                </button>
              </div>
            </div>
            <div v-if="statusError" class="mt-1 text-[11px] text-theme-danger">
              {{ statusError }}
            </div>
          </div>
          <button
            v-else-if="isSelf"
            type="button"
            class="w-full flex items-start gap-2 text-left text-sm rounded px-2 py-1.5 -mx-2 hover:bg-theme-bg-hover transition-colors"
            data-testid="custom-status-edit"
            @click="startEditingStatus">
            <EmojiGlyph
              v-if="user.custom_status_emoji"
              :emoji-ref="user.custom_status_emoji"
              :size="16"
              class="mt-0.5 flex-shrink-0" />
            <PhChatCircleDots v-else class="w-4 h-4 mt-0.5 flex-shrink-0 text-theme-text-muted" />
            <span v-if="hasStatus" class="text-theme-text-primary break-words min-w-0">{{
              user.custom_status
            }}</span>
            <span v-else class="text-theme-text-muted">Set a custom status</span>
          </button>
          <p
            v-else-if="hasStatus"
            class="flex items-start gap-2 text-sm text-theme-text-primary break-words"
            data-testid="custom-status-text">
            <EmojiGlyph
              v-if="user.custom_status_emoji"
              :emoji-ref="user.custom_status_emoji"
              :size="16"
              class="mt-0.5 flex-shrink-0" />
            <span class="min-w-0">{{ user.custom_status }}</span>
          </p>

          <!-- Stats -->
          <div class="border-t border-theme-border pt-3 space-y-2">
            <div v-if="botProfile" data-testid="profile-bot-about">
              <div class="text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted">
                About this bot
              </div>
              <p
                v-if="botProfile.description"
                class="text-sm text-theme-text-secondary whitespace-pre-line break-words">
                {{ botProfile.description }}
              </p>
              <div
                v-if="botProfile.privacy_url || botProfile.tos_url"
                class="mt-1 flex flex-wrap gap-x-3 text-xs">
                <a
                  v-if="botProfile.privacy_url"
                  :href="botProfile.privacy_url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-theme-accent hover:underline"
                  @click="handleExternalLinkClick($event, botProfile.privacy_url)"
                  @auxclick="handleExternalLinkClick($event, botProfile.privacy_url)"
                  >Privacy policy</a
                >
                <a
                  v-if="botProfile.tos_url"
                  :href="botProfile.tos_url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-theme-accent hover:underline"
                  @click="handleExternalLinkClick($event, botProfile.tos_url)"
                  @auxclick="handleExternalLinkClick($event, botProfile.tos_url)"
                  >Terms of service</a
                >
              </div>
            </div>
            <div v-if="hasBadges" data-testid="profile-badges">
              <div class="text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted">
                Badges
              </div>
              <UserBadges class="mt-1" :user-id="user.id" :size="26" wrap />
            </div>
            <div v-if="memberSince">
              <div class="text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted">
                Member since
              </div>
              <div class="text-sm text-theme-text-secondary" :title="memberSinceTitle">
                {{ memberSince }}
              </div>
            </div>
            <div v-if="userRoles.length || canEditRoles" data-testid="profile-roles">
              <div class="text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted">
                Roles
              </div>
              <div class="mt-1 flex flex-wrap gap-1">
                <span
                  v-for="r in userRoles"
                  :key="r.id"
                  class="group/role inline-flex items-center gap-1.5 max-w-full px-2 py-0.5 rounded bg-theme-bg-primary border border-theme-border text-xs text-theme-text-secondary">
                  <button
                    v-if="
                      canEditRoles &&
                      !r.system_key &&
                      !r.managed_by &&
                      permissionsStore.canManageRole(r)
                    "
                    type="button"
                    class="relative w-2.5 h-2.5 rounded-full flex-shrink-0 flex items-center justify-center"
                    :style="{ backgroundColor: r.color || 'var(--orb-text-muted, #9ca3af)' }"
                    :title="`Remove ${r.name}`"
                    :aria-label="`Remove role ${r.name}`"
                    :disabled="savingRoles"
                    :data-testid="`profile-role-remove-${r.id}`"
                    @click="toggleRole(r.id)">
                    <PhX
                      class="w-2.5 h-2.5 text-theme-text-primary opacity-0 group-hover/role:opacity-100 transition-opacity" />
                  </button>
                  <span
                    v-else
                    class="w-2.5 h-2.5 rounded-full flex-shrink-0"
                    :style="{ backgroundColor: r.color || 'var(--orb-text-muted, #9ca3af)' }" />
                  <span
                    class="truncate"
                    :title="
                      r.system_key === 'guest'
                        ? 'Applied automatically to guest accounts'
                        : r.system_key === 'owner'
                          ? 'Server owner'
                          : undefined
                    "
                    >{{ r.name }}</span
                  >
                </span>
                <button
                  v-if="canEditRoles && addableRoles.length"
                  type="button"
                  class="inline-flex items-center justify-center w-6 h-[22px] rounded bg-theme-bg-primary border border-theme-border text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"
                  title="Add role"
                  aria-label="Add role"
                  :aria-expanded="isRolePickerOpen"
                  data-testid="profile-role-add"
                  @click="toggleRolePicker">
                  <PhPlus class="w-3 h-3" />
                </button>
              </div>
              <div
                v-if="isRolePickerOpen"
                class="mt-1.5 max-h-40 overflow-y-auto rounded border border-theme-border bg-theme-bg-primary py-1"
                data-testid="profile-role-picker">
                <button
                  v-for="r in addableRoles"
                  :key="r.id"
                  type="button"
                  class="w-full px-2 py-1 flex items-center gap-2 text-left text-xs text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  :disabled="savingRoles || !permissionsStore.canManageRole(r)"
                  :title="
                    permissionsStore.canManageRole(r)
                      ? undefined
                      : 'This role is above your highest role'
                  "
                  @click="addRole(r.id)">
                  <span
                    class="w-2.5 h-2.5 rounded-full flex-shrink-0"
                    :style="{ backgroundColor: r.color || 'var(--orb-text-muted, #9ca3af)' }" />
                  <span class="truncate">{{ r.name }}</span>
                </button>
              </div>
              <div v-if="rolesError" class="mt-1 text-[11px] text-theme-danger">
                {{ rolesError }}
              </div>
            </div>
            <div v-if="voiceRoom">
              <div class="text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted">
                In voice
              </div>
              <div class="flex items-center gap-1.5 text-sm text-theme-text-secondary">
                <PhSpeakerHigh class="w-3.5 h-3.5 text-theme-success" />
                <EmojiText :text="voiceRoom.name" class="truncate" />
              </div>
            </div>
            <!-- Direct messages: only the two of you can read it -->
            <div v-if="dmVisible" class="flex gap-1.5 mt-1">
              <button
                v-if="canMessage"
                type="button"
                class="orb-button orb-button-primary flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-theme-accent hover:bg-theme-accent-hover text-sm font-medium text-theme-text-on-accent transition-colors disabled:opacity-60"
                :disabled="dmBusy"
                data-testid="profile-message"
                @click="openDM">
                <PhChatCircleText class="w-4 h-4" />
                Message
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-theme-bg-primary border border-theme-border text-sm text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors disabled:opacity-60"
                :class="{ 'flex-1': !canMessage }"
                :disabled="dmBusy"
                :title="
                  blocked
                    ? 'Allow direct messages again'
                    : 'Stop direct messages with this user, both ways'
                "
                data-testid="profile-block"
                @click="toggleBlock">
                <PhProhibit class="w-4 h-4" />
                {{ blocked ? "Unblock" : "Block" }}
              </button>
            </div>
            <div v-if="dmError" class="text-[11px] text-theme-danger" role="alert">
              {{ dmError }}
            </div>
            <!-- Christmas 2026 seasonal update -->
            <button
              v-if="!isSelf && ny2026Store.active"
              type="button"
              class="w-full mt-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-theme-bg-primary border border-theme-border text-sm text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"
              data-testid="profile-decorate-tree"
              @click="decorateTree">
              <PhTreeEvergreen class="w-4 h-4 text-theme-success" weight="fill" />
              Decorate tree
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import EmojiText from "@/components/common/EmojiText.vue"
import { ref, computed, watch, nextTick, onUnmounted, useTemplateRef } from "vue"
import {
  PhChatCircleDots,
  PhChatCircleText,
  PhProhibit,
  PhPencilSimple,
  PhPlus,
  PhSmiley,
  PhSpeakerHigh,
  PhTreeEvergreen,
  PhX,
} from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import EmojiPicker from "@/components/EmojiPicker.vue"
import UserBadges from "@/components/badges/UserBadges.vue"
import BotBadge from "@/components/badges/BotBadge.vue"
import type { EmojiRef } from "@/services/emoji"
import {
  useUserStore,
  useUsersStore,
  useRoomStore,
  usePermissionsStore,
  useBadgesStore,
  useNY2026Store,
  useDirectMessagesStore,
  useTextChatStore,
  useAppStore,
  useConfigStore,
} from "@/stores"
import { PRESENCE_LABELS } from "@/stores/users"
import { Permission } from "@/types/permissions"
import type { PublicUser } from "@/types"
import type { BotProfile } from "@/types/bots"
import { handleExternalLinkClick } from "@/utils/externalLink"
import { apiService } from "@/services/api"

const props = defineProps<{
  userId: string | null
  // Element the popover is attached to (the clicked user row)
  anchor: HTMLElement | null
}>()
const emit = defineEmits<{ close: [] }>()
// Must match models.MaxCustomStatusLength on the backend
const MAX_STATUS_LENGTH = 128
const POPOVER_GAP = 8
const VIEWPORT_MARGIN = 8
const MOBILE_BOTTOM_MARGIN = 16

const userStore = useUserStore()
const usersStore = useUsersStore()
const permissionsStore = usePermissionsStore()
const roomStore = useRoomStore()
const badgesStore = useBadgesStore()
const ny2026Store = useNY2026Store()
const dmStore = useDirectMessagesStore()
const textChatStore = useTextChatStore()
const appStore = useAppStore()
const configStore = useConfigStore()

// --- Direct messages ---------------------------------------------------
const dmBusy = ref(false)
const dmError = ref("")
const blocked = computed(() => !!props.userId && dmStore.isBlocked(props.userId))
const existingDM = computed(() => dmStore.list.find((dm) => dm.otherUserId === props.userId))
// UX hint only: the backend checks the permission, blocks and guests.
const canMessage = computed(
  () =>
    !blocked.value &&
    (!!existingDM.value ||
      (permissionsStore.can(Permission.SendDirectMessages) && user.value?.role !== "guest")),
)
const dmVisible = computed(
  () => !isSelf.value && !!props.userId && !!user.value && configStore.textChannelsEnabled,
)

async function openDM() {
  if (!props.userId) return
  dmBusy.value = true
  dmError.value = ""
  try {
    const roomId = await dmStore.ensureWith(props.userId)
    dmStore.showHome("dms")
    void textChatStore.openChannel(roomId)
    if (appStore.isMobile) appStore.showRoomView()
    emit("close")
  } catch (error) {
    dmError.value = (error as Error).message || "Couldn't open the conversation"
  } finally {
    dmBusy.value = false
  }
}

async function toggleBlock() {
  if (!props.userId) return
  dmBusy.value = true
  dmError.value = ""
  try {
    await dmStore.setBlocked(props.userId, !blocked.value)
  } catch (error) {
    dmError.value = (error as Error).message || "Couldn't save"
  } finally {
    dmBusy.value = false
  }
}

// The modal lives at the app root (popovers close on any outside click).
function decorateTree() {
  if (!props.userId) return
  ny2026Store.openDecorate(props.userId)
  emit("close")
}

const popoverRef = useTemplateRef<HTMLElement>("popoverRef")
const statusInput = useTemplateRef<HTMLInputElement>("statusInput")
const nicknameInput = useTemplateRef<HTMLInputElement>("nicknameInput")

const isSelf = computed(() => !!props.userId && props.userId === userStore.userId)

// Read from the store so live updates (status/nickname changes) show while open
const user = computed<PublicUser | null>(() => {
  if (!props.userId) return null
  const found = usersStore.allUsers.find((u) => u.id === props.userId)
  if (!found) return null
  return isSelf.value ? { ...found, nickname: userStore.nickname } : found
})

// A bot's description and links (docs/specs/BOTS.md §8.8), fetched on open.
const botProfile = ref<BotProfile | null>(null)
watch(
  () => (user.value?.is_bot ? user.value.id : ""),
  async (id) => {
    botProfile.value = null
    if (!id) return
    try {
      const profile = await apiService.getBotProfile(id)
      if (user.value?.id === id) botProfile.value = profile
    } catch {
      // Not listed or offline: the popover just shows no "About" block.
    }
  },
  { immediate: true },
)

const hasStatus = computed(() => !!(user.value?.custom_status || user.value?.custom_status_emoji))

const hasBadges = computed(() => !!user.value && badgesStore.badgesOf(user.value.id).length > 0)

const status = computed(() => (props.userId ? usersStore.presenceOf(props.userId) : "offline"))

const presenceLabel = computed(() => PRESENCE_LABELS[status.value])

// Assigned roles, highest first (Discord-like role list).
const assignedRoles = computed(() => (user.value ? permissionsStore.rolesOf(user.value.id) : []))

// Shown list: assigned roles plus the implicit system roles (Owner on top for
// the super admin, Guest last for guest accounts). Those are applied
// automatically and can't be added or removed here.
const userRoles = computed(() => (user.value ? permissionsStore.displayRolesOf(user.value.id) : []))

// --- Role assignment (manage_roles; the backend enforces the hierarchy)
const canEditRoles = computed(
  () => !!user.value && permissionsStore.canEditRolesOf(user.value.role === "super_admin"),
)
const addableRoles = computed(() => {
  const held = new Set(assignedRoles.value.map((r) => r.id))
  // A bot's own role belongs to that bot only, and only the owner gives a
  // bot another role (docs/specs/BOTS.md §7).
  if (user.value?.is_bot && !userStore.isSuperAdmin) return []
  return permissionsStore.customRoles.filter((r) => !held.has(r.id) && !r.managed_by)
})
const isRolePickerOpen = ref(false)
const savingRoles = ref(false)
const rolesError = ref("")

const toggleRolePicker = async () => {
  isRolePickerOpen.value = !isRolePickerOpen.value
  await nextTick()
  updatePosition()
}

const toggleRole = async (roleId: string) => {
  if (!user.value) return
  savingRoles.value = true
  rolesError.value = ""
  try {
    await permissionsStore.toggleUserRole(user.value.id, roleId)
  } catch (error) {
    rolesError.value = (error as Error).message || "Failed to update roles"
  } finally {
    savingRoles.value = false
  }
}

const addRole = async (roleId: string) => {
  await toggleRole(roleId)
  if (!rolesError.value) isRolePickerOpen.value = false
  await nextTick()
  updatePosition()
}

const createdAt = computed(() => {
  const raw = user.value?.created_at
  if (!raw) return null
  const date = new Date(raw)
  // Go zero time (0001-01-01) means the field was never set
  if (isNaN(date.getTime()) || date.getFullYear() < 2000) return null
  return date
})

const memberSince = computed(() =>
  createdAt.value?.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }),
)

const memberSinceTitle = computed(() => createdAt.value?.toLocaleString())

const voiceRoom = computed(() => {
  if (!props.userId) return null
  return roomStore.rooms.find((r) => r.users?.some((u) => u.id === props.userId)) ?? null
})

// --- Positioning: beside the anchor on the side with more room, clamped to viewport
const position = ref({ top: 0, left: 0, maxHeight: 0 })
const positionStyle = computed(() => ({
  top: `${position.value.top}px`,
  left: `${position.value.left}px`,
  maxHeight: position.value.maxHeight ? `${position.value.maxHeight}px` : undefined,
}))

// The popover is fixed and teleported to <body>, so it escapes #app's safe-area
// padding (Android edge-to-edge: status/navigation bars). Read that padding back:
// it already resolves Capacitor's --safe-area-inset-* vars and env() fallbacks.
const safeAreaInsets = () => {
  const root = document.querySelector<HTMLElement>("body > #app")
  if (!root) return { top: 0, right: 0, bottom: 0, left: 0 }
  const style = getComputedStyle(root)
  const px = (value: string) => parseFloat(value) || 0
  return {
    top: px(style.paddingTop),
    right: px(style.paddingRight),
    bottom: px(style.paddingBottom),
    left: px(style.paddingLeft),
  }
}

const updatePosition = () => {
  const anchorEl = props.anchor
  const el = popoverRef.value
  if (!anchorEl || !el) return
  // The anchor went away (message list re-render, participant left the call)
  if (!anchorEl.isConnected) {
    emit("close")
    return
  }
  const rect = anchorEl.getBoundingClientRect()
  const width = el.offsetWidth
  const insets = safeAreaInsets()
  // Usable box: viewport minus system bars, plus a margin. Extra room at the
  // bottom on mobile keeps the last buttons off the navigation/gesture area.
  const minX = insets.left + VIEWPORT_MARGIN
  const maxX = window.innerWidth - insets.right - VIEWPORT_MARGIN
  const minY = insets.top + VIEWPORT_MARGIN
  const maxY =
    window.innerHeight -
    insets.bottom -
    (appStore.isMobile ? MOBILE_BOTTOM_MARGIN : VIEWPORT_MARGIN)
  // Taller than the usable box (small phones, pickers open): cap it and scroll
  const maxHeight = Math.max(maxY - minY, 0)
  const height = Math.min(el.scrollHeight, maxHeight)

  // Users sidebar (right edge) opens to the left; message avatars (left) to the right
  const leftSide = rect.left - width - POPOVER_GAP
  const rightSide = rect.right + POPOVER_GAP
  const fitsLeft = leftSide >= minX
  const fitsRight = rightSide + width <= maxX
  const preferLeft = rect.left > window.innerWidth - rect.right
  let left: number
  if (fitsLeft && (preferLeft || !fitsRight)) left = leftSide
  else if (fitsRight) left = rightSide
  else left = (minX + maxX - width) / 2 // Neither side fits (mobile): center
  const top = Math.min(Math.max(rect.top, minY), maxY - height)
  position.value = {
    top: Math.max(top, minY),
    left: Math.max(left, minX),
    maxHeight,
  }
}

// --- Dismissal
const onPointerDown = (event: PointerEvent) => {
  const target = event.target as Node
  if (popoverRef.value?.contains(target)) return
  // Clicks on the anchor are handled by the owner (toggle)
  if (props.anchor?.contains(target)) return
  emit("close")
}

// Capture phase + preventDefault: Escape closes only the popover, not the
// text channel behind it (TextChannelView ignores prevented Escapes).
const onKeyDown = (event: KeyboardEvent) => {
  if (event.key !== "Escape") return
  event.preventDefault()
  emit("close")
}

const addListeners = () => {
  document.addEventListener("pointerdown", onPointerDown, true)
  document.addEventListener("keydown", onKeyDown, true)
  window.addEventListener("resize", updatePosition)
  window.addEventListener("scroll", updatePosition, true)
}

const removeListeners = () => {
  document.removeEventListener("pointerdown", onPointerDown, true)
  document.removeEventListener("keydown", onKeyDown, true)
  window.removeEventListener("resize", updatePosition)
  window.removeEventListener("scroll", updatePosition, true)
}

// --- Self editing
const isEditingStatus = ref(false)
const isSavingStatus = ref(false)
const statusDraft = ref("")
const emojiDraft = ref<EmojiRef>("")
const isPickerOpen = ref(false)
const statusError = ref<string | null>(null)
const isEditingNickname = ref(false)
const nicknameDraft = ref("")
// The viewer's private name for this user (never for yourself).
const alias = computed(() => (isSelf.value ? undefined : usersStore.aliasOf(props.userId)))
const aliasError = ref<string | null>(null)

const resetEditing = () => {
  isEditingStatus.value = false
  isEditingNickname.value = false
  isPickerOpen.value = false
  statusError.value = null
  aliasError.value = null
}

const setPickerOpen = (open: boolean) => {
  isPickerOpen.value = open
  // Picker changes the popover height; keep it inside the viewport
  void nextTick(updatePosition)
}

const togglePicker = () => setPickerOpen(!isPickerOpen.value)

const closePicker = () => {
  setPickerOpen(false)
  statusInput.value?.focus()
}

const selectEmoji = (emojiRef: EmojiRef) => {
  emojiDraft.value = emojiRef
  closePicker()
}

const clearDraft = () => {
  statusDraft.value = ""
  emojiDraft.value = ""
}

const startEditingStatus = () => {
  statusDraft.value = user.value?.custom_status ?? ""
  emojiDraft.value = user.value?.custom_status_emoji ?? ""
  isPickerOpen.value = false
  statusError.value = null
  isEditingStatus.value = true
  void nextTick(() => {
    statusInput.value?.focus()
    updatePosition()
  })
}

const cancelStatus = () => {
  isEditingStatus.value = false
  isPickerOpen.value = false
  statusError.value = null
  void nextTick(updatePosition)
}

const saveStatus = async () => {
  if (!props.userId || isSavingStatus.value) return
  const next = statusDraft.value.trim()
  const nextEmoji = emojiDraft.value
  if (
    next === (user.value?.custom_status ?? "") &&
    nextEmoji === (user.value?.custom_status_emoji ?? "")
  ) {
    cancelStatus()
    return
  }
  isSavingStatus.value = true
  statusError.value = null
  try {
    await usersStore.setMyCustomStatus(props.userId, next, nextEmoji)
    cancelStatus()
  } catch (error) {
    console.error("Failed to update custom status:", error)
    statusError.value = "Couldn't save status. Try again."
  } finally {
    isSavingStatus.value = false
  }
}

const startEditingNickname = () => {
  nicknameDraft.value = isSelf.value ? (user.value?.nickname ?? "") : (alias.value ?? "")
  aliasError.value = null
  isEditingNickname.value = true
  void nextTick(() => {
    nicknameInput.value?.focus()
    nicknameInput.value?.select()
  })
}

const saveNickname = async () => {
  if (!isEditingNickname.value) return
  isEditingNickname.value = false
  const trimmed = nicknameDraft.value.trim()
  if (!isSelf.value) {
    // The real nickname typed back counts as "no private name".
    const next = trimmed === user.value?.nickname ? "" : trimmed
    if (next !== (alias.value ?? "")) await saveAlias(next)
    return
  }
  if (trimmed && trimmed !== user.value?.nickname) {
    await userStore.updateNickname(trimmed)
  }
}

async function saveAlias(name: string) {
  if (!props.userId) return
  aliasError.value = null
  try {
    await usersStore.setAlias(props.userId, name)
  } catch (error) {
    console.error("Failed to save private name:", error)
    aliasError.value = "Couldn't save the name. Try again."
  }
}

const resetAlias = () => void saveAlias("")

watch(
  () => [props.userId, props.anchor] as const,
  ([userId, anchorEl]) => {
    resetEditing()
    isRolePickerOpen.value = false
    rolesError.value = ""
    removeListeners()
    if (userId && anchorEl) {
      addListeners()
      void nextTick(updatePosition)
    }
  },
  { immediate: true },
)

// Close if the user disappears from the list
watch(user, (u) => {
  if (props.userId && !u) emit("close")
})

onUnmounted(removeListeners)
</script>
