<template>
  <div class="space-y-4" data-testid="wrapped-admin">
    <div>
      <div class="flex items-center gap-2">
        <PhPlanet class="w-5 h-5 text-theme-text-link" />
        <h2 class="text-lg font-semibold text-theme-text-primary">Wrapped message</h2>
      </div>
      <p class="text-sm text-theme-text-muted mt-1">
        Your words on the last slide of Orbital Wrapped, the same for everyone. Changes show the
        next time someone opens it. Without a message the slide only says goodbye.
      </p>
    </div>

    <div
      v-if="error"
      class="rounded-lg border border-theme-danger-fill bg-theme-danger-tint/20 p-4 text-sm text-theme-danger"
      data-testid="wrapped-admin-error">
      {{ error }}
    </div>

    <form
      class="rounded-lg border border-theme-border-subtle bg-theme-bg-secondary p-4 space-y-3"
      @submit.prevent="submit(draft)">
      <label class="block text-sm text-theme-text-secondary">
        Message
        <textarea
          v-model="draft"
          rows="7"
          :disabled="loading"
          class="orb-input mt-1 w-full rounded bg-theme-bg-primary border border-theme-border-subtle px-3 py-2 text-theme-text-primary text-sm focus:outline-none focus:border-theme-accent"
          data-testid="wrapped-admin-message"></textarea>
      </label>
      <div class="flex items-center gap-2">
        <span
          class="flex-1 text-xs"
          :class="tooLong ? 'text-theme-danger' : 'text-theme-text-muted'"
          data-testid="wrapped-admin-count">
          {{ length }} / {{ MAX_LENGTH }}
        </span>
        <button
          type="button"
          class="orb-button orb-button-secondary px-4 py-2 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors disabled:opacity-50"
          :disabled="saving || !saved"
          data-testid="wrapped-admin-clear"
          @click="submit('')">
          Clear
        </button>
        <button
          type="submit"
          class="orb-button orb-button-primary px-4 py-2 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded transition-colors disabled:opacity-50"
          :disabled="loading || saving || tooLong || draft.trim() === saved"
          data-testid="wrapped-admin-save">
          {{ saving ? "Saving…" : "Save" }}
        </button>
      </div>
    </form>

    <div>
      <h3 class="mb-2 text-sm font-semibold text-theme-text-primary">Preview</h3>
      <!-- The real slide at 1280x720, scaled down. -->
      <div class="preview rounded-lg border border-theme-border" :style="PINNED_THEME_STYLE">
        <div class="stage bg-theme-bg-primary text-theme-text-primary font-sans">
          <SlideOutro :view="{ year: EDITION, outro_message: draft.trim() }" active />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { PhPlanet } from "@phosphor-icons/vue"
import SlideOutro from "@/components/wrapped/SlideOutro.vue"
import { PINNED_THEME_STYLE } from "@/components/wrapped/pinnedTheme"
import { apiService } from "@/services/api"
import { useWrappedStore } from "@/stores"

/** wrapped.MaxMessageRunes and wrapped.Year on the backend. */
const MAX_LENGTH = 1000
const EDITION = 2026

const wrapped = useWrappedStore()
const saved = ref("")
const draft = ref("")
const loading = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)

const length = computed(() => Array.from(draft.value.trim()).length)
const tooLong = computed(() => length.value > MAX_LENGTH)

function errorText(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback
  // apiRequest puts the raw response body in the message.
  try {
    return (JSON.parse(err.message) as { error?: string }).error || fallback
  } catch {
    return err.message || fallback
  }
}

async function load() {
  loading.value = true
  error.value = null
  try {
    saved.value = (await apiService.getWrappedMessage()).message
    draft.value = saved.value
  } catch (err) {
    error.value = errorText(err, "Failed to load the message")
  } finally {
    loading.value = false
  }
}

async function submit(message: string) {
  saving.value = true
  error.value = null
  try {
    saved.value = (await apiService.updateWrappedMessage(message)).message
    draft.value = saved.value
    void wrapped.load()
  } catch (err) {
    error.value = errorText(err, "Failed to save the message")
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.preview {
  width: 640px;
  max-width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
}
.stage {
  container-type: size;
  width: 1280px;
  height: 720px;
  transform: scale(0.5);
  transform-origin: 0 0;
}
</style>
