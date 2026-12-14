<template>
  <div
    class="mt-1 w-72 max-w-full overflow-hidden rounded-lg border border-theme-border bg-theme-bg-secondary"
    :data-testid="`theme-link-card-${id}`">
    <ThemePreviewCard v-if="theme" :theme="theme" :css="server?.has_css" />
    <div class="flex items-center gap-2 px-3 py-2">
      <PhPaintBrush class="h-4 w-4 shrink-0 text-theme-text-muted" />
      <div class="min-w-0 flex-1">
        <div class="truncate text-sm font-medium text-theme-text-primary">
          {{ theme?.name ?? (failed ? "Theme not available" : "Loading theme…") }}
        </div>
        <div v-if="server" class="truncate text-[11px] text-theme-text-muted">
          Theme · {{ server.installs }} {{ server.installs === 1 ? "install" : "installs" }}
        </div>
      </div>
      <button
        v-if="theme && !inUse"
        type="button"
        class="orb-button orb-button-primary rounded-md bg-theme-accent px-2.5 py-1 text-xs font-medium text-theme-text-on-accent hover:bg-theme-accent-hover disabled:opacity-50"
        :disabled="busy"
        :data-testid="`theme-link-use-${id}`"
        @click="use">
        Use
      </button>
      <PhCheck
        v-else-if="inUse"
        class="h-4 w-4 text-theme-accent"
        weight="bold"
        aria-label="In use" />
    </div>
    <p v-if="error" class="px-3 pb-2 text-xs text-theme-danger">{{ error }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { PhCheck, PhPaintBrush } from "@phosphor-icons/vue"
import { apiService, type ServerTheme } from "@/services/api"
import { parseTheme } from "@/services/theme/parse"
import type { ThemeDefinition } from "@/services/theme/types"
import { useThemeStore } from "@/stores/theme"
import { useThemeGalleryStore, themeErrorMessage } from "@/stores/themeGallery"
import ThemePreviewCard from "./ThemePreviewCard.vue"

/** A gallery theme linked in a message (services/theme/links.ts). */
const props = defineProps<{ id: string }>()

const themeStore = useThemeStore()
const gallery = useThemeGalleryStore()
const server = ref<ServerTheme | null>(null)
const theme = ref<ThemeDefinition | null>(null)
const failed = ref(false)
const busy = ref(false)
const error = ref("")

const inUse = computed(() => themeStore.activeKey === `gallery:${props.id}`)

async function use() {
  busy.value = true
  error.value = ""
  try {
    await gallery.apply(props.id)
  } catch (e) {
    error.value = themeErrorMessage(e)
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  try {
    const t = await apiService.getTheme(props.id)
    if (!t.definition) throw new Error("not published")
    server.value = t
    theme.value = parseTheme(t.definition)
  } catch {
    failed.value = true
  }
})
</script>
