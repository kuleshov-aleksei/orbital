<template>
  <div data-testid="settings-search-results">
    <p class="mb-4 text-sm text-theme-text-muted" aria-live="polite">
      <template v-if="results.length">
        {{ results.length }} {{ results.length === 1 ? "result" : "results" }} for "{{ query }}"
      </template>
      <template v-else>No settings match "{{ query }}".</template>
    </p>

    <div v-if="results.length" class="space-y-5">
      <section v-for="group in grouped" :key="group.page.id">
        <h2
          class="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-theme-text-secondary">
          <component :is="PAGE_ICONS[group.page.id]" class="h-4 w-4" />
          {{ group.page.label }}
        </h2>
        <ul
          class="divide-y divide-theme-border/60 overflow-hidden rounded-lg border border-theme-border bg-theme-bg-secondary/60">
          <li v-for="result in group.results" :key="result.label + (result.section?.id ?? '')">
            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-theme-bg-hover focus:bg-theme-bg-hover focus:outline-none"
              data-testid="settings-search-result"
              @click="emit('open', result)">
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium text-theme-text-primary">
                  {{ result.label }}
                </div>
                <div class="truncate text-xs text-theme-text-muted">
                  <template v-if="result.description">{{ result.description }} · </template>
                  {{ result.page.label
                  }}<template v-if="result.section && result.section.label !== result.label">
                    › {{ result.section.label }}</template
                  >
                </div>
              </div>
              <PhCaretRight class="h-4 w-4 shrink-0 text-theme-text-muted" />
            </button>
          </li>
        </ul>
      </section>
    </div>

    <div v-else class="rounded-lg border border-dashed border-theme-border p-6 text-center">
      <PhMagnifyingGlass class="mx-auto mb-2 h-8 w-8 text-theme-text-muted" />
      <p class="text-sm text-theme-text-secondary">Try a different word, for example</p>
      <div class="mt-3 flex flex-wrap justify-center gap-2">
        <button
          v-for="example in EXAMPLES"
          :key="example"
          type="button"
          class="h-8 rounded-full border border-theme-border px-3 text-xs text-theme-text-secondary transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
          @click="emit('example', example)">
          {{ example }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhCaretRight, PhMagnifyingGlass } from "@phosphor-icons/vue"
import type { SettingsPageMeta, SettingsSearchResult } from "../settingsIndex"
import { PAGE_ICONS } from "../pages"

const props = defineProps<{
  query: string
  results: SettingsSearchResult[]
}>()

const emit = defineEmits<{
  open: [result: SettingsSearchResult]
  example: [query: string]
}>()

const EXAMPLES = ["microphone", "theme", "volume", "nickname", "notifications"]

/** Results grouped by page, pages ordered by their best hit. */
const grouped = computed(() => {
  const map = new Map<string, { page: SettingsPageMeta; results: SettingsSearchResult[] }>()
  for (const r of props.results) {
    let group = map.get(r.page.id)
    if (!group) {
      group = { page: r.page, results: [] }
      map.set(r.page.id, group)
    }
    group.results.push(r)
  }
  return [...map.values()]
})
</script>
