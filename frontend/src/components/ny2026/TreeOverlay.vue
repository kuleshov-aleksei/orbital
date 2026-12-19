<template>
  <!-- Desktop: the tree stands at the bottom of the call area, on the right
       by default; dragging the tree moves it sideways (saved per device). Only its
       controls and toys take clicks, so it never blocks the call below. -->
  <div
    v-if="ny.active && !isMobile"
    ref="rootEl"
    class="ny-overlay absolute bottom-24 z-20 flex flex-col gap-2 pointer-events-none"
    :class="[ny.treeX < 0.5 ? 'items-start' : 'items-end', { 'select-none': dragging }]"
    :style="positionStyle"
    data-testid="ny2026-overlay">
    <div
      class="pointer-events-auto flex items-center gap-1 rounded-full bg-theme-bg-secondary/85 backdrop-blur-sm border border-theme-border shadow-lg px-1.5 py-1">
      <template v-if="!ny.collapsed">
        <button
          v-for="u in owners"
          :key="u.id"
          type="button"
          class="rounded-full p-0.5 transition-shadow"
          :class="u.id === viewedId ? 'ring-2 ring-theme-accent' : 'opacity-70 hover:opacity-100'"
          :title="u.id === myId ? 'Your tree' : `${usersStore.nameOf(u.id, u.nickname)}'s tree`"
          :aria-label="
            u.id === myId ? 'Your tree' : `${usersStore.nameOf(u.id, u.nickname)}'s tree`
          "
          :aria-pressed="u.id === viewedId"
          @click="viewedId = u.id">
          <UserAvatar :user-id="u.id" :size="22" :show-status="false" />
        </button>
        <span class="w-px h-5 bg-theme-border mx-0.5" />
        <button
          v-if="viewedId !== myId"
          type="button"
          class="orb-button orb-button-primary px-2 py-1 rounded-full text-xs font-medium bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent"
          data-testid="ny2026-overlay-decorate"
          @click="ny.openDecorate(viewedId)">
          Decorate
        </button>
        <button
          v-if="ny.state?.calendar_active"
          type="button"
          class="relative p-1.5 rounded-full text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover"
          title="Advent calendar"
          aria-label="Advent calendar"
          @click="ny.openCalendar()">
          <PhCalendarStar class="w-4 h-4" />
          <span
            v-if="ny.hasOpenableCell"
            class="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-theme-warning" />
        </button>
      </template>
      <button
        type="button"
        class="p-1.5 rounded-full text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover"
        :title="ny.collapsed ? 'Show the Christmas tree' : 'Hide the Christmas tree'"
        :aria-label="ny.collapsed ? 'Show the Christmas tree' : 'Hide the Christmas tree'"
        data-testid="ny2026-overlay-toggle"
        @click="ny.setCollapsed(!ny.collapsed)">
        <PhTreeEvergreen v-if="ny.collapsed" class="w-4 h-4" />
        <PhCaretDown v-else class="w-4 h-4" />
      </button>
    </div>

    <!-- Drag the tree (or a toy on it) to move it sideways. The grab area is
         tree-shaped and sits under the toys, so their tooltips still work and
         the empty corners of the box let clicks through to the call. -->
    <div
      v-if="!ny.collapsed"
      class="ny-overlay-tree relative touch-none"
      :class="dragging ? 'cursor-grabbing' : 'cursor-grab'"
      data-testid="ny2026-overlay-tree"
      @pointerdown="onDragStart">
      <div class="ny-tree-grab absolute inset-0 pointer-events-auto" />
      <TreeCanvas class="w-full" :ornaments="ny.trees[viewedId] ?? []" :toy-tooltips="true" />
    </div>
  </div>

  <!-- Mobile: a small button opens the tree in a modal. -->
  <button
    v-else-if="ny.active"
    type="button"
    class="orb-button orb-button-secondary absolute top-3 right-3 z-20 pointer-events-auto w-10 h-10 rounded-full bg-theme-bg-secondary/85 backdrop-blur-sm border border-theme-border shadow-lg flex items-center justify-center text-theme-success"
    aria-label="Your Christmas tree"
    data-testid="ny2026-mobile-button"
    @click="ny.openDecorate(myId)">
    <PhTreeEvergreen class="w-5 h-5" weight="fill" />
  </button>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue"
import { PhCalendarStar, PhCaretDown, PhTreeEvergreen } from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import TreeCanvas from "./TreeCanvas.vue"
import { useNY2026Store, useUserStore, useUsersStore } from "@/stores"
import type { User } from "@/types"

const props = defineProps<{
  /** Everyone in the call (me included). */
  users: User[]
  isMobile?: boolean
  /** Space taken at the bottom of the call area (the call strip), to stand above it */
  bottomOffset?: number
}>()

const ny = useNY2026Store()
const userStore = useUserStore()
const usersStore = useUsersStore()
const myId = computed(() => userStore.userId)
const viewedId = ref(myId.value)

/** Me first, then the others in the call. */
const owners = computed(() => {
  const me = props.users.find((u) => u.id === myId.value)
  const others = props.users.filter((u) => u.id !== myId.value)
  return [
    me ?? ({ id: myId.value, nickname: userStore.currentUser?.nickname ?? "" } as User),
    ...others,
  ]
})

// Back to my tree when the person I was looking at leaves the call.
watch(owners, (list) => {
  if (!list.some((u) => u.id === viewedId.value)) viewedId.value = myId.value
})
watch(myId, (id) => {
  viewedId.value = id
})

// Sideways position: `treeX` 0..1 spans from 1rem off the left edge to 1rem
// off the right one. The translate (a share of the overlay's own width) keeps
// it inside the call area at any window size without measuring.
const rootEl = useTemplateRef<HTMLDivElement>("rootEl")
const positionStyle = computed(() => ({
  // Stand clear of the call strip (with a gap), so its buttons stay easy to reach
  ...(props.bottomOffset ? { bottom: `calc(6rem + 0.75rem + ${props.bottomOffset}px)` } : {}),
  left: `calc(1rem + (100% - 2rem) * ${ny.treeX})`,
  transform: `translateX(calc(-100% * ${ny.treeX}))`,
}))

interface DragState {
  pointerId: number
  startX: number
  startTreeX: number
  /** Pixels the overlay can travel between both edges. */
  span: number
}
let drag: DragState | null = null
const dragging = ref(false)

function onDragStart(event: PointerEvent) {
  if (event.button !== 0) return
  const el = rootEl.value
  // offsetParent, not parentElement: VoiceCallView wraps the overlay in a
  // `display: contents` div that has no box of its own.
  const container = el?.offsetParent
  if (!el || !(container instanceof HTMLElement)) return
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  drag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startTreeX: ny.treeX,
    span: container.clientWidth - 2 * rem - el.offsetWidth,
  }
  dragging.value = true
  event.preventDefault()
  // Window listeners rather than pointer capture: the press lands on the grab
  // area or a toy, and either may re-render while the tree moves.
  window.addEventListener("pointermove", onDragMove)
  window.addEventListener("pointerup", onDragEnd)
  window.addEventListener("pointercancel", onDragEnd)
}

function onDragMove(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId || drag.span <= 0) return
  ny.setTreeX(drag.startTreeX + (event.clientX - drag.startX) / drag.span, false)
}

function stopListening() {
  window.removeEventListener("pointermove", onDragMove)
  window.removeEventListener("pointerup", onDragEnd)
  window.removeEventListener("pointercancel", onDragEnd)
}

function onDragEnd(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  const moved = ny.treeX !== drag.startTreeX
  drag = null
  dragging.value = false
  stopListening()
  if (moved) ny.setTreeX(ny.treeX)
}

onBeforeUnmount(stopListening)

// No requests before the season starts (the overlay is hidden then).
watch(
  [viewedId, () => ny.active],
  ([id, active]) => {
    if (id && active) void ny.loadTree(id)
  },
  { immediate: true },
)
</script>

<style scoped>
.ny-overlay-tree {
  /* Sized by width so the aspect ratio (and toy positions) hold: at most
     ~18rem tall, a sixth of the screen wide, and no taller than 70% of the
     call area. */
  width: min(14.7rem, 16.8vw, calc((100vh - 16rem) * 0.574));
  filter: drop-shadow(0 8px 24px rgb(0 0 0 / 0.35));
}

/* Roughly the tree's outline: clip-path also limits hit testing, so presses
   beside the tree still reach the call underneath. It stops above the bottom
   tiers, so the tree never steals clicks from what sits just below it (the
   call strip's buttons, a stream's controls). */
.ny-tree-grab {
  clip-path: polygon(50% 0%, 90% 75%, 50% 80%, 10% 75%);
}
</style>
