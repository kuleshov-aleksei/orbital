<template>
  <Teleport to="body">
    <!-- safe-area-pad: teleported to <body>, this escapes #app's safe-area padding.
         The backdrop still covers the system bars (absolute inset-0 ignores padding);
         the top bar and the stage stay clear of them. -->
    <div
      class="fixed inset-0 z-[100] flex flex-col safe-area-pad"
      :class="{ 'pointer-events-none': closing }"
      role="dialog"
      aria-modal="true"
      :aria-label="current.filename"
      data-testid="attachment-lightbox">
      <div
        ref="backdrop"
        class="absolute inset-0 bg-black/90"
        :class="{ 'transition-opacity duration-200': smoothZoom }"
        :style="{ opacity: backdropOpacity }"
        aria-hidden="true" />
      <div
        data-chrome
        class="relative flex items-center gap-2 text-sm text-theme-text-primary/90"
        :style="{ opacity: chromeOpacity }"
        :class="isMobile ? 'pl-4 pr-1 py-1' : 'px-4 py-2'">
        <!-- Mobile: name and meta on two lines, so a long name truncates instead of
             squeezing the buttons. -->
        <div class="min-w-0 flex" :class="isMobile ? 'flex-col' : 'items-center gap-2'">
          <span class="truncate">{{ current.filename }}</span>
          <span class="text-theme-text-primary/50 flex-shrink-0" :class="isMobile ? 'text-xs' : ''">
            {{ formatBytes(current.size)
            }}<template v-if="images.length > 1"> · {{ index + 1 }} / {{ images.length }}</template>
          </span>
        </div>
        <div class="ml-auto flex items-center flex-shrink-0" :class="isMobile ? '' : 'gap-1'">
          <button
            v-if="canCopy"
            type="button"
            :class="btn"
            :title="copyTitle"
            aria-label="Copy image"
            data-testid="lightbox-copy"
            :disabled="copyState === 'busy'"
            @click="copyCurrent">
            <PhSpinner v-if="copyState === 'busy'" class="w-5 h-5 animate-spin" />
            <PhCheck v-else-if="copyState === 'done'" class="w-5 h-5 text-theme-success" />
            <PhCopy
              v-else
              class="w-5 h-5"
              :class="{ 'text-theme-danger': copyState === 'error' }" />
          </button>
          <button
            type="button"
            :class="btn"
            title="Open original"
            @click="openAttachment(current.id, 'original')">
            <PhArrowSquareOut class="w-5 h-5" />
          </button>
          <button
            type="button"
            :class="btn"
            title="Download"
            @click="openAttachment(current.id, 'download')">
            <PhDownloadSimple class="w-5 h-5" />
          </button>
          <button ref="closeBtn" type="button" :class="btn" title="Close (Esc)" @click="close()">
            <PhX class="w-5 h-5" />
          </button>
        </div>
      </div>
      <!-- Stage: owns the gestures (zoom/pan; on touch, swipe sideways between images
           and up/down to close); a tap on its empty area closes. -->
      <div
        ref="stage"
        class="relative flex-1 min-h-0 overflow-hidden touch-none select-none"
        @click.self="onBackdropClick"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @wheel.prevent="onWheel">
        <!-- Track: the current image with its neighbours beside it, off-stage until a
             swipe drags them in. Keyed by id, so the neighbour that slides in is the
             same (already loaded) element afterwards. -->
        <LightboxSlide
          v-for="s in slides"
          :key="s.att.id"
          :attachment="s.att"
          :exact="s.frame.exact"
          :active="s.offset === 0"
          :placeholder-src="placeholder?.id === s.att.id ? placeholder.src : null"
          :class="[
            s.offset === 0 && (zoom.s > 1 ? 'cursor-grab' : 'cursor-zoom-in'),
            { 'transition-transform duration-200 ease-out': smoothZoom },
          ]"
          :style="slideStyle(s)"
          @natural="(d) => (naturals[s.att.id] = d)"
          @loaded="loadedIds.add(s.att.id)" />
        <PhSpinner
          v-if="frame && !loadedIds.has(current.id)"
          data-chrome
          class="absolute bottom-3 right-3 w-5 h-5 text-theme-text-primary/70 animate-spin"
          aria-label="Loading full image" />
        <button
          v-if="images.length > 1"
          data-chrome
          type="button"
          :class="[btn, 'absolute left-4 top-1/2 -translate-y-1/2 bg-black/40']"
          :style="{ opacity: chromeOpacity }"
          aria-label="Previous image"
          @pointerdown.stop
          @click="go(-1)">
          <PhCaretLeft class="w-6 h-6" />
        </button>
        <button
          v-if="images.length > 1"
          data-chrome
          type="button"
          :class="[btn, 'absolute right-4 top-1/2 -translate-y-1/2 bg-black/40']"
          :style="{ opacity: chromeOpacity }"
          aria-label="Next image"
          @pointerdown.stop
          @click="go(1)">
          <PhCaretRight class="w-6 h-6" />
        </button>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  useTemplateRef,
  watch,
} from "vue"
import {
  PhArrowSquareOut,
  PhCaretLeft,
  PhCaretRight,
  PhCheck,
  PhCopy,
  PhDownloadSimple,
  PhSpinner,
  PhX,
} from "@phosphor-icons/vue"
import { openAttachment } from "@/services/attachments/urls"
import { clipboardImageSupported, copyImageToClipboard } from "@/services/attachments/clipboard"
import { pushBackHandler } from "@/services/backButton"
import { formatBytes } from "@/utils/formatBytes"
import { useAppStore } from "@/stores/app"
import type { TextAttachment } from "@/types/textChat"
import LightboxSlide from "./LightboxSlide.vue"
import { type Frame, type Size, fitFrame, slideDuration, slidePitch } from "./lightboxLayout"
import { type SwipeAxis, canStep, swipeAxis, swipeOffset, swipeOutcome } from "./lightboxSwipe"

const props = defineProps<{
  images: TextAttachment[]
  startIndex: number
  /** Holds the image tiles (`data-attachment-id`) the lightbox grows from and shrinks back to. */
  originRoot?: HTMLElement | null
}>()
const emit = defineEmits<{ close: [] }>()

const appStore = useAppStore()
const isMobile = computed(() => appStore.isMobile)
// Touch-sized (44 px) on mobile.
const btn = computed(
  () =>
    `${isMobile.value ? "w-11 h-11" : "w-9 h-9"} flex items-center justify-center rounded-full text-white/80 hover:text-white hover:bg-white/10 transition-colors`,
)
const index = ref(Math.min(props.startIndex, props.images.length - 1))
const current = computed(() => props.images[index.value])
const closeBtn = useTemplateRef<HTMLButtonElement>("closeBtn")
const backdrop = useTemplateRef<HTMLDivElement>("backdrop")
const stage = useTemplateRef<HTMLDivElement>("stage")
/** The current image's frame (the open/close animations move it). */
function frameEl(): HTMLElement | null {
  return stage.value?.querySelector<HTMLElement>("[data-active]") ?? null
}

// Copying the shown image (web Clipboard API; hidden in the Android app).
const canCopy = clipboardImageSupported()
const copyState = ref<"idle" | "busy" | "done" | "error">("idle")
const copyTitle = computed(() => {
  if (copyState.value === "error") return "Could not copy the image"
  if (copyState.value === "done") return "Copied to clipboard"
  return "Copy image (Ctrl+C)"
})
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function copyCurrent() {
  const att = current.value
  if (!att || !canCopy || copyState.value === "busy") return
  copyState.value = "busy"
  try {
    await copyImageToClipboard(att.id)
    copyState.value = "done"
  } catch {
    copyState.value = "error"
  }
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copyTimer = null
    copyState.value = "idle"
  }, 1800)
}

// Per image, as its slide reports them: the original's natural size (for images
// without stored dimensions) and whether the original has loaded.
const naturals = reactive<Record<string, Size>>({})
const loadedIds = reactive(new Set<string>())

function tileFor(id: string): HTMLElement | null {
  return (
    props.originRoot?.querySelector<HTMLElement>(`[data-attachment-id="${CSS.escape(id)}"]`) ?? null
  )
}

// The tile's already-decoded image, shown under everything else so the frame
// is never empty while it grows (the URLs below may still be resolving).
const placeholder = ref<{ id: string; src: string } | null>(null)
function capturePlaceholder() {
  const id = current.value?.id
  const img = id ? tileFor(id)?.querySelector("img") : null
  if (id && img?.complete && img.naturalWidth) placeholder.value = { id, src: img.currentSrc }
}

watch(
  () => current.value?.id,
  () => {
    if (copyTimer) {
      clearTimeout(copyTimer)
      copyTimer = null
    }
    copyState.value = "idle"
    resetZoom(false)
    drag.x = 0
    drag.y = 0
  },
)

// ── Layout: each frame is its image fitted into the stage (never upscaled) ──
const stageSize = ref({ w: 0, h: 0 })
function measure() {
  const r = stage.value?.getBoundingClientRect()
  if (r) stageSize.value = { w: r.width, h: r.height }
}
function dimsOf(a: TextAttachment | undefined): Size | null {
  if (!a) return null
  return a.width && a.height ? { w: a.width, h: a.height } : (naturals[a.id] ?? null)
}
const dims = computed(() => dimsOf(current.value))
const frame = computed(() => fitFrame(stageSize.value, dims.value))

// ── Zoom: translate (px, from the stage centre) + scale around the frame centre ──
const zoom = reactive({ s: 1, x: 0, y: 0 })
const smoothZoom = ref(false)
// Swipe offset (touch, not zoomed): sideways to change image, up/down to close.
const drag = reactive({ x: 0, y: 0 })
/** 0 → 1 as a vertical drag nears the point where it would close. */
const dismissProgress = computed(() => {
  const h = stageSize.value.h
  return h ? Math.min(1, Math.abs(drag.y) / (h * 0.4)) : 0
})
const backdropOpacity = computed(() => 1 - 0.75 * dismissProgress.value)
const chromeOpacity = computed(() => Math.max(0, 1 - 2 * dismissProgress.value))
const transform = computed(
  () =>
    `translate(${zoom.x + drag.x}px, ${zoom.y + drag.y}px) scale(${zoom.s * (1 - 0.2 * dismissProgress.value)})`,
)
function boxStyle(f: Frame) {
  return { left: `${f.left}px`, top: `${f.top}px`, width: `${f.width}px`, height: `${f.height}px` }
}
const frameStyle = computed(() => {
  const f = frame.value
  return f ? { ...boxStyle(f), transform: transform.value } : {}
})

// ── Track: the current image and, beside it, its neighbours (swipes don't wrap) ──
type Slide = { att: TextAttachment; offset: number; frame: Frame }
const slides = computed<Slide[]>(() => {
  const out: Slide[] = []
  for (const offset of [-1, 0, 1]) {
    const att = props.images[index.value + offset]
    const f = att && fitFrame(stageSize.value, dimsOf(att))
    if (att && f) out.push({ att, offset, frame: f })
  }
  return out
})
/** Set while a committed swipe finishes: the track's transition length (ms). */
const slideMs = ref(0)
function slideStyle(s: Slide) {
  const style: Record<string, string> =
    s.offset === 0
      ? { ...frameStyle.value }
      : {
          ...boxStyle(s.frame),
          transform: `translate(${s.offset * slidePitch(stageSize.value.w) + drag.x}px, 0px)`,
        }
  if (slideMs.value) style.transition = `transform ${slideMs.value}ms ${EASE}`
  return style
}
// Up to 1:1 pixels for big photos, at least 4×.
const maxZoom = computed(() => {
  const d = dims.value
  const f = frame.value
  return Math.max(4, d && f ? d.w / f.width : 1)
})
const DOUBLE_TAP_ZOOM = 2.5

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}
function setZoom(s: number, x: number, y: number) {
  const f = frame.value
  if (!f) return
  s = clamp(s, 1, maxZoom.value)
  // Keep the image covering the stage once it is larger than it.
  const mx = Math.max(0, (f.width * s - stageSize.value.w) / 2)
  const my = Math.max(0, (f.height * s - stageSize.value.h) / 2)
  zoom.s = s
  zoom.x = clamp(x, -mx, mx)
  zoom.y = clamp(y, -my, my)
}
/** Zooms to `s`, keeping the stage point (px, py) (from its centre) in place. */
function zoomAt(s: number, px: number, py: number) {
  const k = clamp(s, 1, maxZoom.value) / zoom.s
  setZoom(zoom.s * k, px - k * (px - zoom.x), py - k * (py - zoom.y))
}
function resetZoom(smooth: boolean) {
  smoothZoom.value = smooth
  zoom.s = 1
  zoom.x = 0
  zoom.y = 0
}

// ── Gestures: one pointer pans (when zoomed), two pinch, a double tap toggles ──
type Point = { x: number; y: number }
const pointers = new Map<number, Point>()
let gesture:
  | { kind: "pan"; start: Point; tx: number; ty: number }
  | { kind: "pinch"; dist: number; mid: Point; s: number; tx: number; ty: number }
  | {
      kind: "swipe"
      start: Point
      axis: SwipeAxis | null
      last: Point
      at: number
      vx: number
      vy: number
    }
  | null = null
let moved = false
let lastTap = { t: 0, x: 0, y: 0 }
const TAP_SLOP = 8

function local(e: PointerEvent | WheelEvent): Point {
  const r = stage.value!.getBoundingClientRect()
  return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }
}
function settleDrag() {
  if (!drag.x && !drag.y) return
  smoothZoom.value = true
  drag.x = 0
  drag.y = 0
}
function startGesture(swipe = false) {
  const pts = [...pointers.values()]
  smoothZoom.value = false
  if (pts.length !== 1) settleDrag() // a second finger turns a swipe into a pinch
  if (pts.length === 1 && swipe && zoom.s === 1) {
    gesture = {
      kind: "swipe",
      start: pts[0],
      axis: null,
      last: pts[0],
      at: performance.now(),
      vx: 0,
      vy: 0,
    }
  } else if (pts.length >= 2) {
    const [a, b] = pts
    gesture = {
      kind: "pinch",
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      s: zoom.s,
      tx: zoom.x,
      ty: zoom.y,
    }
  } else if (pts.length === 1) {
    gesture = { kind: "pan", start: pts[0], tx: zoom.x, ty: zoom.y }
  } else {
    gesture = null
  }
}
function onPointerDown(e: PointerEvent) {
  if (e.pointerType === "mouse" && e.button !== 0) return
  if (sliding || closing.value) return
  if (pointers.size === 0) moved = false
  else moved = true // a second finger: never a tap
  pointers.set(e.pointerId, local(e))
  startGesture(e.pointerType !== "mouse")
}
function onPointerMove(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return
  const p = local(e)
  pointers.set(e.pointerId, p)
  if (gesture?.kind === "pinch") {
    const [a, b] = [...pointers.values()]
    const dist = Math.hypot(a.x - b.x, a.y - b.y)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const s = clamp((gesture.s * dist) / gesture.dist, 1, maxZoom.value)
    const k = s / gesture.s
    // The image point under the starting midpoint follows the fingers.
    setZoom(s, mid.x - k * (gesture.mid.x - gesture.tx), mid.y - k * (gesture.mid.y - gesture.ty))
  } else if (gesture?.kind === "pan") {
    const dx = p.x - gesture.start.x
    const dy = p.y - gesture.start.y
    if (!moved && Math.hypot(dx, dy) > TAP_SLOP) moved = true
    if (moved && zoom.s > 1) setZoom(zoom.s, gesture.tx + dx, gesture.ty + dy)
  } else if (gesture?.kind === "swipe") {
    const g = gesture
    const dx = p.x - g.start.x
    const dy = p.y - g.start.y
    if (!g.axis) {
      if (Math.hypot(dx, dy) <= TAP_SLOP) return
      moved = true
      g.axis = swipeAxis(dx, dy)
    }
    // Finger speed, lightly smoothed (px/ms).
    const now = performance.now()
    const dt = Math.max(1, now - g.at)
    g.vx = 0.6 * ((p.x - g.last.x) / dt) + 0.4 * g.vx
    g.vy = 0.6 * ((p.y - g.last.y) / dt) + 0.4 * g.vy
    g.last = p
    g.at = now
    if (g.axis === "x") drag.x = swipeOffset(dx, index.value, props.images.length)
    else drag.y = dy
  }
}
function finishSwipe(g: Extract<typeof gesture, { kind: "swipe" }>, cancelled: boolean) {
  // A finger resting before lifting is no flick.
  const still = performance.now() - g.at > 100
  const outcome =
    cancelled || !g.axis
      ? { kind: "cancel" as const }
      : swipeOutcome({
          axis: g.axis,
          d: g.axis === "x" ? drag.x : drag.y,
          v: still ? 0 : g.axis === "x" ? g.vx : g.vy,
          size: g.axis === "x" ? stageSize.value.w : stageSize.value.h,
          index: index.value,
          count: props.images.length,
        })
  if (outcome.kind === "step") void slideTo(outcome.dir, still ? 0 : g.vx)
  else if (outcome.kind === "dismiss") close(outcome.dir)
  else settleDrag()
}
function onPointerUp(e: PointerEvent) {
  const p = pointers.get(e.pointerId)
  if (!p) return
  pointers.delete(e.pointerId)
  if (pointers.size > 0) {
    startGesture() // pinch → pan with the remaining finger
    return
  }
  if (gesture?.kind === "swipe" && gesture.axis) finishSwipe(gesture, e.type !== "pointerup")
  gesture = null
  if (!moved && e.type === "pointerup") onTap(p)
}
function onTap(p: Point) {
  const now = performance.now()
  if (now - lastTap.t < 300 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) {
    lastTap.t = 0
    if (zoom.s > 1) resetZoom(true)
    else {
      smoothZoom.value = true
      zoomAt(DOUBLE_TAP_ZOOM, p.x, p.y)
    }
  } else {
    lastTap = { t: now, ...p }
  }
}
function onWheel(e: WheelEvent) {
  smoothZoom.value = false
  const p = local(e)
  zoomAt(zoom.s * Math.exp(-e.deltaY * 0.0015), p.x, p.y)
}
function onBackdropClick() {
  if (!moved) close()
}

// ── Open/close: grow from the tile, shrink back into it ──
const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
const EASE = "cubic-bezier(0.2, 0, 0, 1)"
const closing = ref(false)

/** The current image's tile, if it is on screen. */
function originRect(): DOMRect | null {
  const id = current.value?.id
  const el = id ? tileFor(id) : null
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (!r.width || !r.height || r.bottom < 0 || r.top > window.innerHeight) return null
  return r
}
function tileKeyframe(r: DOMRect): Keyframe {
  const s = stage.value!.getBoundingClientRect()
  return {
    left: `${r.left - s.left}px`,
    top: `${r.top - s.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    borderRadius: "8px",
    transform: "none",
  }
}
function restKeyframe(): Keyframe {
  return { ...frameStyle.value, borderRadius: "0px" }
}
/** Fades the backdrop and the buttons to `to`, from `from` (default: where they are now). */
function fadeChrome(to: number, options: KeyframeAnimationOptions, from?: number) {
  const els = [
    backdrop.value,
    ...(stage.value?.parentElement?.querySelectorAll("[data-chrome]") ?? []),
  ]
  return els
    .filter((el) => !!el)
    .map((el) =>
      el.animate({ opacity: [from ?? Number(getComputedStyle(el).opacity), to] }, options),
    )
}

function playOpen() {
  const fade = { duration: reduceMotion ? 0 : 220, easing: "ease-out" }
  fadeChrome(1, fade, 0)
  const from = !reduceMotion && frame.value?.exact ? originRect() : null
  if (from)
    frameEl()?.animate([tileKeyframe(from), restKeyframe()], { duration: 300, easing: EASE })
  else frameEl()?.animate({ opacity: [0, 1] }, fade)
}

/** Closes, shrinking back into the tile; after a swipe (`flyDir` ±1) with no tile on
 *  screen, the image keeps going up or down instead of fading in place. */
function close(flyDir?: number) {
  if (closing.value) return
  closing.value = true
  const to = !reduceMotion && frame.value?.exact ? originRect() : null
  const options: KeyframeAnimationOptions = {
    duration: reduceMotion ? 0 : to ? 250 : 160,
    easing: EASE,
    fill: "forwards",
  }
  const anims = fadeChrome(0, options)
  const el = frameEl()
  if (el) {
    const rest = restKeyframe()
    if (to) anims.push(el.animate([rest, tileKeyframe(to)], options))
    else if (flyDir && !reduceMotion) {
      const away = `translate(${drag.x}px, ${drag.y + flyDir * stageSize.value.h}px) scale(${zoom.s})`
      anims.push(
        el.animate([rest, { ...rest, transform: away, opacity: 0 }], { ...options, duration: 200 }),
      )
    } else anims.push(el.animate({ opacity: [1, 0] }, options))
  }
  void Promise.allSettled(anims.map((a) => a.finished)).then(() => emit("close"))
}

function step(delta: number) {
  const n = props.images.length
  index.value = (index.value + delta + n) % n
}

/** Previous/next from the buttons and arrow keys: slides to a neighbour, wraps
 *  around (instantly) from the last image to the first and back. */
function go(delta: 1 | -1) {
  if (sliding) return
  if (canStep(index.value, props.images.length, delta)) void slideTo(delta, 0)
  else step(delta)
}

/**
 * Moves the track by one image: the neighbour already beside the current one slides
 * into place (continuing a swipe at the finger's speed `speed`, px/ms). Then the
 * index changes with the offsets reset in the same render, so the slide that came
 * in becomes the current one without moving or reloading.
 */
let sliding = false
async function slideTo(dir: 1 | -1, speed: number) {
  if (sliding) return
  sliding = true
  try {
    if (!reduceMotion) {
      const target = -dir * slidePitch(stageSize.value.w)
      const ms = slideDuration(target - drag.x, speed)
      smoothZoom.value = false
      slideMs.value = ms
      resetZoom(false)
      drag.x = target
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
    slideMs.value = 0
    step(dir)
    drag.x = 0
  } finally {
    sliding = false
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault()
    e.stopPropagation()
    close()
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
    if (!canCopy) return
    e.preventDefault()
    void copyCurrent()
  } else if (e.key === "ArrowLeft") go(-1)
  else if (e.key === "ArrowRight") go(1)
}

let removeBack: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
onMounted(async () => {
  window.addEventListener("keydown", onKey, true)
  removeBack = pushBackHandler(() => close())
  closeBtn.value?.focus()
  capturePlaceholder()
  measure()
  resizeObserver = new ResizeObserver(() => {
    measure()
    resetZoom(false)
  })
  if (stage.value) resizeObserver.observe(stage.value)
  await nextTick() // the frame renders once the stage is measured
  playOpen()
})
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey, true)
  if (copyTimer) clearTimeout(copyTimer)
  removeBack?.()
  resizeObserver?.disconnect()
})
</script>
