<template>
  <div class="space-y-6" data-testid="theme-admin">
    <div>
      <h2 class="text-lg font-semibold text-theme-text-primary">Themes waiting for review</h2>
      <p class="text-sm text-theme-text-muted">
        Approved themes appear in everyone's gallery. Check the custom CSS: it can restyle or hide
        any part of the app. Images were copied to this server when the theme was submitted.
      </p>
    </div>

    <p v-if="error" class="text-sm text-theme-danger">{{ error }}</p>
    <p
      v-if="!loading && !gallery.pending.length"
      class="text-sm text-theme-text-muted"
      data-testid="theme-admin-empty">
      Nothing to review.
    </p>

    <div
      v-for="item in pendingItems"
      :key="item.server.id"
      class="rounded-xl border border-theme-border bg-theme-bg-secondary p-4"
      :data-testid="`theme-review-${item.server.id}`">
      <div class="flex flex-wrap items-start gap-4">
        <div class="w-48 shrink-0 overflow-hidden rounded-lg border border-theme-border">
          <ThemePreviewCard v-if="item.theme" :theme="item.theme" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="text-base font-medium text-theme-text-primary">
            {{ item.theme?.name ?? item.server.name }}
          </div>
          <div class="text-xs text-theme-text-muted">
            by {{ usersStore.knownName(item.server.owner_id) ?? "unknown user" }} · submitted
            {{ new Date(item.server.submitted_at).toLocaleString() }}
            <span v-if="item.server.definition">
              · replaces published v{{ item.server.version }}</span
            >
          </div>
          <p v-if="item.theme?.description" class="mt-1 text-sm text-theme-text-secondary">
            {{ item.theme.description }}
          </p>
          <p v-if="item.error" class="mt-1 text-sm text-theme-danger">{{ item.error }}</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <SettingsButton
              v-if="item.theme"
              :data-testid="`theme-review-preview-${item.server.id}`"
              @click="togglePreview(item.server.id, item.theme)">
              {{ previewing === item.server.id ? "Stop preview" : "Preview in the app" }}
            </SettingsButton>
          </div>
        </div>
      </div>

      <details v-if="item.theme?.css" class="mt-3" open>
        <summary class="cursor-pointer text-sm text-theme-text-secondary">Custom CSS</summary>
        <pre
          class="mt-2 max-h-80 overflow-auto rounded-lg bg-theme-bg-primary p-3 font-mono text-xs text-theme-text-secondary whitespace-pre-wrap break-all"
          >{{ item.theme.css }}</pre>
      </details>
      <div v-if="item.sources.length" class="mt-3 text-xs text-theme-text-muted">
        <div class="font-medium text-theme-text-secondary">Copied images</div>
        <ul class="mt-1 space-y-0.5">
          <li v-for="src in item.sources" :key="src.id" class="break-all">
            <span class="font-mono">{{ src.id.slice(0, 8) }}</span> ← {{ src.url }}
          </li>
        </ul>
      </div>

      <div class="mt-4 flex flex-wrap items-end gap-2">
        <textarea
          v-model="notes[item.server.id]"
          rows="2"
          :maxlength="500"
          placeholder="Note for the author (shown when denied)"
          aria-label="Note for the author"
          class="orb-input min-w-0 flex-1 rounded-lg border border-theme-border bg-theme-bg-input p-2 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none" />
        <SettingsButton
          variant="danger-outline"
          :disabled="busy === item.server.id"
          :data-testid="`theme-review-deny-${item.server.id}`"
          @click="decide(item.server.id, 'deny')">
          Deny
        </SettingsButton>
        <SettingsButton
          variant="primary"
          :disabled="busy === item.server.id"
          :data-testid="`theme-review-approve-${item.server.id}`"
          @click="decide(item.server.id, 'approve')">
          Approve
        </SettingsButton>
      </div>
    </div>

    <div>
      <h2 class="text-lg font-semibold text-theme-text-primary">Published</h2>
      <p class="text-sm text-theme-text-muted">
        Take a theme down to remove it from the gallery. People who use it keep their copy.
      </p>
      <ul class="mt-2 divide-y divide-theme-border-subtle">
        <li v-for="t in gallery.gallery" :key="t.id" class="flex items-center gap-3 py-2">
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm text-theme-text-primary">{{ t.name }}</div>
            <div class="text-xs text-theme-text-muted">
              by {{ usersStore.knownName(t.owner_id) ?? "unknown user" }} · v{{ t.version }} ·
              {{ t.installs }} installs
              <span v-if="t.has_css"> · custom CSS</span>
            </div>
          </div>
          <SettingsButton
            variant="danger-outline"
            :disabled="busy === t.id"
            :data-testid="`theme-takedown-${t.id}`"
            @click="takeDown(t.id)">
            Take down
          </SettingsButton>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from "vue"
import { useThemeGalleryStore, themeErrorMessage } from "@/stores/themeGallery"
import { useThemeStore } from "@/stores/theme"
import { useUsersStore } from "@/stores"
import { parseTheme } from "@/services/theme/parse"
import type { ThemeDefinition } from "@/services/theme/types"
import ThemePreviewCard from "@/components/themes/ThemePreviewCard.vue"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"

const gallery = useThemeGalleryStore()
const themeStore = useThemeStore()
const usersStore = useUsersStore()
const loading = ref(true)
const error = ref("")
const busy = ref<string | null>(null)
const previewing = ref<string | null>(null)
const notes = reactive<Record<string, string>>({})

const pendingItems = computed(() =>
  gallery.pending.map((server) => {
    let theme: ThemeDefinition | null = null
    let itemError = ""
    try {
      if (server.pending_definition) theme = parseTheme(server.pending_definition)
    } catch (e) {
      itemError = `This theme does not pass this app's checks: ${themeErrorMessage(e)}`
    }
    const sources = Object.entries(server.sources ?? {}).map(([id, url]) => ({ id, url }))
    return { server, theme, error: itemError, sources }
  }),
)

function togglePreview(id: string, theme: ThemeDefinition) {
  if (previewing.value === id) {
    previewing.value = null
    themeStore.preview(null)
  } else {
    previewing.value = id
    themeStore.preview(theme)
  }
}

async function decide(id: string, action: "approve" | "deny") {
  busy.value = id
  error.value = ""
  try {
    if (previewing.value === id) togglePreview(id, {} as ThemeDefinition)
    await gallery.review(id, action, notes[id] ?? "")
    if (action === "approve") void gallery.loadGallery({ sort: "new" })
  } catch (e) {
    error.value = themeErrorMessage(e)
  } finally {
    busy.value = null
  }
}

async function takeDown(id: string) {
  const note = window.prompt("Why is it taken down? (shown to the author)", "")
  if (note === null) return
  busy.value = id
  error.value = ""
  try {
    await gallery.review(id, "takedown", note)
  } catch (e) {
    error.value = themeErrorMessage(e)
  } finally {
    busy.value = null
  }
}

onMounted(async () => {
  try {
    await Promise.all([gallery.loadPending(), gallery.loadGallery({ sort: "new" })])
  } catch (e) {
    error.value = themeErrorMessage(e)
  } finally {
    loading.value = false
  }
})

onUnmounted(() => {
  if (previewing.value) themeStore.preview(null)
})
</script>
