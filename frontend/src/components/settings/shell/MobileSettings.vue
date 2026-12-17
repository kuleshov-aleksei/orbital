<template>
  <div
    class="orb-settings fixed inset-0 z-50 flex flex-col bg-theme-bg-primary safe-area-pad"
    role="dialog"
    aria-modal="true"
    aria-label="User settings"
    data-testid="user-settings">
    <!-- Header -->
    <header
      class="orb-pane-header flex h-14 shrink-0 items-center gap-1 border-b border-theme-border px-2">
      <button
        v-if="showingPage"
        type="button"
        class="flex h-11 w-11 items-center justify-center rounded-full text-theme-text-secondary hover:bg-theme-bg-hover"
        aria-label="Back"
        data-testid="settings-back"
        @click="back">
        <PhCaretLeft class="h-5 w-5" />
      </button>
      <h1
        class="min-w-0 flex-1 truncate text-base font-semibold text-theme-text-primary"
        :class="showingPage ? '' : 'pl-3'">
        {{ showingPage ? nav.currentPage.value?.label : "Settings" }}
      </h1>
      <button
        type="button"
        class="flex h-11 w-11 items-center justify-center rounded-full text-theme-text-secondary hover:bg-theme-bg-hover"
        aria-label="Close settings"
        data-testid="settings-close"
        @click="nav.close">
        <PhX class="h-5 w-5" />
      </button>
    </header>

    <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <!-- A page -->
      <main v-if="showingPage && nav.currentPage.value" class="mx-auto max-w-2xl px-4 pb-10 pt-4">
        <component
          :is="PAGE_COMPONENTS[nav.currentPage.value.id]"
          :key="nav.currentPage.value.id" />
      </main>

      <!-- The list -->
      <div v-else class="mx-auto max-w-2xl px-4 pb-10 pt-4">
        <SettingsSearchInput v-model="nav.query.value" size="lg" class="mb-4" />

        <SettingsSearchResults
          v-if="nav.isSearching.value"
          :query="nav.query.value.trim()"
          :results="nav.results.value"
          @open="nav.openResult"
          @example="(q) => (nav.query.value = q)" />

        <template v-else>
          <button
            type="button"
            class="orb-button orb-button-secondary mb-5 flex w-full items-center gap-3 rounded-xl border border-theme-border bg-theme-bg-secondary p-3 text-left"
            data-testid="settings-profile-card"
            @click="nav.goTo('profile')">
            <UserAvatar
              :nickname="userStore.nickname"
              :avatar-url="userStore.avatarUrl"
              :size="48"
              status="online" />
            <span class="min-w-0 flex-1">
              <span
                class="block truncate font-semibold text-theme-text-primary"
                :style="permissionsStore.nameStyleOf(userStore.userId)">
                {{ userStore.nickname }}
              </span>
              <span class="text-xs text-theme-text-muted">Avatar, name & badge</span>
            </span>
            <PhCaretRight class="h-4 w-4 text-theme-text-muted" />
          </button>

          <section v-for="group in nav.groups" :key="group.id" class="mb-5">
            <h2
              class="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted">
              {{ group.label }}
            </h2>
            <ul class="overflow-hidden rounded-xl border border-theme-border bg-theme-bg-secondary">
              <li v-for="(page, i) in group.pages" :key="page.id" class="relative">
                <span
                  v-if="i > 0"
                  class="absolute left-14 right-0 top-0 h-px bg-theme-border/60"
                  aria-hidden="true" />
                <button
                  type="button"
                  class="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-theme-text-primary active:bg-theme-bg-hover"
                  :data-testid="PAGE_TEST_IDS[page.id]"
                  @click="nav.goTo(page.id)">
                  <span
                    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-theme-bg-tertiary">
                    <component :is="PAGE_ICONS[page.id]" class="h-[18px] w-[18px]" />
                  </span>
                  <span class="flex-1 text-[15px]">{{ page.label }}</span>
                  <PhCaretRight class="h-4 w-4 text-theme-text-muted" />
                </button>
              </li>
            </ul>
          </section>

          <button
            type="button"
            class="orb-button orb-button-secondary mb-4 flex min-h-12 w-full items-center gap-3 rounded-xl border border-theme-border bg-theme-bg-secondary px-3 text-left text-[15px] font-medium text-theme-danger active:bg-theme-danger-fill/10"
            data-testid="settings-logout"
            @click="logout">
            <PhSignOut class="h-5 w-5" />
            Log out
          </button>

          <p class="text-center font-mono text-[11px] text-theme-text-muted">{{ appVersion }}</p>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef } from "vue"
import { PhCaretLeft, PhCaretRight, PhSignOut, PhX } from "@phosphor-icons/vue"
import { usePermissionsStore, useUserStore } from "@/stores"
import { pushBackHandler } from "@/services/backButton"
import { useLogout } from "@/composables/useLogout"
import UserAvatar from "@/components/UserAvatar.vue"
import SettingsSearchInput from "./SettingsSearchInput.vue"
import SettingsSearchResults from "./SettingsSearchResults.vue"
import { settingsMayLeave, useSettingsNav } from "./useSettingsNav"
import { PAGE_COMPONENTS, PAGE_ICONS, PAGE_TEST_IDS } from "../pages"

declare const __APP_VERSION__: string

const userStore = useUserStore()
const permissionsStore = usePermissionsStore()
const { logout } = useLogout()
const appVersion = __APP_VERSION__

const scroller = useTemplateRef<HTMLElement>("scroller")

// Phones open on the list unless a deep link asks for a page.
const nav = useSettingsNav({ scroller, fallbackPage: null })
const showingPage = computed(() => nav.currentPageId.value !== null)

let listScrollTop = 0

// Remember where the list was, so Back returns to the same spot.
const originalGoTo = nav.goTo
nav.goTo = async (...args: Parameters<typeof originalGoTo>) => {
  if (!showingPage.value) listScrollTop = scroller.value?.scrollTop ?? 0
  await originalGoTo(...args)
}

async function back() {
  if (!(await settingsMayLeave())) return
  nav.currentPageId.value = null
  await nextTick()
  scroller.value?.scrollTo({ top: listScrollTop })
}

/** Back from a page returns to the list; from the list (or a search) it closes. */
function handleBack() {
  if (showingPage.value) void back()
  else if (nav.isSearching.value) nav.query.value = ""
  else nav.close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
  event.preventDefault()
  handleBack()
}

let stopBack: (() => void) | null = null

onMounted(() => {
  window.addEventListener("keydown", onKeydown)
  stopBack = pushBackHandler(handleBack)
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown)
  stopBack?.()
})
</script>
