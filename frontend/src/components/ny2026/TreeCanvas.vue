<template>
  <div
    ref="boxRef"
    class="ny-tree relative select-none"
    :style="{ aspectRatio: `${TREE_WIDTH} / ${TREE_HEIGHT}` }"
    data-testid="ny2026-tree">
    <img
      :src="treeSrc"
      alt=""
      draggable="false"
      class="absolute inset-0 w-full h-full object-contain pointer-events-none" />

    <!-- Toys placed by others (and mine, when not editing) -->
    <div
      v-for="o in fixedOrnaments"
      :key="o.id"
      class="absolute"
      :class="toyTooltips ? 'pointer-events-auto' : 'pointer-events-none'"
      :style="toyStyle(o.x, o.y, o.rotation, o.scale)"
      :title="toyTooltips ? `From ${usersStore.displayName(o.placed_by)}` : undefined">
      <img
        :src="toyImage(o.toy_id)"
        alt=""
        draggable="false"
        class="w-full h-auto drop-shadow-md" />
    </div>

    <!-- My toys while editing: drag to move, handle (or wheel) to rotate,
         Shift+wheel to resize -->
    <div
      v-for="d in drafts"
      :key="d.key"
      class="absolute pointer-events-auto touch-none cursor-grab active:cursor-grabbing"
      :class="{ 'z-10': d.key === selected }"
      :style="toyStyle(d.x, d.y, d.rotation, d.scale)"
      data-testid="ny2026-draft-toy"
      @pointerdown="startMove($event, d)"
      @wheel.prevent="onWheel(d, $event)">
      <img
        :src="toyImage(d.toyId)"
        alt=""
        draggable="false"
        class="w-full h-auto drop-shadow-md"
        :class="{ 'ny-selected': d.key === selected }" />
      <button
        v-if="d.key === selected"
        type="button"
        class="orb-button orb-button-primary absolute left-1/2 -top-5 -translate-x-1/2 w-5 h-5 rounded-full bg-theme-accent text-theme-text-on-accent border-2 border-white shadow cursor-alias touch-none flex items-center justify-center"
        title="Drag to rotate"
        aria-label="Rotate toy"
        @pointerdown.stop="startRotate($event, d)">
        <PhArrowClockwise class="w-3 h-3" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from "vue"
import { PhArrowClockwise } from "@phosphor-icons/vue"
import { useUsersStore } from "@/stores"
import {
  MAX_SCALE,
  MIN_SCALE,
  TOY_SIZE,
  TREE_HEIGHT,
  TREE_WIDTH,
  toyImage,
  treeImage,
} from "@/stores/ny2026"
import type { NY2026Ornament, NY2026OrnamentDraft } from "@/types/ny2026"

const props = withDefaults(
  defineProps<{
    ornaments: NY2026Ornament[]
    /** Editable toys (mine). Their saved copies are hidden from `ornaments`. */
    drafts?: NY2026OrnamentDraft[]
    /** Decorator whose saved toys the drafts replace. */
    editorId?: string
    selected?: string | null
    /** Hovering a toy shows who placed it. */
    toyTooltips?: boolean
  }>(),
  { drafts: () => [], editorId: undefined, selected: null, toyTooltips: true },
)
const emit = defineEmits<{
  "update:drafts": [drafts: NY2026OrnamentDraft[]]
  "update:selected": [key: string | null]
}>()

const usersStore = useUsersStore()
const boxRef = useTemplateRef<HTMLDivElement>("boxRef")
const treeSrc = treeImage()

const fixedOrnaments = computed(() =>
  props.editorId ? props.ornaments.filter((o) => o.placed_by !== props.editorId) : props.ornaments,
)

function toyStyle(x: number, y: number, rotation: number, scale = 1) {
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${TOY_SIZE * (scale || 1) * 100}%`,
    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function normalizeAngle(deg: number): number {
  let a = ((deg + 180) % 360) - 180
  if (a < -180) a += 360
  return Math.round(a)
}

function update(key: string, patch: Partial<NY2026OrnamentDraft>) {
  emit(
    "update:drafts",
    props.drafts.map((d) => (d.key === key ? { ...d, ...patch } : d)),
  )
}

function onWheel(d: NY2026OrnamentDraft, e: WheelEvent) {
  emit("update:selected", d.key)
  // Shift+wheel scrolls sideways in some browsers, so read both axes.
  const delta = e.deltaY || e.deltaX
  if (e.shiftKey) {
    const scale =
      Math.round(clamp(d.scale + (delta > 0 ? -0.1 : 0.1), MIN_SCALE, MAX_SCALE) * 10) / 10
    update(d.key, { scale })
  } else {
    update(d.key, { rotation: normalizeAngle(d.rotation + (delta > 0 ? 10 : -10)) })
  }
}

/** Follows the pointer until it is released, with pointer capture. */
function track(event: PointerEvent, onMove: (e: PointerEvent, rect: DOMRect) => void) {
  const box = boxRef.value
  const target = event.currentTarget as HTMLElement | null
  if (!box || !target) return
  event.preventDefault()
  target.setPointerCapture(event.pointerId)
  const move = (e: PointerEvent) => onMove(e, box.getBoundingClientRect())
  const end = () => {
    target.removeEventListener("pointermove", move)
    target.removeEventListener("pointerup", end)
    target.removeEventListener("pointercancel", end)
  }
  target.addEventListener("pointermove", move)
  target.addEventListener("pointerup", end)
  target.addEventListener("pointercancel", end)
}

function startMove(event: PointerEvent, d: NY2026OrnamentDraft) {
  emit("update:selected", d.key)
  const rect = boxRef.value?.getBoundingClientRect()
  if (!rect) return
  // Keep the grab point under the pointer instead of snapping the centre to it.
  const dx = (event.clientX - rect.left) / rect.width - d.x
  const dy = (event.clientY - rect.top) / rect.height - d.y
  track(event, (e, r) => {
    update(d.key, {
      x: clamp((e.clientX - r.left) / r.width - dx, 0, 1),
      y: clamp((e.clientY - r.top) / r.height - dy, 0, 1),
    })
  })
}

function startRotate(event: PointerEvent, d: NY2026OrnamentDraft) {
  track(event, (e, r) => {
    const cx = r.left + d.x * r.width
    const cy = r.top + d.y * r.height
    // The handle sits above the toy, so "up" is 0°.
    const deg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90
    update(d.key, { rotation: normalizeAngle(deg) })
  })
}
</script>

<style scoped>
.ny-selected {
  filter: drop-shadow(0 0 4px rgb(255 255 255 / 0.9)) drop-shadow(0 0 10px rgb(250 204 21 / 0.8));
}
</style>
