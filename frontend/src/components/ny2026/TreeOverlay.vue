<template>
  <!-- Desktop: the tree stands on the right of the call area. Only its
       controls and toys take clicks, so it never blocks the call below. -->
  <div
    v-if="ny.active && !isMobile"
    class="ny-overlay absolute right-4 bottom-24 z-20 flex flex-col items-end gap-2 pointer-events-none"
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

    <TreeCanvas
      v-if="!ny.collapsed"
      class="ny-overlay-tree"
      :ornaments="ny.trees[viewedId] ?? []"
      :toy-tooltips="true" />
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
import { computed, ref, watch } from "vue"
import { PhCalendarStar, PhCaretDown, PhTreeEvergreen } from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import TreeCanvas from "./TreeCanvas.vue"
import { useNY2026Store, useUserStore, useUsersStore } from "@/stores"
import type { User } from "@/types"

const props = defineProps<{
  /** Everyone in the call (me included). */
  users: User[]
  isMobile?: boolean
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
</style>
