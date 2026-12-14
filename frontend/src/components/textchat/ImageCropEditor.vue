<template>
  <!-- Crop/rotate stage and tools, shared by the desktop dialog (ImageEditModal)
       and the mobile full-screen preview (MobileImagePreview). The parent owns
       Apply/Cancel and reads the edit with result(). -->
  <div class="flex flex-col gap-3" :class="fullscreen ? 'flex-1 min-h-0' : ''">
    <!-- Stage: the rotated image with the crop box over it; sized from its box. -->
    <div
      ref="stage"
      class="flex items-center justify-center select-none"
      :class="fullscreen ? 'flex-1 min-h-0 p-4' : 'min-h-[200px]'">
      <p v-if="loadError" class="text-theme-danger">{{ loadError }}</p>
      <p
        v-else-if="!bitmap || !scale"
        :class="fullscreen ? 'text-theme-text-primary/60' : 'text-theme-text-muted'">
        Loading…
      </p>
      <div
        v-else
        class="relative overflow-hidden touch-none"
        :style="{ width: `${displayW}px`, height: `${displayH}px` }">
        <canvas ref="canvas" class="block w-full h-full" />
        <div
          class="absolute border-2 border-white cursor-move"
          style="box-shadow: 0 0 0 9999px rgb(0 0 0 / 0.55)"
          :style="cropStyle"
          data-testid="image-edit-crop"
          @pointerdown="startDrag($event, null)">
          <!-- Rule-of-thirds guides -->
          <div class="absolute inset-0 pointer-events-none">
            <div class="absolute inset-y-0 left-1/3 border-l border-white/40" />
            <div class="absolute inset-y-0 left-2/3 border-l border-white/40" />
            <div class="absolute inset-x-0 top-1/3 border-t border-white/40" />
            <div class="absolute inset-x-0 top-2/3 border-t border-white/40" />
          </div>
          <div
            v-for="h in HANDLES"
            :key="h.name"
            class="absolute rounded-sm bg-white border border-black/40 shadow"
            :class="[h.cls, fullscreen ? 'w-7 h-7' : 'w-5 h-5']"
            :data-handle="h.name"
            @pointerdown="startDrag($event, h)" />
        </div>
      </div>
    </div>

    <!-- Tools -->
    <div
      class="flex items-center gap-2"
      :class="fullscreen ? 'shrink-0 px-3 flex-nowrap' : 'flex-wrap'">
      <div class="flex gap-1 shrink-0">
        <button
          type="button"
          :class="[toolBtn, fullscreen ? 'w-10 h-10' : 'w-8 h-8']"
          title="Rotate left"
          aria-label="Rotate left"
          :disabled="!bitmap"
          @click="rotate(-90)">
          <PhArrowCounterClockwise :class="fullscreen ? 'w-5 h-5' : 'w-4 h-4'" />
        </button>
        <button
          type="button"
          :class="[toolBtn, fullscreen ? 'w-10 h-10' : 'w-8 h-8']"
          title="Rotate right"
          aria-label="Rotate right"
          data-testid="image-edit-rotate-right"
          :disabled="!bitmap"
          @click="rotate(90)">
          <PhArrowClockwise :class="fullscreen ? 'w-5 h-5' : 'w-4 h-4'" />
        </button>
      </div>
      <div
        class="flex gap-1"
        :class="fullscreen ? 'min-w-0 overflow-x-auto [scrollbar-width:none]' : 'flex-wrap'"
        role="group"
        aria-label="Aspect ratio">
        <button
          v-for="p in PRESETS"
          :key="p.label"
          type="button"
          class="shrink-0 px-2.5 rounded text-xs font-medium transition-colors"
          :class="[
            fullscreen ? 'h-10' : 'h-8',
            ratio === p.ratio
              ? 'bg-theme-accent text-theme-text-on-accent'
              : fullscreen
                ? 'bg-white/10 text-theme-text-primary/80 active:bg-white/20'
                : 'bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-secondary',
          ]"
          :aria-pressed="ratio === p.ratio"
          :data-testid="`image-edit-ratio-${p.label}`"
          :disabled="!bitmap"
          @click="setRatio(p.ratio)">
          {{ p.label }}
        </button>
      </div>
      <span v-if="crop && !fullscreen" class="ml-auto text-xs text-theme-text-muted tabular-nums">
        {{ Math.round(crop.w) }} × {{ Math.round(crop.h) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue"
import { PhArrowClockwise, PhArrowCounterClockwise } from "@phosphor-icons/vue"
import { isAnimatedImage } from "@/utils/compressImage"
import {
  centeredCrop,
  clampCrop,
  moveCrop,
  resizeCrop,
  rotateBy,
  rotatedSize,
  type CropHandle,
  type CropRect,
  type ImageEdit,
  type Rotation,
} from "@/utils/editImage"

const props = defineProps<{
  /** The picked image; edits always start from it. */
  source: File
  initial: ImageEdit | null
  variant: "dialog" | "fullscreen"
}>()

const fullscreen = computed(() => props.variant === "fullscreen")
const toolBtn = computed(() =>
  fullscreen.value
    ? "flex items-center justify-center rounded bg-white/10 text-theme-text-primary active:bg-white/20"
    : "flex items-center justify-center rounded bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary",
)

const PRESETS: { label: string; ratio: number | null }[] = [
  { label: "Free", ratio: null },
  { label: "1:1", ratio: 1 },
  { label: "4:3", ratio: 4 / 3 },
  { label: "3:4", ratio: 3 / 4 },
  { label: "16:9", ratio: 16 / 9 },
  { label: "9:16", ratio: 9 / 16 },
]
const HANDLES: (CropHandle & { name: string; cls: string })[] = [
  { name: "nw", sx: -1, sy: -1, cls: "left-0 top-0 cursor-nwse-resize" },
  { name: "ne", sx: 1, sy: -1, cls: "right-0 top-0 cursor-nesw-resize" },
  { name: "sw", sx: -1, sy: 1, cls: "left-0 bottom-0 cursor-nesw-resize" },
  { name: "se", sx: 1, sy: 1, cls: "right-0 bottom-0 cursor-nwse-resize" },
]
/** Smallest crop side, in screen px. */
const MIN_DISPLAY_PX = 32
/** The dialog's stage height, as a share of the window (its width comes from the dialog). */
const DIALOG_STAGE_HEIGHT = 0.6

const stage = useTemplateRef<HTMLElement>("stage")
const canvas = useTemplateRef<HTMLCanvasElement>("canvas")
const bitmap = shallowRef<ImageBitmap | null>(null)
const loadError = ref<string | null>(null)

const rotation = ref<Rotation>(props.initial?.rotation ?? 0)
const crop = ref<CropRect | null>(props.initial?.crop ?? null)
const ratio = ref<number | null>(null)

const rotW = computed(() =>
  bitmap.value ? rotatedSize(bitmap.value.width, bitmap.value.height, rotation.value)[0] : 0,
)
const rotH = computed(() =>
  bitmap.value ? rotatedSize(bitmap.value.width, bitmap.value.height, rotation.value)[1] : 0,
)

// Display size: fit the rotated image in the stage's content box.
const stageSize = ref({ w: 0, h: 0 })
const scale = computed(() => {
  const { w, h } = stageSize.value
  if (!rotW.value || w <= 0 || h <= 0) return 0
  return Math.min(w / rotW.value, h / rotH.value, 4)
})
const displayW = computed(() => Math.round(rotW.value * scale.value))
const displayH = computed(() => Math.round(rotH.value * scale.value))

const cropStyle = computed(() => {
  const c = crop.value
  if (!c) return {}
  const s = scale.value
  return {
    left: `${c.x * s}px`,
    top: `${c.y * s}px`,
    width: `${c.w * s}px`,
    height: `${c.h * s}px`,
  }
})

function fullCrop(): CropRect {
  return ratio.value
    ? centeredCrop(rotW.value, rotH.value, ratio.value)
    : { x: 0, y: 0, w: rotW.value, h: rotH.value }
}

function draw() {
  const el = canvas.value
  const bmp = bitmap.value
  if (!el || !bmp) return
  const dpr = window.devicePixelRatio || 1
  el.width = Math.max(1, Math.round(displayW.value * dpr))
  el.height = Math.max(1, Math.round(displayH.value * dpr))
  const ctx = el.getContext("2d")
  if (!ctx) return
  const s = scale.value * dpr
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, el.width, el.height)
  ctx.imageSmoothingQuality = "high"
  ctx.translate(el.width / 2, el.height / 2)
  ctx.rotate((rotation.value * Math.PI) / 180)
  ctx.scale(s, s)
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
}

watch([bitmap, rotation, displayW, displayH], () => void nextTick(draw))

function rotate(delta: 90 | -90) {
  rotation.value = rotateBy(rotation.value, delta)
  crop.value = fullCrop()
}

function setRatio(r: number | null) {
  ratio.value = r
  if (r) crop.value = centeredCrop(rotW.value, rotH.value, r)
}

/** Back to the uncropped, unrotated image. */
function reset() {
  rotation.value = 0
  ratio.value = null
  crop.value = fullCrop()
}

// --- Dragging --------------------------------------------------------------

let drag: {
  id: number
  handle: CropHandle | null
  startX: number
  startY: number
  start: CropRect
} | null = null

function startDrag(e: PointerEvent, handle: CropHandle | null) {
  if (!crop.value || e.button > 0) return
  // A handle's press bubbles to the crop box: the handle already took it.
  if (!handle && (e.target as HTMLElement).dataset.handle) return
  e.preventDefault()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, handle, startX: e.clientX, startY: e.clientY, start: { ...crop.value } }
  window.addEventListener("pointermove", onDrag)
  window.addEventListener("pointerup", endDrag)
  window.addEventListener("pointercancel", endDrag)
}

function onDrag(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  const dx = (e.clientX - drag.startX) / scale.value
  const dy = (e.clientY - drag.startY) / scale.value
  crop.value = drag.handle
    ? resizeCrop(
        drag.start,
        drag.handle,
        dx,
        dy,
        rotW.value,
        rotH.value,
        ratio.value,
        MIN_DISPLAY_PX / scale.value,
      )
    : moveCrop(drag.start, dx, dy, rotW.value, rotH.value)
}

function endDrag(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  drag = null
  removeDragListeners()
}

function removeDragListeners() {
  window.removeEventListener("pointermove", onDrag)
  window.removeEventListener("pointerup", endDrag)
  window.removeEventListener("pointercancel", endDrag)
}

// --- Lifecycle ---------------------------------------------------------------

function measure() {
  const el = stage.value
  if (!el) return
  const cs = getComputedStyle(el)
  const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
  const h = fullscreen.value
    ? el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
    : window.innerHeight * DIALOG_STAGE_HEIGHT
  stageSize.value = { w: Math.max(0, w), h: Math.max(0, h) }
}

let resizeObserver: ResizeObserver | null = null
let unmounted = false

onMounted(async () => {
  measure()
  resizeObserver = new ResizeObserver(measure)
  if (stage.value) resizeObserver.observe(stage.value)
  window.addEventListener("resize", measure)
  try {
    if (await isAnimatedImage(props.source)) {
      loadError.value = "Animated images can't be edited."
      return
    }
    // from-image: the editor works on the upright image, like the upload.
    const bmp = await createImageBitmap(props.source, { imageOrientation: "from-image" })
    if (unmounted) {
      bmp.close()
      return
    }
    bitmap.value = bmp
    const [w, h] = rotatedSize(bmp.width, bmp.height, rotation.value)
    crop.value = crop.value ? clampCrop(crop.value, w, h) : { x: 0, y: 0, w, h }
  } catch {
    loadError.value = "This image could not be opened."
  }
})

onBeforeUnmount(() => {
  unmounted = true
  resizeObserver?.disconnect()
  window.removeEventListener("resize", measure)
  removeDragListeners()
  bitmap.value?.close()
})

const ready = computed(() => !!bitmap.value && !!crop.value)

/** The current edit, clamped to the image; null until the image is loaded. */
function result(): ImageEdit | null {
  if (!bitmap.value || !crop.value) return null
  return { rotation: rotation.value, crop: clampCrop(crop.value, rotW.value, rotH.value) }
}

defineExpose({ ready, result, reset })
</script>
