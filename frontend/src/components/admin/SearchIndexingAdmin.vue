<template>
  <div class="space-y-4" data-testid="search-indexing-admin">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <div class="flex items-center gap-2">
          <PhScan class="w-5 h-5 text-theme-text-link" />
          <h2 class="text-lg font-semibold text-theme-text-primary">Search indexing</h2>
        </div>
        <p class="text-sm text-theme-text-muted mt-1">
          Images in text channels are read by Immich ML (text with OCR, meaning with CLIP) so that
          search finds them. Refreshes every few seconds.
        </p>
      </div>
      <button
        type="button"
        class="orb-button orb-button-secondary inline-flex items-center justify-center gap-2 px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors disabled:opacity-50"
        :disabled="loading"
        @click="load">
        <PhArrowsClockwise class="w-4 h-4" :class="{ 'animate-spin': loading }" />
        <span>Refresh</span>
      </button>
    </div>

    <div
      v-if="error"
      class="rounded-lg border border-theme-danger-fill bg-theme-danger-tint/20 p-4 text-sm text-theme-danger">
      {{ error }}
    </div>

    <div
      v-if="!status && !error"
      class="rounded-lg border border-theme-border-subtle bg-theme-bg-secondary p-8 text-center text-sm text-theme-text-muted">
      Loading…
    </div>

    <template v-else-if="status">
      <!-- Overall state -->
      <div class="rounded-lg border p-4 flex items-start gap-3" :class="overall.card">
        <component :is="overall.icon" class="w-6 h-6 shrink-0 mt-0.5" :class="overall.text" />
        <div class="min-w-0 flex-1">
          <p class="font-semibold" :class="overall.text">{{ overall.title }}</p>
          <p class="text-sm text-theme-text-secondary mt-1 break-words">{{ overall.detail }}</p>
          <p v-if="status.models" class="text-xs text-theme-text-faint mt-2 break-all">
            {{ modelsLabel }}
          </p>
        </div>
      </div>

      <!-- Counts -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div
          v-for="tile in tiles"
          :key="tile.label"
          class="rounded-lg border border-theme-border-subtle bg-theme-bg-secondary p-3">
          <p class="text-2xl font-semibold tabular-nums" :class="tile.class">{{ tile.value }}</p>
          <p class="text-xs text-theme-text-muted mt-0.5">{{ tile.label }}</p>
          <p v-if="tile.hint" class="text-[11px] text-theme-text-faint mt-0.5">{{ tile.hint }}</p>
        </div>
      </div>

      <div v-if="total > 0">
        <div class="flex h-2 rounded overflow-hidden bg-theme-bg-tertiary" aria-hidden="true">
          <div class="bg-theme-success-fill" :style="{ width: pct(status.done) }" />
          <div class="bg-theme-warning-fill" :style="{ width: pct(left - status.waiting) }" />
          <div class="bg-orange-500" :style="{ width: pct(status.waiting) }" />
          <div class="bg-theme-danger-fill" :style="{ width: pct(status.failed) }" />
        </div>
        <p class="text-xs text-theme-text-faint mt-1.5">
          {{ status.done }} of {{ total }} images indexed · {{ status.with_text }} with text ·
          {{ status.with_vector }} with an embedding
          <template v-if="status.last_done_at">
            · last {{ formatTime(status.last_done_at) }}
          </template>
        </p>
      </div>

      <!-- Problems -->
      <div class="rounded-lg border border-theme-border-subtle bg-theme-bg-secondary">
        <div
          class="flex items-center justify-between gap-3 px-4 py-3 border-b border-theme-border-subtle">
          <h3 class="font-medium text-theme-text-primary">Recent errors</h3>
          <button
            v-if="status.failed > 0"
            type="button"
            class="orb-button orb-button-secondary px-3 py-1 text-xs bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded disabled:opacity-50"
            :disabled="retrying"
            data-testid="search-indexing-retry-failed"
            @click="retryFailed">
            Retry {{ status.failed }} failed
          </button>
        </div>
        <p v-if="!status.problems.length" class="px-4 py-3 text-sm text-theme-text-muted">
          No errors.
        </p>
        <ul v-else class="divide-y divide-theme-border-subtle">
          <li v-for="p in status.problems" :key="p.id" class="px-4 py-3 text-sm">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span
                class="px-2 py-0.5 text-xs font-medium rounded border"
                :class="
                  p.status === 'failed'
                    ? 'border-theme-danger-fill text-theme-danger bg-theme-danger-tint/20'
                    : 'border-orange-700 text-orange-300 bg-orange-900/20'
                ">
                {{ p.status === "failed" ? "Gave up" : "Will retry" }}
              </span>
              <span class="text-theme-text-primary truncate max-w-[16rem]">{{ p.filename }}</span>
              <span class="text-theme-text-muted">
                in <EmojiText :text="p.room_name || p.room_id" />
              </span>
              <span class="text-xs text-theme-text-faint">
                {{ p.attempts }} attempt{{ p.attempts === 1 ? "" : "s" }}
                <template v-if="p.status === 'pending' && p.next_attempt_at">
                  · next {{ formatTime(p.next_attempt_at) }}
                </template>
                <template v-else> · {{ formatTime(p.updated_at) }}</template>
              </span>
            </div>
            <p class="mt-1 font-mono text-xs text-theme-text-secondary break-words">
              {{ p.last_error }}
            </p>
          </li>
        </ul>
      </div>
      <p v-if="retryNote" class="text-xs text-theme-text-muted">{{ retryNote }}</p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"
import {
  PhArrowsClockwise,
  PhCheckCircle,
  PhCircleNotch,
  PhPauseCircle,
  PhProhibit,
  PhScan,
  PhWarning,
} from "@phosphor-icons/vue"
import EmojiText from "@/components/common/EmojiText.vue"
import { superadminApi } from "@/services/superadminApi"
import type { ExtractionStatus } from "@/services/api"

const REFRESH_MS = 5000

const status = ref<ExtractionStatus | null>(null)
const error = ref<string | null>(null)
const loading = ref(false)
const retrying = ref(false)
const retryNote = ref<string | null>(null)
let timer: ReturnType<typeof setInterval> | null = null

/** Images still to read: not queued yet, ready now, or waiting to retry. */
const left = computed(() =>
  status.value ? status.value.unqueued + status.value.due + status.value.waiting : 0,
)
const total = computed(() =>
  status.value ? status.value.done + status.value.failed + left.value : 0,
)

function pct(n: number): string {
  return total.value ? `${(n / total.value) * 100}%` : "0%"
}

function formatTime(ms: number): string {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay ? d.toLocaleTimeString() : d.toLocaleString()
}

const modelsLabel = computed(() => {
  const parts = (status.value?.models ?? "").split(";").slice(1)
  const label = parts
    .map((p) => p.split("="))
    .filter(([, v]) => v)
    .map(([k, v]) => `${k.toUpperCase()} ${v}`)
    .join(" · ")
  return label || status.value?.models
})

const tiles = computed(() => {
  const s = status.value
  if (!s) return []
  return [
    { label: "Indexed", value: s.done, class: "text-theme-success", hint: "" },
    {
      label: "Left to process",
      value: s.unqueued + s.due,
      class: s.unqueued + s.due ? "text-theme-warning" : "text-theme-text-primary",
      hint: s.outdated ? `${s.outdated} from older models` : "",
    },
    {
      label: "Waiting to retry",
      value: s.waiting,
      class: s.waiting ? "text-orange-300" : "text-theme-text-primary",
      hint: "after an error",
    },
    {
      label: "Failed",
      value: s.failed,
      class: s.failed ? "text-theme-danger" : "text-theme-text-primary",
      hint: "gave up after 6 attempts",
    },
  ]
})

const overall = computed(() => {
  const s = status.value!
  if (!s.enabled)
    return {
      icon: PhProhibit,
      card: "border-theme-border-subtle bg-theme-bg-secondary",
      text: "text-theme-text-secondary",
      title: "Turned off",
      detail: "Set CHAT_ML_URL on the backend to index images (see .env.example).",
    }
  if (s.paused_since)
    return {
      icon: PhPauseCircle,
      card: "border-theme-danger-fill bg-theme-danger-tint/20",
      text: "text-theme-danger",
      title: `Paused since ${formatTime(s.paused_since)}: the ML service is unreachable`,
      detail: `${s.pause_error} — the worker tries again every minute; no attempts are used up.`,
    }
  const busy = s.unqueued + s.due
  if (busy > 0)
    return {
      icon: PhCircleNotch,
      card: "border-theme-warning-fill bg-theme-warning-tint/20",
      text: "text-theme-warning",
      title: `Processing: ${busy} image${busy === 1 ? "" : "s"} left`,
      detail: lastRunText(s),
    }
  if (s.failed > 0 || s.waiting > 0)
    return {
      icon: PhWarning,
      card: "border-orange-700 bg-orange-900/20",
      text: "text-orange-300",
      title: "Up to date, with errors",
      detail: `${s.failed} failed, ${s.waiting} waiting to retry. ${lastRunText(s)}`,
    }
  return {
    icon: PhCheckCircle,
    card: "border-theme-success-fill bg-theme-success-tint/20",
    text: "text-theme-success",
    title: "Up to date",
    detail: lastRunText(s),
  }
})

function lastRunText(s: ExtractionStatus): string {
  return s.last_run_at
    ? `Worker last ran at ${formatTime(s.last_run_at)} (every 30 s and after each upload).`
    : "The worker has not run yet since the server started."
}

async function load() {
  loading.value = true
  try {
    status.value = await superadminApi.getExtractionStatus()
    error.value = null
  } catch {
    error.value = "Could not load the indexing status."
  } finally {
    loading.value = false
  }
}

async function retryFailed() {
  retrying.value = true
  try {
    const res = await superadminApi.retryFailedExtractions()
    retryNote.value = `${res.requeued} image${res.requeued === 1 ? "" : "s"} queued again.`
    await load()
  } catch {
    retryNote.value = "Could not queue the failed images."
  } finally {
    retrying.value = false
  }
}

onMounted(() => {
  load()
  timer = setInterval(() => {
    if (!document.hidden) load()
  }, REFRESH_MS)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>
