<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50 p-4"
      data-testid="bot-token-modal"
      @keydown.escape.prevent="emit('close')">
      <div
        class="bg-theme-bg-secondary rounded-lg p-6 w-full max-w-lg shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bot-token-title">
        <h2 id="bot-token-title" class="text-lg font-semibold text-theme-text-primary mb-1">
          Token for {{ botName }}
        </h2>
        <p class="text-sm text-theme-text-secondary mb-3">
          Copy it now: it won't be shown again. Anyone with this token can act as your bot, so keep
          it secret. If it leaks, make a new one.
        </p>
        <p
          class="mb-4 rounded-md px-3 py-2 bg-theme-bg-tertiary border border-theme-border font-mono text-xs text-theme-text-primary break-all select-all"
          data-testid="bot-token-value">
          {{ token }}
        </p>
        <div class="flex gap-3">
          <button
            ref="copyButton"
            type="button"
            class="orb-button orb-button-primary flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg transition-colors"
            data-testid="bot-token-copy"
            @click="copy">
            <PhCheck v-if="copied" class="w-4 h-4" />
            <PhCopy v-else class="w-4 h-4" />
            {{ copied ? "Copied" : "Copy token" }}
          </button>
          <button
            type="button"
            class="orb-button orb-button-secondary flex-1 px-4 py-2 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded-lg transition-colors"
            data-testid="bot-token-done"
            @click="emit('close')">
            Done
          </button>
        </div>
        <p v-if="copyError" class="mt-2 text-xs text-theme-danger">{{ copyError }}</p>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, ref, useTemplateRef } from "vue"
import { PhCheck, PhCopy } from "@phosphor-icons/vue"

/**
 * Shows a bot token once (docs/specs/BOTS.md §6). The token lives only in
 * the parent's memory while this is open; it is never stored.
 */
const props = defineProps<{ botName: string; token: string }>()
const emit = defineEmits<{ close: [] }>()

const copied = ref(false)
const copyError = ref("")
const copyButton = useTemplateRef<HTMLButtonElement>("copyButton")

async function copy() {
  copyError.value = ""
  try {
    await navigator.clipboard.writeText(props.token)
    copied.value = true
  } catch {
    copyError.value = "Couldn't copy. Select the token and copy it by hand."
  }
}

// Focus inside the dialog, so Escape reaches the handler above (which stops
// the settings overlay from closing too).
onMounted(() => copyButton.value?.focus())
</script>
