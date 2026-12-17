<template>
  <!-- "Where is this used?": a mock of the part of the app that uses the
       hovered setting, in the draft's colors, with the token highlighted or
       the hooks outlined. Teleported so the editor's scroll can't clip it. -->
  <Teleport to="body">
    <div
      v-if="anchor"
      :id="id"
      ref="cardEl"
      role="tooltip"
      class="orb-tooltip pointer-events-none fixed z-[60] w-[360px] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-theme-border bg-theme-bg-secondary shadow-2xl"
      :style="{
        ...frameVars,
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: pos.ready ? 'visible' : 'hidden',
      }"
      data-theme-locate-bounds
      data-testid="theme-specimen-card">
      <div class="flex items-baseline gap-2 px-3 py-2">
        <span class="min-w-0 flex-1 truncate text-sm font-medium text-theme-text-primary">
          {{ title }}
        </span>
        <span
          v-if="note"
          class="shrink-0 text-xs text-theme-text-muted"
          data-testid="theme-specimen-note">
          {{ note }}
        </span>
      </div>
      <!-- inert: a picture, not controls. The outline rule is scoped to this card. -->
      <div
        class="specimen-scene border-t border-theme-border-subtle text-left"
        :style="sceneVars"
        :data-specimen-card="id"
        inert
        aria-hidden="true">
        <component :is="'style'" v-if="outlineCss">{{ outlineCss }}</component>
        <ThemeSpecimen :id="specimen" />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, useTemplateRef, watch } from "vue"
import ThemeSpecimen from "./specimens/ThemeSpecimen.vue"
import { HIGHLIGHT, SPECIMEN_STAND_INS, type SpecimenId } from "@/services/theme/specimens"

const props = defineProps<{
  /** The hovered locate button; null hides the card. */
  anchor: HTMLElement | null
  specimen: SpecimenId
  title: string
  /** Short line next to the title (e.g. how many are on screen). */
  note?: string
  /** The draft's variables, so the frame doesn't flash with the live highlight. */
  frameVars: Record<string, string>
  /** Variables for the scene: the draft, with the hovered token highlighted. */
  sceneVars: Record<string, string>
  /** Hooks to outline in the scene. */
  outline: string[]
  /** Element id, for the button's aria-describedby. */
  id: string
}>()

const outlineCss = computed(() => {
  if (!props.outline.length) return ""
  const scope = `[data-specimen-card="${props.id}"]`
  const selectors = props.outline
    .map((hook) => `${scope} .${SPECIMEN_STAND_INS[hook] ?? hook}`)
    .join(",")
  return `${selectors}{outline:2px dashed ${HIGHLIGHT}!important;outline-offset:1px!important;}`
})

const MARGIN = 8
const cardEl = useTemplateRef<HTMLElement>("cardEl")
const pos = reactive({ left: 0, top: 0, ready: false })

const clamp = (v: number, min: number, max: number) =>
  Math.min(Math.max(v, min), Math.max(min, max))

/**
 * Beside the editor panel when there is room (so the panel stays readable),
 * otherwise below or above the button (phones).
 */
function place() {
  const anchor = props.anchor
  const card = cardEl.value
  if (!anchor || !card) return
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = card.offsetWidth
  const h = card.offsetHeight
  const a = anchor.getBoundingClientRect()
  const bounds = (anchor.closest("[data-theme-locate-bounds]") ?? anchor).getBoundingClientRect()
  const sideTop = clamp(a.top + a.height / 2 - h / 2, MARGIN, vh - h - MARGIN)
  if (bounds.left - w - MARGIN >= MARGIN) {
    pos.left = bounds.left - w - MARGIN
    pos.top = sideTop
  } else if (bounds.right + w + MARGIN <= vw - MARGIN) {
    pos.left = bounds.right + MARGIN
    pos.top = sideTop
  } else {
    pos.left = clamp(a.left + a.width / 2 - w / 2, MARGIN, vw - w - MARGIN)
    const below = a.bottom + MARGIN
    pos.top = below + h <= vh - MARGIN ? below : clamp(a.top - h - MARGIN, MARGIN, vh - h - MARGIN)
  }
  pos.ready = true
}

function listen(on: boolean) {
  if (on) {
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)
  } else {
    window.removeEventListener("resize", place)
    window.removeEventListener("scroll", place, true)
  }
}

watch(
  () => [props.anchor, props.specimen] as const,
  async ([anchor]) => {
    pos.ready = false
    listen(false)
    if (!anchor) return
    await nextTick()
    place()
    listen(true)
  },
  { immediate: true },
)

onBeforeUnmount(() => listen(false))
</script>
