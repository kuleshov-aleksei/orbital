<template>
  <div class="admin-panel h-full min-h-0 flex flex-col md:flex-row">
    <!-- Section navigation: a sidebar on wide screens, a scrollable strip on narrow ones -->
    <aside
      class="flex-shrink-0 md:w-60 flex flex-col bg-theme-bg-secondary border-b md:border-b-0 md:border-r border-theme-border">
      <div class="flex items-center gap-3 px-4 py-3 md:py-4 md:border-b border-theme-border">
        <slot name="action" />

        <div class="min-w-0 flex-1">
          <h1 class="text-base font-semibold text-theme-text-primary leading-tight">{{ title }}</h1>
          <p v-if="subtitle" class="text-xs text-theme-text-muted">{{ subtitle }}</p>
        </div>
      </div>

      <nav
        aria-label="Admin sections"
        class="flex md:flex-col gap-1 overflow-x-auto md:overflow-x-visible md:overflow-y-auto px-2 pb-2 md:py-3 md:flex-1 admin-nav">
        <template v-for="group in tabGroups" :key="group.name">
          <h2
            class="hidden md:block px-3 pt-3 pb-1 first:pt-0 text-[11px] font-semibold uppercase tracking-wider text-theme-text-muted">
            {{ group.name }}
          </h2>

          <button
            v-for="tab in group.tabs"
            :key="tab.id"
            :ref="(el) => setTabRef(tab.id, el)"
            type="button"
            :data-testid="`admin-tab-${tab.id}`"
            :aria-current="activeTab === tab.id ? 'page' : undefined"
            class="flex items-center gap-2.5 flex-shrink-0 md:w-full px-3 py-2 rounded-md text-sm font-medium text-left whitespace-nowrap transition-colors"
            :class="
              activeTab === tab.id
                ? 'bg-theme-accent text-theme-text-on-accent'
                : 'text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary'
            "
            @click="activeTab = tab.id">
            <component :is="tab.icon" class="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            {{ tab.label }}
          </button>
        </template>
      </nav>
    </aside>

    <!-- Selected section -->
    <main class="flex-1 min-w-0 min-h-0 overflow-y-auto">
      <div class="max-w-4xl mx-auto p-4 lg:p-8">
        <slot :tab="activeTab" />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts" generic="T extends string">
import { computed, nextTick, ref, watch, type ComponentPublicInstance, type Ref } from "vue"
import { useRoute, useRouter } from "vue-router"
import type { AdminTabDef } from "./adminTabs"

/** Frame of the Admin Panel and the superadmin console: a tab list and the open section. */
const props = defineProps<{
  title: string
  subtitle?: string
  /** Order here is the order on screen; only what the viewer may open. */
  tabs: AdminTabDef<T>[]
}>()

const tabGroups = computed(() => {
  const groups: { name: string; tabs: AdminTabDef<T>[] }[] = []
  for (const tab of props.tabs) {
    const last = groups[groups.length - 1]
    if (last?.name === tab.group) last.tabs.push(tab)
    else groups.push({ name: tab.group, tabs: [tab] })
  }
  return groups
})

// The open section lives in the URL (?tab=) so a reload or a shared link
// lands on the same section.
const route = useRoute()
const router = useRouter()
const activeTab = ref(
  props.tabs.find((t) => t.id === route.query.tab)?.id ?? props.tabs[0]?.id,
) as Ref<T | undefined>

// Permissions can change live (role edits); never leave a hidden section open.
watch(
  () => props.tabs,
  (list) => {
    if (!list.some((t) => t.id === activeTab.value)) activeTab.value = list[0]?.id
  },
)

// On the narrow layout the nav scrolls horizontally: keep the open section in view.
const tabRefs = new Map<T, HTMLElement>()
function setTabRef(id: T, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLElement) tabRefs.set(id, el)
  else tabRefs.delete(id)
}

watch(
  activeTab,
  (tab) => {
    if (!tab) return
    if (route.query.tab !== tab) {
      void router.replace({ query: { ...route.query, tab } })
    }
    void nextTick(() => tabRefs.get(tab)?.scrollIntoView({ block: "nearest", inline: "nearest" }))
  },
  { immediate: true },
)
</script>

<style scoped>
/* A thin scrollbar keeps the narrow horizontal strip from growing a tall gutter. */
.admin-nav {
  scrollbar-width: thin;
}
</style>
