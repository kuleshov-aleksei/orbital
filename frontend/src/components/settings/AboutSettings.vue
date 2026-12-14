<template>
  <div>
    <SettingsSection id="version" title="Version">
      <SettingRow
        :label="`Orbital ${appVersion}`"
        description="Open source, made for small friend groups.">
        <SettingsButton
          variant="ghost"
          @click="openExternal('https://github.com/kuleshov-aleksei/orbital')">
          <PhGithubLogo class="w-4 h-4" />
          GitHub
        </SettingsButton>
      </SettingRow>
    </SettingsSection>

    <SettingsSection
      id="licenses"
      title="Open source licenses"
      description="Orbital is built on these libraries.">
      <div class="py-3">
        <div v-if="loading" class="py-4 text-center text-sm text-theme-text-muted">
          Loading licenses…
        </div>

        <div v-else-if="error" class="py-4 text-center text-sm text-theme-danger">
          {{ error }}
        </div>

        <template v-else>
          <input
            v-model="filter"
            type="search"
            placeholder="Filter libraries"
            aria-label="Filter libraries"
            class="orb-input mb-3 h-9 w-full rounded-lg border border-theme-border bg-theme-bg-tertiary px-3 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none" />
          <ul
            class="divide-y divide-theme-border/60 rounded-lg border border-theme-border bg-theme-bg-secondary/60">
            <li
              v-for="lib in filteredLicenses"
              :key="lib.name"
              class="flex items-start justify-between gap-3 px-3 py-2.5"
              :class="{ 'border-l-2 border-l-theme-accent': lib.custom }">
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium text-theme-text-primary">
                  {{ lib.name }}
                </div>
                <p v-if="lib.custom" class="mt-0.5 text-[13px] text-theme-text-secondary">
                  {{ lib.custom }}
                </p>
                <p
                  v-else-if="lib.description"
                  class="mt-0.5 line-clamp-2 text-[13px] text-theme-text-muted">
                  {{ lib.description }}
                </p>
              </div>
              <div class="flex shrink-0 flex-col items-end gap-1">
                <span
                  class="rounded-full bg-theme-bg-tertiary px-2 py-0.5 text-[11px] font-medium text-theme-text-secondary">
                  {{ lib.license }}
                </span>
                <button
                  v-if="lib.url"
                  type="button"
                  class="text-xs text-theme-accent hover:underline"
                  @click="openExternal(lib.url)">
                  Source
                </button>
              </div>
            </li>
            <li
              v-if="!filteredLicenses.length"
              class="px-3 py-4 text-center text-sm text-theme-text-muted">
              No library matches "{{ filter }}".
            </li>
          </ul>
        </template>
      </div>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from "vue"
import { PhGithubLogo } from "@phosphor-icons/vue"
import { isElectron, getLicenses } from "@/services/electron"
import { openExternal } from "@/services/platform"
import type { License } from "@/types"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingsButton from "./ui/SettingsButton.vue"

declare const __APP_VERSION__: string

const licenses = ref<License[]>([])
const loading = ref(true)
const error = ref("")

const appVersion = __APP_VERSION__

const filter = ref("")
const filteredLicenses = computed(() => {
  const q = filter.value.trim().toLowerCase()
  if (!q) return licenses.value
  return licenses.value.filter(
    (l) => l.name.toLowerCase().includes(q) || l.license.toLowerCase().includes(q),
  )
})

onMounted(async () => {
  try {
    if (isElectron()) {
      const electronLicenses = await getLicenses()
      if (electronLicenses) {
        licenses.value = electronLicenses
      }
    } else {
      const res = await fetch("/licenses.json")
      if (!res.ok) {
        throw new Error("Failed to load licenses")
      }
      licenses.value = await res.json()
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Unknown error"
  } finally {
    loading.value = false
  }
})
</script>
