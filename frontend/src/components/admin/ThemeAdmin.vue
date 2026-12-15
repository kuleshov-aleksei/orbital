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
          <p
            v-if="item.summary"
            class="mt-1 text-sm"
            :class="item.outside ? 'text-theme-warning' : 'text-theme-text-secondary'"
            :data-testid="`theme-review-summary-${item.server.id}`">
            {{ item.summary }}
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

      <!-- One text with every change, the CSS diff and outside references,
           to read here or paste into an LLM (services/theme/review.ts). -->
      <details class="mt-3" open>
        <summary class="cursor-pointer text-sm text-theme-text-secondary">Review report</summary>
        <textarea
          :value="item.report"
          readonly
          rows="16"
          spellcheck="false"
          aria-label="Review report"
          class="orb-input mt-2 block w-full resize-y rounded-lg border border-theme-border bg-theme-bg-primary p-3 font-mono text-xs text-theme-text-secondary focus:border-theme-accent focus:outline-none"
          :data-testid="`theme-review-report-${item.server.id}`" />
        <div class="mt-2 flex items-center gap-2">
          <SettingsButton
            :data-testid="`theme-review-copy-${item.server.id}`"
            @click="copyReport(item.server.id, item.report)">
            {{ copied === item.server.id ? "Copied" : "Copy report" }}
          </SettingsButton>
          <span class="text-xs text-theme-text-muted">
            Markdown with a review prompt, ready to paste into an AI assistant.
          </span>
        </div>
      </details>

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
import { reviewSummaryText, themeReview } from "@/services/theme/review"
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

const copied = ref<string | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

const pendingItems = computed(() =>
  gallery.pending.map((server) => {
    let theme: ThemeDefinition | null = null
    let itemError = ""
    try {
      if (server.pending_definition) theme = parseTheme(server.pending_definition)
    } catch (e) {
      itemError = `This theme does not pass this app's checks: ${themeErrorMessage(e)}`
    }
    let published: ThemeDefinition | null = null
    let publishedUnreadable = false
    try {
      if (server.definition) published = parseTheme(server.definition)
    } catch {
      publishedUnreadable = true
    }
    if (!theme) {
      // Still reviewable: the raw submission as the server sent it.
      return {
        server,
        theme,
        error: itemError,
        summary: "",
        outside: 0,
        report: JSON.stringify(server.pending_definition ?? null, null, 2),
      }
    }
    const { report, summary } = themeReview({
      id: server.id,
      ownerId: server.owner_id,
      ownerName: usersStore.knownName(server.owner_id) ?? null,
      submittedAt: server.submitted_at,
      version: server.version,
      published,
      publishedUnreadable,
      pending: theme,
      sources: server.sources ?? {},
    })
    return {
      server,
      theme,
      error: itemError,
      summary: reviewSummaryText(summary, server.version),
      outside: summary.outside,
      report,
    }
  }),
)

async function copyReport(id: string, report: string) {
  try {
    await navigator.clipboard.writeText(report)
  } catch {
    error.value = "Could not copy. Select the report text and copy it by hand."
    return
  }
  copied.value = id
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = null), 2000)
}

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
  clearTimeout(copiedTimer)
  if (previewing.value) themeStore.preview(null)
})
</script>
