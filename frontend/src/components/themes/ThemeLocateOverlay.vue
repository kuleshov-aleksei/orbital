<template>
  <!-- Outlines the elements with the hovered hooks on the real app (floating
       editor only). Above the app, whose panes go up to z-40 like the editor
       panel; the panel is cut out (clip-path) so outlines never cover it.
       Below settings and dialogs (z-50). -->
  <Teleport to="body">
    <div
      v-if="boxes.length"
      class="pointer-events-none fixed inset-0 z-[45]"
      :style="{ clipPath }"
      aria-hidden="true"
      data-testid="theme-locate-overlay">
      <div
        v-for="(b, i) in boxes"
        :key="i"
        class="absolute rounded-sm"
        :style="{
          left: `${b.left}px`,
          top: `${b.top}px`,
          width: `${b.width}px`,
          height: `${b.height}px`,
          outline: `2px dashed ${HIGHLIGHT}`,
          outlineOffset: '-2px',
          background: TINT,
        }" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onBeforeUnmount, shallowRef, watch } from "vue"
import { HIGHLIGHT } from "@/services/theme/specimens"

const props = defineProps<{ hooks: string[] }>()
const emit = defineEmits<{ count: [n: number | null] }>()

/** The highlight at low alpha, so the outlined element stays readable. */
const TINT = `${HIGHLIGHT}14`
/** Enough to show where things are; a long member list needn't draw them all. */
const MAX_BOXES = 150
/** Layout changes (scrolling, a message arriving) are followed at this pace. */
const REFRESH_MS = 120

interface Box {
  left: number
  top: number
  width: number
  height: number
}
const boxes = shallowRef<Box[]>([])
/** The window minus the editor panel (even-odd: the panel is a hole). */
const clipPath = shallowRef<string | undefined>(undefined)
let timer: ReturnType<typeof setInterval> | undefined

function measure() {
  if (!props.hooks.length) return
  const selector = props.hooks.map((h) => `.${h}`).join(",")
  const vw = window.innerWidth
  const vh = window.innerHeight
  const out: Box[] = []
  for (const el of document.querySelectorAll(selector)) {
    // The editor panel and the specimen card are not part of the app.
    if (el.closest("[data-theme-locate-bounds]")) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue
    out.push({ left: r.left, top: r.top, width: r.width, height: r.height })
    if (out.length >= MAX_BOXES) break
  }
  boxes.value = out
  const holes = [...document.querySelectorAll("[data-theme-locate-bounds]")]
    .map((el) => el.getBoundingClientRect())
    .map((r) => `M${r.left} ${r.top}H${r.right}V${r.bottom}H${r.left}Z`)
  clipPath.value = holes.length
    ? `path(evenodd, "M0 0H${vw}V${vh}H0Z${holes.join("")}")`
    : undefined
  emit("count", out.length)
}

function stop() {
  clearInterval(timer)
  timer = undefined
  boxes.value = []
}

watch(
  () => props.hooks.join(","),
  () => {
    stop()
    emit("count", null)
    if (!props.hooks.length) return
    measure()
    timer = setInterval(measure, REFRESH_MS)
  },
  { immediate: true },
)

onBeforeUnmount(stop)
</script>
