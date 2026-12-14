<template>
  <!-- Android gallery dock (docs: AGENTS.md "Mobile"): the camera tile, then
       the newest photos and videos. A tap on a photo opens it full screen (crop
       there, applied before upload); the corner circle picks it. Tiles are picked
       in order and attached together; the camera only opens on a tap on its tile. -->
  <div class="flex flex-1 flex-col min-h-0" data-testid="composer-gallery-dock">
    <div class="flex items-center gap-1 px-2 pt-1.5 pb-1.5 shrink-0">
      <span class="px-2 text-sm font-semibold text-theme-text-primary">Gallery</span>
      <button
        type="button"
        class="dock-btn ml-auto"
        :disabled="!online"
        :title="online ? 'Browse files' : 'Uploads need a connection'"
        data-testid="gallery-files"
        @click="emit('files')">
        <PhFolderOpen class="w-4 h-4" aria-hidden="true" />
        Files
      </button>
      <button
        v-if="canPoll"
        type="button"
        class="dock-btn"
        data-testid="gallery-poll"
        @click="emit('poll')">
        <PhChartBarHorizontal class="w-4 h-4" aria-hidden="true" />
        Poll
      </button>
      <button
        type="button"
        class="w-9 h-9 flex items-center justify-center rounded-md text-theme-text-muted active:bg-theme-bg-hover"
        title="Close gallery"
        aria-label="Close gallery"
        data-testid="gallery-close"
        @click="emit('close')">
        <PhX class="w-4 h-4" />
      </button>
    </div>

    <!-- No access yet / refused: explain, never ask on our own. -->
    <div
      v-if="permission === 'prompt' || permission === 'denied'"
      class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
      data-testid="gallery-permission">
      <PhImages class="w-10 h-10 text-theme-text-muted" aria-hidden="true" />
      <p class="text-sm text-theme-text-secondary">
        {{
          permission === "denied"
            ? "Orbital can't see your photos and videos. You can allow access in the app settings."
            : "Show your recent photos and videos here to attach them in a tap."
        }}
      </p>
      <div class="flex flex-wrap justify-center gap-2">
        <button
          v-if="permission === 'prompt'"
          type="button"
          class="orb-button orb-button-primary px-4 py-2 rounded-md bg-theme-accent text-sm font-semibold text-theme-text-on-accent active:opacity-80"
          data-testid="gallery-allow"
          @click="allow">
          Allow access
        </button>
        <button
          v-else
          type="button"
          class="orb-button orb-button-primary px-4 py-2 rounded-md bg-theme-accent text-sm font-semibold text-theme-text-on-accent active:opacity-80"
          data-testid="gallery-settings"
          @click="gallery.openSettings()">
          Open settings
        </button>
        <button
          type="button"
          class="orb-button orb-button-secondary px-4 py-2 rounded-md bg-theme-bg-tertiary text-sm text-theme-text-primary active:bg-theme-bg-hover"
          :disabled="!online"
          @click="emit('files')">
          Browse files
        </button>
      </div>
    </div>

    <div
      v-else-if="permission"
      ref="scroller"
      class="flex-1 min-h-0 overflow-y-auto px-1 pb-1"
      @scroll.passive="onScroll">
      <div
        v-if="permission === 'limited'"
        class="flex items-center gap-2 px-2 py-1.5 text-xs text-theme-text-muted"
        data-testid="gallery-limited">
        <span class="flex-1">Orbital can see only the photos you selected.</span>
        <button type="button" class="font-semibold text-theme-accent" @click="allow">
          Select more
        </button>
      </div>

      <div class="grid grid-cols-3 gap-1">
        <!-- Camera: nothing touches the camera until this is tapped. -->
        <button
          type="button"
          class="orb-button orb-button-secondary tile flex flex-col items-center justify-center gap-1.5 bg-theme-bg-tertiary text-theme-text-secondary active:bg-theme-bg-hover"
          :disabled="capturing || !online"
          aria-label="Take a photo"
          data-testid="gallery-camera"
          @click="capture">
          <PhCamera class="w-8 h-8" aria-hidden="true" />
          <span v-if="cameraNote" class="px-2 text-[11px] leading-tight text-theme-text-muted">
            {{ cameraNote }}
          </span>
          <span v-else class="text-xs">{{ capturing ? "Opening…" : "Camera" }}</span>
          <span
            v-if="cameraDenied"
            role="link"
            class="text-[11px] font-semibold text-theme-accent"
            @click.stop="gallery.openSettings()">
            Settings
          </span>
        </button>

        <div
          v-for="item in items"
          :key="item.id"
          class="tile relative overflow-hidden bg-theme-bg-tertiary">
          <!-- Photos open the preview; videos (no preview) are picked directly. -->
          <button
            type="button"
            class="absolute inset-0 w-full h-full"
            :aria-pressed="item.kind === 'video' ? order(item.id) > 0 : undefined"
            :aria-label="item.kind === 'video' ? `Video ${item.name}` : `Open photo ${item.name}`"
            data-testid="gallery-tile"
            @click="item.kind === 'video' ? toggle(item) : openPreview(item)">
            <img
              v-if="!broken.has(item.id)"
              :src="gallery.thumbUrl(item.id)"
              alt=""
              loading="lazy"
              decoding="async"
              draggable="false"
              class="w-full h-full object-cover transition-transform duration-150"
              :class="{ 'scale-90 rounded-md': order(item.id) > 0 }"
              @error="broken.add(item.id)" />
            <PhImageBroken
              v-else
              class="absolute inset-0 m-auto w-6 h-6 text-theme-text-muted"
              aria-hidden="true" />
            <span
              v-if="item.kind === 'video'"
              class="absolute bottom-1 left-1 flex items-center gap-0.5 rounded bg-black/60 px-1 text-[10px] font-medium text-white">
              <PhVideoCamera class="w-3 h-3" aria-hidden="true" />
              {{ formatDuration(item.durationMs) }}
            </span>
            <span
              v-if="edits.has(item.id)"
              class="absolute bottom-1 right-1 flex items-center rounded bg-black/60 p-0.5 text-white"
              title="Edited"
              data-testid="gallery-tile-edited">
              <PhCrop class="w-3 h-3" aria-hidden="true" />
            </span>
          </button>
          <!-- The pick circle has its own (larger) hit area over the corner. -->
          <button
            type="button"
            class="absolute top-0 right-0 w-11 h-11 flex items-start justify-end p-1"
            :aria-pressed="order(item.id) > 0"
            :aria-label="`${order(item.id) > 0 ? 'Unselect' : 'Select'} ${item.name}`"
            data-testid="gallery-tile-select"
            @click="toggle(item)">
            <span
              class="w-6 h-6 flex items-center justify-center rounded-full border-2 text-xs font-bold"
              :class="
                order(item.id) > 0
                  ? 'border-white bg-theme-accent text-theme-text-on-accent'
                  : 'border-white/90 bg-black/25 text-transparent'
              "
              aria-hidden="true">
              {{ order(item.id) || "" }}
            </span>
          </button>
        </div>
      </div>

      <p v-if="loading" class="py-3 text-center text-xs text-theme-text-muted">Loading…</p>
      <p
        v-else-if="loadError"
        class="py-3 text-center text-xs text-theme-text-muted"
        data-testid="gallery-error">
        {{ loadError }}
        <button type="button" class="ml-1 font-semibold text-theme-accent" @click="reload">
          Retry
        </button>
      </p>
      <p v-else-if="!items.length" class="py-3 text-center text-xs text-theme-text-muted">
        No photos or videos yet.
      </p>
    </div>

    <div v-else class="flex-1 flex items-center justify-center text-xs text-theme-text-muted">
      Loading…
    </div>

    <p
      v-if="hint"
      class="shrink-0 px-3 py-1.5 text-xs text-theme-text-secondary border-t border-theme-border"
      data-testid="gallery-hint">
      {{ hint }}
    </p>
    <div
      v-if="selected.length"
      class="shrink-0 flex items-center gap-2 px-3 py-2 border-t border-theme-border">
      <button
        type="button"
        class="text-sm text-theme-text-muted active:text-theme-text-primary"
        @click="clearSelection">
        Clear
      </button>
      <button
        type="button"
        class="orb-button orb-button-primary ml-auto px-4 py-2 rounded-md bg-theme-accent text-sm font-semibold text-theme-text-on-accent active:opacity-80 disabled:opacity-50"
        :disabled="!online || reading"
        data-testid="gallery-attach"
        @click="attachSelected">
        {{
          !online ? "Uploads need a connection" : reading ? "Adding…" : `Attach ${selected.length}`
        }}
      </button>
    </div>

    <MobileImagePreview
      v-if="previewId"
      v-model:current="previewId"
      :items="previewItems"
      :load-file="loadPreviewFile"
      :notice="hint"
      :action-label="previewAction"
      :action-disabled="!online || reading"
      @edit="onPreviewEdit"
      @toggle-select="toggleById"
      @action="attachFromPreview"
      @near-end="onScrollEnd"
      @close="previewId = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef } from "vue"
import {
  PhCamera,
  PhChartBarHorizontal,
  PhCrop,
  PhFolderOpen,
  PhImageBroken,
  PhImages,
  PhVideoCamera,
  PhX,
} from "@phosphor-icons/vue"
import MobileImagePreview from "./MobileImagePreview.vue"
import type { MobilePreviewItem } from "./mobileImagePreview"
import { gallery, type GalleryItem, type GalleryPermission } from "@/services/platform"
import { formatDuration, readCapturedPhoto, readGalleryItem } from "@/services/attachments/gallery"
import { useAttachmentsStore } from "@/stores"
import type { AttachInput } from "@/stores/attachments"
import type { ImageEdit } from "@/utils/editImage"
import { formatBytes } from "@/utils/formatBytes"

const props = defineProps<{
  /** How many more files this message can take. */
  remaining: number
  online: boolean
  canPoll: boolean
}>()

const emit = defineEmits<{
  /** Files to add to the composer; close: the dock should close afterwards. */
  attach: [files: AttachInput[], close: boolean]
  files: []
  poll: []
  close: []
}>()

const PAGE = 60
const attachmentsStore = useAttachmentsStore()

const permission = ref<GalleryPermission | null>(null)
const items = ref<GalleryItem[]>([])
const hasMore = ref(false)
const loading = ref(false)
const loadError = ref<string | null>(null)
const broken = reactive(new Set<string>())
/** Picked ids in the order they were tapped. */
const selected = ref<string[]>([])
const reading = ref(false)
const hint = ref<string | null>(null)
const capturing = ref(false)
const cameraNote = ref<string | null>(null)
const cameraDenied = ref(false)
const scroller = useTemplateRef<HTMLDivElement>("scroller")
let disposed = false

// --- Full-screen preview and crops (applied before upload) ------------------
const previewId = ref<string | null>(null)
/** Crops chosen in the preview, by item id, with the files they produced. */
const edits = reactive(new Map<string, ImageEdit>())
const editedFiles = new Map<string, File>()
/** Object URLs of the edited files, so the preview shows the crop (revoked on unmount). */
const editedUrls = reactive(new Map<string, string>())

/** Photos the preview pages through (videos are picked directly). */
const previewItems = computed<MobilePreviewItem[]>(() =>
  items.value
    .filter((i) => i.kind === "image")
    .map((i) => ({
      key: i.id,
      src: editedUrls.get(i.id) ?? gallery.fileUrl(i.id),
      name: i.name,
      edit: edits.get(i.id) ?? null,
      editable: i.mime !== "image/gif",
      selectionOrder: order(i.id),
    })),
)

function itemById(id: string): GalleryItem | undefined {
  return items.value.find((i) => i.id === id)
}

function toggleById(id: string) {
  const item = itemById(id)
  if (item) toggle(item)
}

function onScrollEnd() {
  if (hasMore.value && !loading.value) void loadPage()
}

function setEditedUrl(id: string, file: File | null) {
  const old = editedUrls.get(id)
  if (old) URL.revokeObjectURL(old)
  if (file) editedUrls.set(id, URL.createObjectURL(file))
  else editedUrls.delete(id)
}
/** Files already read for a crop, reused when attaching. */
const readFiles = new Map<string, File>()

const previewAction = computed(() => {
  if (!props.online) return "Uploads need a connection"
  if (reading.value) return "Adding…"
  return `Attach ${Math.max(1, selected.value.length)}`
})

function openPreview(item: GalleryItem) {
  hint.value = null
  previewId.value = item.id
}

async function readItem(item: GalleryItem): Promise<File> {
  const cached = readFiles.get(item.id)
  if (cached) return cached
  const file = await readGalleryItem(item)
  readFiles.set(item.id, file)
  return file
}

function loadPreviewFile(id: string): Promise<File> {
  const item = itemById(id)
  return item ? readItem(item) : Promise.reject(new Error("gallery item gone"))
}

function onPreviewEdit(id: string, edit: ImageEdit | null, file: File) {
  const item = itemById(id)
  if (!item) return
  if (edit) {
    edits.set(id, edit)
    editedFiles.set(id, file)
    setEditedUrl(id, file)
    // Like Telegram: editing a photo picks it.
    if (order(id) === 0) toggle(item)
  } else {
    edits.delete(id)
    editedFiles.delete(id)
    setEditedUrl(id, null)
  }
}

/** "Attach" in the preview: the picks, or just this photo when nothing is picked. */
async function attachFromPreview(id: string) {
  const item = itemById(id)
  if (!item) return
  if (!selected.value.length) toggle(item)
  if (!selected.value.length) return // refused (size/count): the hint says why
  await attachSelected()
  if (!disposed && !reading.value && !hint.value) previewId.value = null
}
/** Bumped on reload so a stale page from before can't land in the new list. */
let generation = 0

function order(id: string): number {
  return selected.value.indexOf(id) + 1
}

function hasAccess(state: GalleryPermission | null): boolean {
  return state === "granted" || state === "limited"
}

async function loadPage() {
  if (loading.value || !hasAccess(permission.value)) return
  const gen = generation
  loading.value = true
  loadError.value = null
  try {
    const page = await gallery.recent(items.value.length, PAGE)
    if (disposed || gen !== generation) return
    const known = new Set(items.value.map((i) => i.id))
    items.value.push(...page.items.filter((i) => !known.has(i.id)))
    hasMore.value = page.hasMore
  } catch {
    if (!disposed && gen === generation) loadError.value = "Couldn't load your gallery."
  } finally {
    if (gen === generation) loading.value = false
  }
}

function reload() {
  generation++
  loading.value = false
  items.value = []
  hasMore.value = false
  broken.clear()
  // Keep picks that are still visible after the reload (pruned in attach).
  void loadPage()
}

function onScroll() {
  const el = scroller.value
  if (!el || !hasMore.value || loading.value) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 400) void loadPage()
}

async function refreshPermission() {
  try {
    const state = await gallery.permission()
    if (disposed) return
    const gained = hasAccess(state) && !hasAccess(permission.value)
    permission.value = state
    if (gained) reload()
  } catch {
    if (!disposed) permission.value = "prompt"
  }
}

/** Only on a press: asks for access (Android 14 partial access: re-opens "select photos"). */
async function allow() {
  try {
    const state = await gallery.requestPermission()
    if (disposed) return
    permission.value = state
    if (hasAccess(state)) reload()
  } catch {
    // Leave the current state; the user can still browse files.
  }
}

function toggle(item: GalleryItem) {
  hint.value = null
  const at = selected.value.indexOf(item.id)
  if (at >= 0) {
    selected.value.splice(at, 1)
    return
  }
  if (selected.value.length >= props.remaining) {
    hint.value =
      props.remaining > 0
        ? `You can add ${props.remaining} more ${props.remaining === 1 ? "file" : "files"} to this message.`
        : "This message already has as many files as it can take."
    return
  }
  const limit = attachmentsStore.maxBytes(item.kind)
  if (item.size > 0 && limit > 0 && item.size > limit) {
    hint.value = `${item.kind === "video" ? "This video" : "This photo"} is larger than the ${formatBytes(limit)} limit.`
    return
  }
  selected.value.push(item.id)
}

function clearSelection() {
  selected.value = []
  hint.value = null
}

async function attachSelected() {
  if (reading.value || !selected.value.length) return
  const byId = new Map(items.value.map((i) => [i.id, i]))
  const picked = selected.value.map((id) => byId.get(id)).filter((i) => !!i)
  reading.value = true
  hint.value = null
  const files: AttachInput[] = []
  let failed = 0
  for (const item of picked) {
    try {
      const file = await readItem(item)
      const edit = edits.get(item.id)
      files.push(edit ? { file, edit, edited: editedFiles.get(item.id) } : file)
    } catch {
      failed++
    }
  }
  if (disposed) return
  reading.value = false
  if (failed) {
    hint.value = `${failed} ${failed === 1 ? "file" : "files"} couldn't be read.`
  }
  if (files.length) {
    selected.value = []
    emit("attach", files, !failed)
  }
}

async function capture() {
  if (capturing.value) return
  capturing.value = true
  cameraNote.value = null
  cameraDenied.value = false
  hint.value = null
  try {
    const shot = await gallery.takePhoto()
    if (!shot || disposed) return
    const file = await readCapturedPhoto(shot)
    // Keep the dock open: the user may still pick from the gallery.
    if (!disposed) emit("attach", [file], false)
  } catch (err) {
    const code = (err as { code?: string } | null)?.code
    if (code === "camera_denied") {
      cameraNote.value = "Camera access is off"
      cameraDenied.value = true
    } else if (code === "no_camera_app") {
      cameraNote.value = "No camera app found"
    } else {
      cameraNote.value = "Couldn't take the photo"
    }
  } finally {
    capturing.value = false
  }
}

// Back from the system settings (or another app that took photos).
function onVisibility() {
  if (document.visibilityState !== "visible") return
  const before = permission.value
  void refreshPermission().then(() => {
    if (!disposed && hasAccess(before) && hasAccess(permission.value) && !capturing.value) reload()
  })
}

onMounted(() => {
  document.addEventListener("visibilitychange", onVisibility)
  void refreshPermission()
})

onBeforeUnmount(() => {
  disposed = true
  document.removeEventListener("visibilitychange", onVisibility)
  for (const url of editedUrls.values()) URL.revokeObjectURL(url)
})
</script>

<style scoped>
.tile {
  aspect-ratio: 1 / 1;
  -webkit-tap-highlight-color: transparent;
}

.dock-btn {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  height: 2.25rem;
  padding: 0 0.75rem;
  border-radius: 0.375rem;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--orb-text-muted);
}

.dock-btn:active {
  background-color: var(--orb-bg-hover);
  color: var(--orb-text-primary);
}

.dock-btn:disabled {
  opacity: 0.5;
}
</style>
