<template>
  <!-- data-no-long-press: attachments keep their own long-press (contextmenu) menu. -->
  <div
    ref="rootEl"
    class="mt-1 flex flex-col gap-1.5 items-start max-w-full"
    data-testid="message-attachments"
    data-no-long-press>
    <!-- Images: one sized by aspect ratio, several in a grid -->
    <div
      v-if="images.length"
      :class="images.length === 1 ? 'max-w-full' : 'grid grid-cols-2 gap-1 w-full max-w-[400px]'">
      <div v-for="img in images" :key="img.id" class="relative group/att max-w-full">
        <AttachmentImageTile
          :attachment="img"
          :single="images.length === 1"
          :hidden="isHidden(img)"
          @open="openLightbox(img)"
          @reveal="reveal(img)"
          @menu="(e) => openMenu(img, e)" />
        <div class="absolute top-1 right-1 flex gap-1">
          <PhLock
            v-if="img.protected"
            class="w-5 h-5 p-0.5 rounded bg-black/60 text-white"
            weight="fill"
            aria-label="Protected from auto-removal" />
          <button
            v-if="!pending"
            type="button"
            class="w-6 h-6 hidden group-hover/att:flex items-center justify-center rounded bg-black/60 text-white hover:bg-black/80"
            aria-label="File actions"
            @click.stop="(e) => openMenu(img, e)">
            <PhDotsThree class="w-4 h-4" weight="bold" />
          </button>
        </div>
      </div>
    </div>

    <template v-for="att in others" :key="att.id">
      <AttachmentVideo
        v-if="att.kind === 'video'"
        :attachment="att"
        :hidden="isHidden(att)"
        @reveal="reveal(att)"
        @menu="(e) => openMenu(att, e)"
        @download="openAttachment(att.id, 'download')" />
      <AttachmentAudio v-else :attachment="att" @menu="(e) => openMenu(att, e)" />
      <!-- File row -->
      <div class="flex items-center gap-2 text-xs text-theme-text-muted max-w-full -mt-1">
        <PhLock v-if="att.protected" class="w-3.5 h-3.5" weight="fill" aria-label="Protected" />
        <span v-if="att.kind === 'video'" class="truncate">{{ att.filename }}</span>
        <span>{{ formatBytes(att.size) }}</span>
        <button
          v-if="!pending"
          type="button"
          class="hover:text-theme-text-primary"
          :aria-label="`Download ${att.filename}`"
          title="Download"
          @click="openAttachment(att.id, 'download')">
          <PhDownloadSimple class="w-3.5 h-3.5" />
        </button>
        <button
          v-if="!pending"
          type="button"
          class="hover:text-theme-text-primary"
          aria-label="File actions"
          @click="(e) => openMenu(att, e)">
          <PhDotsThree class="w-4 h-4" weight="bold" />
        </button>
      </div>
    </template>

    <!-- Removed files -->
    <div
      v-for="att in removed"
      :key="att.id"
      class="flex items-center gap-1.5 text-xs italic text-theme-text-muted"
      data-testid="attachment-tombstone">
      <PhPaperclip class="w-3.5 h-3.5" />
      <span class="truncate max-w-[min(280px,50vw)]">{{ att.filename }}</span>
      <span>— removed ({{ removedLabel(att) }})</span>
    </div>

    <p v-if="actionError" class="text-xs text-theme-danger" role="alert">{{ actionError }}</p>
    <p
      v-else-if="actionNote"
      class="text-xs text-theme-success"
      role="status"
      data-testid="attachment-note">
      {{ actionNote }}
    </p>

    <AttachmentMenu
      v-if="menu"
      :attachment="menu.attachment"
      :x="menu.x"
      :y="menu.y"
      :is-own="isOwn"
      :can-manage="canManage"
      :show-copy="canCopyImages && menu.attachment.kind === 'image' && !isHidden(menu.attachment)"
      :show-content="contentSearch && menu.attachment.kind === 'image'"
      @action="onAction"
      @close="menu = null" />
    <AttachmentLightbox
      v-if="lightboxIndex !== null"
      :images="visibleImages"
      :start-index="lightboxIndex"
      :origin-root="rootEl"
      @close="lightboxIndex = null" />
    <AttachmentContentModal v-if="contentFor" :attachment="contentFor" @close="contentFor = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef } from "vue"
import { PhDotsThree, PhDownloadSimple, PhLock, PhPaperclip } from "@phosphor-icons/vue"
import AttachmentImageTile from "./AttachmentImageTile.vue"
import AttachmentVideo from "./AttachmentVideo.vue"
import AttachmentAudio from "./AttachmentAudio.vue"
import AttachmentLightbox from "./AttachmentLightbox.vue"
import AttachmentMenu, { type AttachmentAction } from "./AttachmentMenu.vue"
import AttachmentContentModal from "./AttachmentContentModal.vue"
import { useConfigStore } from "@/stores/config"
import { apiService } from "@/services/api"
import { forgetAttachmentUrls, openAttachment, openStoragePage } from "@/services/attachments/urls"
import { evictMedia } from "@/services/attachments/mediaCache"
import {
  clipboardImageSupported,
  copyImageErrorText,
  copyImageToClipboard,
} from "@/services/attachments/clipboard"
import { formatBytes } from "@/utils/formatBytes"
import type { TextAttachment } from "@/types/textChat"

const props = withDefaults(
  defineProps<{
    attachments: TextAttachment[]
    /** The viewer uploaded these files (the message author). */
    isOwn?: boolean
    /** ManageMessages in the channel: may delete others' files. */
    canManage?: boolean
    /** Optimistic message: no actions yet. */
    pending?: boolean
  }>(),
  { isOwn: false, canManage: false, pending: false },
)

const live = computed(() => props.attachments.filter((a) => !a.removed))
const images = computed(() => live.value.filter((a) => a.kind === "image"))
const others = computed(() => live.value.filter((a) => a.kind !== "image"))
const removed = computed(() => props.attachments.filter((a) => a.removed))

// Spoilers this viewer revealed (per mounted message, like text spoilers).
const revealed = ref(new Set<string>())
function isHidden(att: TextAttachment): boolean {
  return !!att.spoiler && !revealed.value.has(att.id)
}
function reveal(att: TextAttachment) {
  revealed.value = new Set(revealed.value).add(att.id)
}
// The lightbox never pages onto an unrevealed spoiler.
const visibleImages = computed(() => images.value.filter((a) => !isHidden(a)))
function openLightbox(att: TextAttachment) {
  reveal(att)
  lightboxIndex.value = visibleImages.value.findIndex((a) => a.id === att.id)
}

const rootEl = useTemplateRef<HTMLElement>("rootEl")
const lightboxIndex = ref<number | null>(null)
const menu = ref<{ attachment: TextAttachment; x: number; y: number } | null>(null)
const actionError = ref<string | null>(null)
const actionNote = ref<string | null>(null)
let noteTimer: ReturnType<typeof setTimeout> | null = null
const contentFor = ref<TextAttachment | null>(null)
const configStore = useConfigStore()
const contentSearch = computed(() => !!configStore.attachments?.content_search)
// Feature detection is static for the session; calling it per render would be noise.
const canCopyImages = clipboardImageSupported()

onBeforeUnmount(() => {
  if (noteTimer) clearTimeout(noteTimer)
})

function showNote(text: string) {
  actionNote.value = text
  if (noteTimer) clearTimeout(noteTimer)
  noteTimer = setTimeout(() => {
    noteTimer = null
    actionNote.value = null
  }, 3000)
}

function openMenu(attachment: TextAttachment, e: MouseEvent) {
  if (props.pending) return
  menu.value = { attachment, x: e.clientX, y: e.clientY }
}

function removedLabel(att: TextAttachment): string {
  switch (att.removed) {
    case "quota":
      return "storage limit"
    case "moderator":
      return "by a moderator"
    case "account_deleted":
      return "account deleted"
    default:
      return "by uploader"
  }
}

async function onAction(action: AttachmentAction) {
  const att = menu.value?.attachment
  if (!att) return
  actionError.value = null
  actionNote.value = null
  try {
    switch (action) {
      case "open":
        if (att.kind === "image") openLightbox(att)
        else await openAttachment(att.id, "original")
        break
      case "copy":
        await copyImageToClipboard(att.id)
        showNote("Copied image to clipboard")
        break
      case "download":
        await openAttachment(att.id, "download")
        break
      case "content":
        contentFor.value = att
        break
      case "protect":
        // The message updates through text_message_updated.
        await apiService.setAttachmentProtected(att.id, !att.protected)
        break
      case "storage":
        openStoragePage()
        break
      case "delete":
        await apiService.deleteAttachment(att.id)
        forgetAttachmentUrls(att.id)
        evictMedia(att.id)
        break
    }
  } catch (err) {
    actionError.value =
      action === "copy"
        ? copyImageErrorText(err)
        : action === "delete"
          ? "The file could not be deleted."
          : "That didn't work. Try again."
  }
}
</script>
