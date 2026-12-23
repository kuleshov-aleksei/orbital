<template>
  <Teleport to="body">
    <div
      ref="root"
      class="wr-deck fixed inset-0 z-[110] overflow-hidden bg-theme-bg-primary text-theme-text-primary font-sans select-none"
      :style="PINNED_THEME_STYLE"
      role="dialog"
      aria-modal="true"
      :aria-label="`Orbital Wrapped ${view.year}`"
      tabindex="-1"
      data-testid="wrapped-deck"
      @wheel.passive="onWheel">
      <p class="sr-only" aria-live="polite">
        {{ SLIDE_TITLES[current] }}, slide {{ index + 1 }} of {{ slides.length }}
      </p>

      <div class="wr-track" :style="{ transform: `translateX(${-100 * index}%)` }">
        <section
          v-for="(id, i) in slides"
          :key="id"
          class="wr-slide"
          :inert="i !== index"
          :aria-label="SLIDE_TITLES[id]"
          :data-testid="`wrapped-slide-${id}`">
          <component
            :is="COMPONENTS[id]"
            v-if="Math.abs(i - index) <= 1 || visited.has(id)"
            :view="view"
            :active="i === index" />
        </section>
      </div>

      <button
        type="button"
        class="wr-button absolute top-5 right-5"
        aria-label="Close"
        data-testid="wrapped-close"
        @click="emit('close')">
        <PhX class="w-6 h-6" />
      </button>
      <button
        v-show="index > 0"
        type="button"
        class="wr-button absolute left-5 top-1/2 -translate-y-1/2"
        aria-label="Previous slide"
        data-testid="wrapped-prev"
        @click="go(index - 1)">
        <PhCaretLeft class="w-7 h-7" />
      </button>
      <button
        v-show="index < slides.length - 1"
        type="button"
        class="wr-button absolute right-5 top-1/2 -translate-y-1/2"
        aria-label="Next slide"
        data-testid="wrapped-next"
        @click="go(index + 1)">
        <PhCaretRight class="w-7 h-7" />
      </button>

      <OrbitNav
        class="absolute bottom-6 left-1/2 -translate-x-1/2"
        :titles="slides.map((id) => SLIDE_TITLES[id])"
        :index="index"
        @go="go" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// The slide deck: one row of full-window slides that moves left and right. It
// covers the app (the call view stays mounted underneath), and the seasonal snow
// (z-100), which would fall over the text.
import {
  computed,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  useTemplateRef,
  watch,
  type Component,
} from "vue"
import { PhCaretLeft, PhCaretRight, PhX } from "@phosphor-icons/vue"
import { useWrappedStore } from "@/stores"
import { suspendThemeCss } from "@/services/theme/apply"
import { PINNED_THEME_STYLE } from "./pinnedTheme"
import { SLIDE_TITLES, slidesFor, type SlideId } from "./slides"
import OrbitNav from "./OrbitNav.vue"
import SlideIntro from "./SlideIntro.vue"
import SlideVoice from "./SlideVoice.vue"
import SlideDays from "./SlideDays.vue"
import SlideRhythm from "./SlideRhythm.vue"
import SlideLongest from "./SlideLongest.vue"
import SlideChat from "./SlideChat.vue"
import SlideReactions from "./SlideReactions.vue"
import SlideBuilt from "./SlideBuilt.vue"
import SlideOutro from "./SlideOutro.vue"

const emit = defineEmits<{ close: [] }>()

const COMPONENTS: Record<SlideId, Component> = {
  intro: SlideIntro,
  voice: SlideVoice,
  days: SlideDays,
  rhythm: SlideRhythm,
  longest: SlideLongest,
  chat: SlideChat,
  reactions: SlideReactions,
  built: SlideBuilt,
  outro: SlideOutro,
}

const wrapped = useWrappedStore()
// WrappedRoot only mounts the deck with a view.
const view = computed(() => wrapped.view!)
const slides = computed(() => slidesFor(view.value))
const current = ref<SlideId>("intro")
// By id, so a refresh that adds a slide doesn't move the viewer.
const index = computed(() => Math.max(slides.value.indexOf(current.value), 0))
const visited = reactive(new Set<SlideId>())
watch(current, (id) => visited.add(id), { immediate: true })

function go(to: number) {
  current.value = slides.value[Math.min(Math.max(to, 0), slides.value.length - 1)]
}

const WHEEL_STEP = 60
const WHEEL_PAUSE_MS = 650
let wheelSum = 0
let wheelAt = 0
function onWheel(e: WheelEvent) {
  // A long outro message scrolls by itself.
  if (e.target instanceof Element && e.target.closest("[data-wrapped-scroll]")) return
  const now = performance.now()
  if (now - wheelAt < WHEEL_PAUSE_MS) return
  wheelSum += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
  if (Math.abs(wheelSum) < WHEEL_STEP) return
  go(index.value + Math.sign(wheelSum))
  wheelSum = 0
  wheelAt = now
}

const root = useTemplateRef<HTMLElement>("root")

/** Keeps Tab inside the deck. */
function trapTab(e: KeyboardEvent) {
  const items = [...(root.value?.querySelectorAll<HTMLElement>("button, [tabindex='0']") ?? [])]
    // Slides out of view are inert; hidden arrows have no box.
    .filter((el) => !el.closest("[inert]") && el.offsetParent !== null)
  if (items.length === 0) return
  const at = items.indexOf(document.activeElement as HTMLElement)
  if (e.shiftKey ? at <= 0 : at === -1 || at === items.length - 1) {
    e.preventDefault()
    items[e.shiftKey ? items.length - 1 : 0].focus()
  }
}

// Captured before the app's own shortcuts; keys the deck doesn't use (push to
// talk, mute) still reach them.
function onKeydown(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === "Tab") {
    trapTab(e)
    return
  }
  const actions: Record<string, () => void> = {
    Escape: () => emit("close"),
    ArrowRight: () => go(index.value + 1),
    ArrowLeft: () => go(index.value - 1),
    PageDown: () => go(index.value + 1),
    PageUp: () => go(index.value - 1),
    Home: () => go(0),
    End: () => go(slides.value.length - 1),
  }
  if (!actions[e.key]) return
  e.preventDefault()
  e.stopPropagation()
  actions[e.key]()
}

let focusBefore: Element | null = null
onMounted(() => {
  suspendThemeCss(true)
  focusBefore = document.activeElement
  root.value?.focus()
  window.addEventListener("keydown", onKeydown, true)
})
onUnmounted(() => {
  suspendThemeCss(false)
  window.removeEventListener("keydown", onKeydown, true)
  if (focusBefore instanceof HTMLElement) focusBefore.focus()
})
</script>

<style scoped>
.wr-deck {
  outline: none;
}
.wr-track {
  display: flex;
  height: 100%;
  transition: transform 700ms cubic-bezier(0.22, 0.8, 0.2, 1);
}
.wr-slide {
  container-type: size;
  flex: 0 0 100%;
  height: 100%;
}
.wr-button {
  display: grid;
  place-items: center;
  width: 3rem;
  height: 3rem;
  border-radius: 9999px;
  color: var(--orb-text-secondary);
  background-color: var(--orb-bg-secondary);
  transition: background-color 150ms;
}
.wr-button:hover {
  color: var(--orb-text-primary);
  background-color: var(--orb-bg-tertiary);
}
@media (prefers-reduced-motion: reduce) {
  .wr-track {
    transition: none;
  }
}
</style>
