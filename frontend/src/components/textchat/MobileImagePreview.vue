<template>
  <!-- Mobile full-screen preview of photos about to be attached (gallery dock or
       composer thumbnails): swipe sideways between them, up/down to close, and
       crop/rotate one. Crops are applied before the upload, so the uncropped
       photo never leaves the device. -->
  <Teleport to="body">
    <div
      v-if="item"
      class="fixed inset-0 z-[100] flex flex-col bg-black text-white safe-area-pad"
      role="dialog"
      aria-modal="true"
      :aria-label="mode === 'crop' ? `Crop ${item.name}` : item.name"
      tabindex="-1"
      data-testid="mobile-image-preview"
      @keydown.esc="back"
      @keydown.left="mode === 'view' && go(-1)"
      @keydown.right="mode === 'view' && go(1)">
      <div
        class="flex items-center gap-1 pl-1 pr-2 py-1 shrink-0"
        :style="{ opacity: chromeOpacity }">
        <button
          type="button"
          class="w-11 h-11 flex items-center justify-center rounded-full active:bg-white/10"
          :aria-label="mode === 'crop' ? 'Cancel crop' : 'Close preview'"
          data-testid="mobile-preview-close"
          @click="back">
          <PhX v-if="mode === 'view'" class="w-6 h-6" />
          <PhArrowLeft v-else class="w-6 h-6" />
        </button>
        <div class="flex-1 min-w-0 flex flex-col">
          <span class="truncate text-sm text-theme-text-primary/90">
            {{ mode === "crop" ? "Crop" : item.name }}
          </span>
          <span
            v-if="mode === 'view' && items.length > 1"
            class="text-xs text-theme-text-primary/50 tabular-nums"
            data-testid="mobile-preview-position">
            {{ index + 1 }} / {{ items.length }}
          </span>
        </div>
        <button
          v-if="mode === 'view' && item.selectionOrder !== undefined"
          type="button"
          class="w-11 h-11 flex items-center justify-center"
          :aria-pressed="item.selectionOrder > 0"
          :aria-label="item.selectionOrder > 0 ? 'Unselect' : 'Select'"
          data-testid="mobile-preview-select"
          @click="emit('toggleSelect', item.key)">
          <span
            class="w-7 h-7 flex items-center justify-center rounded-full border-2 text-sm font-bold"
            :class="
              item.selectionOrder > 0
                ? 'border-white bg-theme-accent text-theme-text-on-accent'
                : 'border-white/90 bg-black/25 text-transparent'
            "
            aria-hidden="true">
            {{ item.selectionOrder || "" }}
          </span>
        </button>
      </div>

      <template v-if="mode === 'view'">
        <!-- Track: the current photo with its neighbours beside it, off-stage until
             a swipe drags them in. Keyed, so the neighbour that slides in stays the
             same (already loaded) element afterwards. -->
        <div
          ref="stage"
          class="relative flex-1 min-h-0 overflow-hidden touch-none select-none"
          data-testid="mobile-preview-stage"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp">
          <div
            v-for="s in slides"
            :key="s.item.key"
            class="absolute inset-0 flex items-center justify-center p-2"
            :style="slideStyle(s.offset)"
            :data-active="s.offset === 0 ? '' : undefined">
            <img
              v-if="!broken.has(s.item.src)"
              :src="s.item.src"
              :alt="s.item.name"
              draggable="false"
              class="max-w-full max-h-full object-contain pointer-events-none"
              :data-testid="s.offset === 0 ? 'mobile-preview-image' : undefined"
              @error="broken.add(s.item.src)" />
            <p v-else class="text-sm text-theme-text-primary/60">This photo could not be shown.</p>
          </div>
          <span
            v-if="item.edit"
            class="absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-black/60 text-xs text-white/80">
            Edited
          </span>
        </div>
        <p
          v-if="error || notice"
          class="shrink-0 px-4 pb-1 text-xs"
          :class="error ? 'text-theme-danger' : 'text-theme-text-primary/80'"
          data-testid="mobile-preview-error">
          {{ error || notice }}
        </p>
        <div class="shrink-0 flex items-center gap-2 px-3 py-2" :style="{ opacity: chromeOpacity }">
          <button
            v-if="item.editable"
            type="button"
            class="h-11 px-4 flex items-center gap-2 rounded-full bg-white/10 text-sm font-medium active:bg-white/20 disabled:opacity-50"
            :disabled="opening"
            data-testid="mobile-preview-crop"
            @click="openCrop">
            <PhSpinner v-if="opening" class="w-5 h-5 animate-spin" aria-hidden="true" />
            <PhCrop v-else class="w-5 h-5" aria-hidden="true" />
            Crop
          </button>
          <button
            v-if="actionLabel"
            type="button"
            class="orb-button orb-button-primary ml-auto h-11 px-5 rounded-full bg-theme-accent text-sm font-semibold text-theme-text-on-accent active:opacity-80 disabled:opacity-50"
            :disabled="actionDisabled"
            data-testid="mobile-preview-action"
            @click="emit('action', item.key)">
            {{ actionLabel }}
          </button>
        </div>
      </template>

      <template v-else-if="file">
        <div class="flex-1 min-h-0 flex flex-col pb-1">
          <ImageCropEditor ref="editor" :source="file" :initial="item.edit" variant="fullscreen" />
        </div>
        <p v-if="error" class="shrink-0 px-4 pb-1 text-xs text-theme-danger">{{ error }}</p>
        <div class="shrink-0 flex items-center gap-2 px-3 py-2">
          <button
            type="button"
            class="h-11 px-4 rounded-full text-sm text-theme-text-primary/80 active:bg-white/10"
            :disabled="saving"
            data-testid="mobile-preview-reset"
            @click="editor?.reset()">
            Reset
          </button>
          <button
            type="button"
            class="ml-auto h-11 px-4 rounded-full text-sm text-theme-text-primary/80 active:bg-white/10"
            :disabled="saving"
            @click="mode = 'view'">
            Cancel
          </button>
          <button
            type="button"
            class="orb-button orb-button-primary h-11 px-5 rounded-full bg-theme-accent text-sm font-semibold text-theme-text-on-accent active:opacity-80 disabled:opacity-50"
            :disabled="saving || !editor?.ready"
            data-testid="mobile-preview-crop-done"
            @click="saveCrop">
            {{ saving ? "Saving…" : "Done" }}
          </button>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue"
import { PhArrowLeft, PhCrop, PhSpinner, PhX } from "@phosphor-icons/vue"
import ImageCropEditor from "./ImageCropEditor.vue"
import type { MobilePreviewItem } from "./mobileImagePreview"
import { slideDuration, slidePitch } from "./attachments/lightboxLayout"
import {
  type SwipeAxis,
  canStep,
  swipeAxis,
  swipeOffset,
  swipeOutcome,
} from "./attachments/lightboxSwipe"
import { pushBackHandler } from "@/services/backButton"
import { editImage, type ImageEdit } from "@/utils/editImage"

const props = defineProps<{
  items: MobilePreviewItem[]
  /** Key of the photo on screen. */
  current: string
  /** The picked file of a photo, read only when its crop opens. */
  loadFile: (key: string) => Promise<File>
  actionLabel?: string
  actionDisabled?: boolean
  /** A message from the parent (a refused pick). */
  notice?: string | null
  /** Open straight in crop mode (the composer thumbnail's crop button). */
  startInCrop?: boolean
}>()

const emit = defineEmits<{
  "update:current": [key: string]
  /** A new edit for a photo (null = back to the picked file) and the file it produced. */
  edit: [key: string, edit: ImageEdit | null, file: File]
  toggleSelect: [key: string]
  action: [key: string]
  /** Two or fewer photos left after the current one (the gallery loads more). */
  nearEnd: []
  close: []
}>()

const index = computed(() =>
  Math.max(
    0,
    props.items.findIndex((i) => i.key === props.current),
  ),
)
const item = computed<MobilePreviewItem | undefined>(() => props.items[index.value])

const editor = useTemplateRef<InstanceType<typeof ImageCropEditor>>("editor")
const stage = useTemplateRef<HTMLElement>("stage")
const mode = ref<"view" | "crop">("view")
/** The current photo's picked file, once read for a crop. */
const file = shallowRef<File | null>(null)
let fileKey: string | null = null
const opening = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const broken = reactive(new Set<string>())
let disposed = false

watch(
  () => props.current,
  () => {
    error.value = null
    if (index.value >= props.items.length - 3) emit("nearEnd")
  },
  { immediate: true },
)
// The photo was removed (e.g. its upload dropped): nothing left to show.
watch(
  () => props.items.length,
  (n) => {
    if (!n) emit("close")
  },
)

// ── Crop ──
async function openCrop() {
  const cur = item.value
  if (opening.value || !cur) return
  opening.value = true
  error.value = null
  try {
    if (fileKey !== cur.key) {
      file.value = await props.loadFile(cur.key)
      fileKey = cur.key
    }
    if (!disposed && item.value?.key === cur.key) mode.value = "crop"
  } catch {
    error.value = "This photo could not be opened."
  } finally {
    opening.value = false
  }
}

async function saveCrop() {
  const edit = editor.value?.result()
  const source = file.value
  const key = fileKey
  if (!edit || !source || !key || saving.value) return
  saving.value = true
  error.value = null
  try {
    const out = await editImage(source, edit)
    if (disposed) return
    emit("edit", key, out === source ? null : edit, out)
    mode.value = "view"
  } catch {
    error.value = "The photo could not be cropped."
  } finally {
    saving.value = false
  }
}

// ── Track and swipes (as in AttachmentLightbox, without zoom) ──
const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
const EASE = "cubic-bezier(0.2, 0, 0, 1)"
const TAP_SLOP = 8
const stageSize = ref({ w: 0, h: 0 })
const drag = reactive({ x: 0, y: 0 })
/** Set while the track animates (a committed swipe or a cancelled one settling), in ms. */
const slideMs = ref(0)

const slides = computed(() => {
  const out: { item: MobilePreviewItem; offset: number }[] = []
  for (const offset of [-1, 0, 1]) {
    const it = props.items[index.value + offset]
    if (it) out.push({ item: it, offset })
  }
  return out
})

/** 0 → 1 as a vertical drag nears the point where it would close. */
const dismissProgress = computed(() => {
  const h = stageSize.value.h
  return h ? Math.min(1, Math.abs(drag.y) / (h * 0.4)) : 0
})
const chromeOpacity = computed(() => Math.max(0, 1 - 2 * dismissProgress.value))

function slideStyle(offset: number) {
  const x = offset * slidePitch(stageSize.value.w) + drag.x
  const y = offset === 0 ? drag.y : 0
  const scale = offset === 0 ? 1 - 0.2 * dismissProgress.value : 1
  const style: Record<string, string> = {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
  }
  if (offset === 0 && dismissProgress.value) style.opacity = String(1 - 0.5 * dismissProgress.value)
  if (slideMs.value) style.transition = `transform ${slideMs.value}ms ${EASE}`
  return style
}

type Point = { x: number; y: number }
let swipe: {
  id: number
  start: Point
  axis: SwipeAxis | null
  last: Point
  at: number
  vx: number
  vy: number
} | null = null
let sliding = false

function onPointerDown(e: PointerEvent) {
  if (swipe || sliding || (e.pointerType === "mouse" && e.button !== 0)) return
  const p = { x: e.clientX, y: e.clientY }
  slideMs.value = 0
  // Touch pointers are captured by their target implicitly.
  swipe = { id: e.pointerId, start: p, axis: null, last: p, at: performance.now(), vx: 0, vy: 0 }
}

function onPointerMove(e: PointerEvent) {
  const g = swipe
  if (!g || e.pointerId !== g.id) return
  const p = { x: e.clientX, y: e.clientY }
  const dx = p.x - g.start.x
  const dy = p.y - g.start.y
  if (!g.axis) {
    if (Math.hypot(dx, dy) <= TAP_SLOP) return
    g.axis = swipeAxis(dx, dy)
  }
  // Finger speed, lightly smoothed (px/ms).
  const now = performance.now()
  const dt = Math.max(1, now - g.at)
  g.vx = 0.6 * ((p.x - g.last.x) / dt) + 0.4 * g.vx
  g.vy = 0.6 * ((p.y - g.last.y) / dt) + 0.4 * g.vy
  g.last = p
  g.at = now
  if (g.axis === "x") drag.x = swipeOffset(dx, index.value, props.items.length)
  else drag.y = dy
}

function onPointerUp(e: PointerEvent) {
  const g = swipe
  if (!g || e.pointerId !== g.id) return
  swipe = null
  if (!g.axis) return
  // A finger resting before lifting is no flick.
  const still = performance.now() - g.at > 100
  const outcome =
    e.type !== "pointerup"
      ? { kind: "cancel" as const }
      : swipeOutcome({
          axis: g.axis,
          d: g.axis === "x" ? drag.x : drag.y,
          v: still ? 0 : g.axis === "x" ? g.vx : g.vy,
          size: g.axis === "x" ? stageSize.value.w : stageSize.value.h,
          index: index.value,
          count: props.items.length,
        })
  if (outcome.kind === "step") void slideTo(outcome.dir, still ? 0 : g.vx)
  else if (outcome.kind === "dismiss") emit("close")
  else settle()
}

/** A cancelled drag springs back. */
function settle() {
  if (!drag.x && !drag.y) return
  slideMs.value = reduceMotion ? 0 : 180
  drag.x = 0
  drag.y = 0
}

/** Previous/next (keys, tests): slides to a neighbour; no wrap-around. */
function go(dir: 1 | -1) {
  if (canStep(index.value, props.items.length, dir)) void slideTo(dir, 0)
}

/**
 * Moves the track by one photo: the neighbour beside the current one slides into
 * place (at the finger's speed), then the current key changes with the offset
 * reset in the same render, so the photo that came in doesn't move or reload.
 */
async function slideTo(dir: 1 | -1, speed: number) {
  if (sliding) return
  const next = props.items[index.value + dir]
  if (!next) return
  sliding = true
  try {
    if (!reduceMotion) {
      const target = -dir * slidePitch(stageSize.value.w)
      const ms = slideDuration(target - drag.x, speed)
      slideMs.value = ms
      drag.x = target
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
    slideMs.value = 0
    drag.x = 0
    drag.y = 0
    if (!disposed) emit("update:current", next.key)
  } finally {
    sliding = false
  }
}

function measure() {
  const el = stage.value
  if (el) stageSize.value = { w: el.clientWidth, h: el.clientHeight }
}
let resizeObserver: ResizeObserver | null = null
// The stage is re-created when leaving crop mode.
watch(stage, (el, old) => {
  if (old) resizeObserver?.unobserve(old)
  if (el) {
    resizeObserver?.observe(el)
    measure()
  }
})

function back() {
  if (mode.value === "crop" && !saving.value) mode.value = "view"
  else if (mode.value === "view") emit("close")
}

let removeBack: (() => void) | null = null
onMounted(() => {
  removeBack = pushBackHandler(back)
  resizeObserver = new ResizeObserver(measure)
  if (stage.value) resizeObserver.observe(stage.value)
  measure()
  if (props.startInCrop && item.value?.editable) void openCrop()
})

onBeforeUnmount(() => {
  disposed = true
  removeBack?.()
  resizeObserver?.disconnect()
})
</script>
