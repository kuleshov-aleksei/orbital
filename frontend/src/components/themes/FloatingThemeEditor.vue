<template>
  <!-- The theme editor over the app (desktop), so the live preview shows on
       the real app instead of under settings. Not modal: the app stays usable
       next to it. Below settings and dialogs (z-50), which cover it.
       Height leaves room for the default spot: 72px from the top + 16px. -->
  <section
    ref="panelEl"
    class="orb-popover fixed z-40 flex w-[440px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-theme-border bg-theme-bg-secondary text-theme-text-primary shadow-2xl"
    :class="[
      store.collapsed ? '' : 'h-[min(720px,calc(100vh-88px))]',
      store.position ? '' : 'right-4 top-[72px]',
    ]"
    :style="[
      store.pinnedVars ?? {},
      store.position ? { left: `${store.position.x}px`, top: `${store.position.y}px` } : {},
    ]"
    role="dialog"
    aria-modal="false"
    :aria-labelledby="titleId"
    data-testid="theme-editor-panel"
    data-theme-locate-bounds
    @keydown.esc="onEscape">
    <header
      class="flex h-11 flex-shrink-0 cursor-grab touch-none select-none items-center gap-2 border-b border-theme-border pl-4 pr-2 active:cursor-grabbing"
      data-testid="theme-editor-panel-handle"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp">
      <PhPaintBrush class="h-4 w-4 flex-shrink-0 text-theme-text-muted" />
      <h2 :id="titleId" class="min-w-0 flex-1 truncate text-sm font-semibold">
        Theme editor<span v-if="name" class="font-normal text-theme-text-muted"> · {{ name }}</span>
      </h2>
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-lg text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
        :title="store.collapsed ? 'Expand' : 'Collapse'"
        :aria-label="store.collapsed ? 'Expand theme editor' : 'Collapse theme editor'"
        :aria-expanded="!store.collapsed"
        data-testid="theme-editor-panel-collapse"
        @click="toggleCollapsed">
        <PhCaretDown v-if="store.collapsed" class="h-4 w-4" />
        <PhCaretUp v-else class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-lg text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
        title="Close"
        aria-label="Close theme editor"
        data-testid="theme-editor-panel-close"
        @click="requestClose">
        <PhX class="h-4 w-4" />
      </button>
    </header>
    <!-- v-show: collapsing must keep the editor and its unsaved changes. -->
    <div v-show="!store.collapsed" class="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
      <ThemeEditor
        v-if="store.draftId"
        :key="store.draftId"
        :draft-id="store.draftId"
        floating
        @close="store.close()" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, useId, useTemplateRef } from "vue"
import { PhCaretDown, PhCaretUp, PhPaintBrush, PhX } from "@phosphor-icons/vue"
import ThemeEditor from "./ThemeEditor.vue"
import { useThemeEditorStore, useThemeStore } from "@/stores"

const store = useThemeEditorStore()
const themeStore = useThemeStore()
const titleId = useId()
const panelEl = useTemplateRef<HTMLElement>("panelEl")

const name = computed(() =>
  store.draftId ? (themeStore.draftById(store.draftId)?.theme.name ?? "") : "",
)

async function requestClose() {
  if (await store.mayLeave()) store.close()
}

function onEscape(e: KeyboardEvent) {
  // The editor handles Escape inside itself; this covers the title bar.
  if (e.defaultPrevented) return
  e.preventDefault()
  e.stopPropagation()
  requestClose()
}

async function toggleCollapsed() {
  store.collapsed = !store.collapsed
  // Expanding near the bottom edge would push the panel off screen.
  await nextTick()
  clampIntoView()
}

// Dragging by the title bar (pointer capture, as in FloatingSelfView.vue).
interface DragState {
  pointerId: number
  pointerX: number
  pointerY: number
  left: number
  top: number
}
let drag: DragState | null = null

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

function place(x: number, y: number) {
  const el = panelEl.value
  if (!el) return
  store.position = {
    x: clamp(x, 0, Math.max(0, window.innerWidth - el.offsetWidth)),
    y: clamp(y, 0, Math.max(0, window.innerHeight - el.offsetHeight)),
  }
}

function clampIntoView() {
  if (store.position) place(store.position.x, store.position.y)
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return
  const el = panelEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  drag = {
    pointerId: event.pointerId,
    pointerX: event.clientX,
    pointerY: event.clientY,
    left: rect.left,
    top: rect.top,
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  place(drag.left + event.clientX - drag.pointerX, drag.top + event.clientY - drag.pointerY)
}

function onPointerUp(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  drag = null
  const handle = event.currentTarget as HTMLElement
  if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
}

onMounted(() => {
  clampIntoView()
  window.addEventListener("resize", clampIntoView)
})
onUnmounted(() => window.removeEventListener("resize", clampIntoView))
</script>
