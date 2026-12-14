<template>
  <Transition name="settings-overlay" appear>
    <div
      class="orb-settings fixed inset-0 z-50 flex bg-theme-bg-primary"
      role="dialog"
      aria-modal="true"
      aria-label="User settings"
      data-testid="user-settings">
      <!-- Sidebar: grows to the left so the nav hugs the content, like Discord -->
      <aside
        class="flex flex-[1_0_15rem] justify-end overflow-y-auto bg-theme-bg-secondary [scrollbar-width:thin]">
        <SettingsSidebar
          ref="sidebar"
          class="w-60 px-3 pb-10 pt-14"
          :groups="nav.groups"
          :current-page-id="nav.currentPageId.value"
          :query="nav.query.value"
          :is-searching="nav.isSearching.value"
          :result-page-ids="nav.resultPageIds.value"
          :sections="nav.sections.value"
          :active-section="nav.activeSection.value"
          @navigate="(id) => nav.goTo(id)"
          @section="(id) => nav.scrollToSection(id)"
          @update:query="(q) => (nav.query.value = q)"
          @submit-search="openFirstResult" />
      </aside>

      <!-- Content -->
      <div class="flex min-w-0 flex-[1_1_50rem]">
        <div ref="scroller" class="relative h-full min-w-0 flex-1 overflow-y-auto">
          <div class="flex items-start">
            <main class="w-full max-w-[46rem] px-10 pb-24 pt-14">
              <template v-if="nav.isSearching.value">
                <h1 class="mb-5 text-xl font-semibold text-theme-text-primary">Search</h1>
                <SettingsSearchResults
                  :query="nav.query.value.trim()"
                  :results="nav.results.value"
                  @open="nav.openResult"
                  @example="(q) => (nav.query.value = q)" />
              </template>
              <!-- Hidden, not unmounted, while searching: a page may hold
                   unsaved work (the theme editor). -->
              <div v-if="nav.currentPage.value" v-show="!nav.isSearching.value">
                <h1 class="mb-6 text-xl font-semibold text-theme-text-primary">
                  {{ nav.currentPage.value.label }}
                </h1>
                <component
                  :is="PAGE_COMPONENTS[nav.currentPage.value.id]"
                  :key="nav.currentPage.value.id" />
              </div>
            </main>

            <!-- Close, sticky beside the content -->
            <div class="sticky top-0 shrink-0 pr-6 pt-14">
              <button
                type="button"
                class="group flex flex-col items-center gap-1.5 focus:outline-none"
                aria-label="Close settings"
                data-testid="settings-close"
                @click="nav.close">
                <span
                  class="flex h-9 w-9 items-center justify-center rounded-full border-2 border-theme-text-muted text-theme-text-muted transition-colors group-hover:border-theme-text-primary group-hover:text-theme-text-primary group-focus-visible:ring-2 group-focus-visible:ring-theme-accent">
                  <PhX class="h-4 w-4" weight="bold" />
                </span>
                <span
                  class="text-[11px] font-semibold text-theme-text-muted group-hover:text-theme-text-primary">
                  ESC
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue"
import { PhX } from "@phosphor-icons/vue"
import { pushBackHandler } from "@/services/backButton"
import SettingsSidebar from "./SettingsSidebar.vue"
import SettingsSearchResults from "./SettingsSearchResults.vue"
import { useSettingsNav } from "./useSettingsNav"
import { PAGE_COMPONENTS } from "../pages"

const scroller = useTemplateRef<HTMLElement>("scroller")
const sidebar = useTemplateRef<InstanceType<typeof SettingsSidebar>>("sidebar")

const nav = useSettingsNav({ scroller, fallbackPage: "profile", rememberLastPage: true })

function openFirstResult() {
  const first = nav.results.value[0]
  if (first) nav.openResult(first)
}

/**
 * Window-level, so anything inside that handles Escape first (pickers, hotkey
 * capture, the nickname editor, nested dialogs) can preventDefault() it.
 */
function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
  event.preventDefault()
  if (nav.isSearching.value) nav.query.value = ""
  else nav.close()
}

/** Capture phase: Ctrl/Cmd+F searches settings, not the text channel behind them. */
function onFindKey(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f") {
    event.preventDefault()
    event.stopPropagation()
    sidebar.value?.focusSearch()
  }
}

let stopBack: (() => void) | null = null

onMounted(() => {
  window.addEventListener("keydown", onKeydown)
  window.addEventListener("keydown", onFindKey, true)
  // Browser/Android back closes settings instead of leaving the page.
  stopBack = pushBackHandler(() => nav.close())
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown)
  window.removeEventListener("keydown", onFindKey, true)
  stopBack?.()
})
</script>

<style scoped>
.settings-overlay-enter-active {
  transition:
    opacity 160ms var(--ease-out-smooth),
    transform 160ms var(--ease-out-smooth);
}

.settings-overlay-enter-from {
  opacity: 0;
  transform: scale(1.02);
}

@media (prefers-reduced-motion: reduce) {
  .settings-overlay-enter-active {
    transition: opacity 80ms linear;
  }

  .settings-overlay-enter-from {
    transform: none;
  }
}
</style>
