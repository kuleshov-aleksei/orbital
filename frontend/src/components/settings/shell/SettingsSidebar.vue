<template>
  <nav class="flex flex-col gap-1" aria-label="Settings">
    <SettingsSearchInput
      ref="search"
      :model-value="query"
      class="mb-3"
      @update:model-value="emit('update:query', $event)"
      @submit="emit('submit-search')" />

    <!-- Profile shortcut, like Discord's account card -->
    <button
      type="button"
      class="mb-3 flex items-center gap-3 rounded-lg p-2 text-left transition-colors hover:bg-theme-bg-hover"
      data-testid="settings-profile-card"
      @click="emit('navigate', 'profile')">
      <UserAvatar
        :nickname="userStore.nickname"
        :avatar-url="userStore.avatarUrl"
        :size="36"
        status="online" />
      <span class="min-w-0">
        <span
          class="block truncate text-sm font-semibold text-theme-text-primary"
          :style="permissionsStore.nameStyleOf(userStore.userId)">
          {{ userStore.nickname }}
        </span>
        <span class="flex items-center gap-1 text-xs text-theme-text-muted">
          <PhPencilSimple class="h-3 w-3" />
          Avatar, name & badge
        </span>
      </span>
    </button>

    <template v-for="group in groups" :key="group.id">
      <div v-if="visibleIn(group).length" class="mb-2">
        <div
          class="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-theme-text-muted">
          {{ group.label }}
        </div>
        <template v-for="page in visibleIn(group)" :key="page.id">
          <button
            type="button"
            class="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm font-medium transition-colors"
            :class="
              page.id === currentPageId && !isSearching
                ? 'bg-theme-bg-hover text-theme-text-primary'
                : 'text-theme-text-secondary hover:bg-theme-bg-hover/60 hover:text-theme-text-primary'
            "
            :aria-current="page.id === currentPageId && !isSearching ? 'page' : undefined"
            :data-testid="PAGE_TEST_IDS[page.id]"
            @click="emit('navigate', page.id)">
            <component :is="PAGE_ICONS[page.id]" class="h-[18px] w-[18px] shrink-0" />
            <span class="truncate">{{ page.label }}</span>
          </button>

          <!-- Sections of the open page; the bar follows the one in view -->
          <ul
            v-if="page.id === currentPageId && !isSearching && sections.length > 1"
            class="relative my-1 ml-[1.15rem] border-l border-theme-border pl-2"
            aria-label="On this page">
            <li v-for="section in sections" :key="section.id">
              <button
                type="button"
                class="relative flex h-7 w-full items-center rounded px-2 text-left text-[13px] transition-colors"
                :class="
                  activeSection === section.id
                    ? 'text-theme-text-primary'
                    : 'text-theme-text-muted hover:text-theme-text-secondary'
                "
                :aria-current="activeSection === section.id ? 'location' : undefined"
                @click="emit('section', section.id)">
                <span
                  v-if="activeSection === section.id"
                  class="absolute -left-[9px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-theme-accent"
                  aria-hidden="true" />
                <span class="truncate">{{ section.title }}</span>
              </button>
            </li>
          </ul>
        </template>
      </div>
    </template>

    <div class="my-2 border-t border-theme-border" />

    <button
      type="button"
      class="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm font-medium text-theme-danger transition-colors hover:bg-theme-danger-fill/10"
      data-testid="settings-logout"
      @click="logout">
      <PhSignOut class="h-[18px] w-[18px]" />
      Log out
    </button>

    <p class="mt-3 px-2.5 font-mono text-[11px] text-theme-text-muted">{{ appVersion }}</p>
  </nav>
</template>

<script setup lang="ts">
import { useTemplateRef } from "vue"
import { PhPencilSimple, PhSignOut } from "@phosphor-icons/vue"
import { usePermissionsStore, useUserStore } from "@/stores"
import { useLogout } from "@/composables/useLogout"
import UserAvatar from "@/components/UserAvatar.vue"
import SettingsSearchInput from "./SettingsSearchInput.vue"
import { PAGE_ICONS, PAGE_TEST_IDS } from "../pages"
import type { SettingsGroupId, SettingsPageId, SettingsPageMeta } from "../settingsIndex"
import type { RenderedSection } from "./useSettingsNav"

declare const __APP_VERSION__: string

const props = defineProps<{
  groups: { id: SettingsGroupId; label: string; pages: SettingsPageMeta[] }[]
  currentPageId: SettingsPageId | null
  query: string
  isSearching: boolean
  resultPageIds: Set<string>
  sections: RenderedSection[]
  activeSection: string | null
}>()

const emit = defineEmits<{
  navigate: [page: SettingsPageId]
  section: [id: string]
  "update:query": [value: string]
  "submit-search": []
}>()

const userStore = useUserStore()
const permissionsStore = usePermissionsStore()
const { logout } = useLogout()
const appVersion = __APP_VERSION__

const search = useTemplateRef<InstanceType<typeof SettingsSearchInput>>("search")

/** While searching, only pages with a hit stay in the list. */
function visibleIn(group: { pages: SettingsPageMeta[] }): SettingsPageMeta[] {
  if (!props.isSearching) return group.pages
  return group.pages.filter((p) => props.resultPageIds.has(p.id))
}

defineExpose({ focusSearch: () => search.value?.focus() })
</script>
