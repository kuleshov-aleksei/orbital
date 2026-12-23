<template>
  <section
    class="space-y-2 rounded-lg border border-theme-border-subtle px-3 py-2.5"
    :aria-labelledby="`${uid}-title`"
    data-testid="theme-agent-prompt">
    <div>
      <h4 :id="`${uid}-title`" class="text-sm font-medium text-theme-text-primary">
        Make it with an AI agent
      </h4>
      <p class="mt-0.5 text-xs text-theme-text-muted">
        Copy this prompt into any AI agent that can see images, attach a screenshot of the look you
        want, and paste the CSS it returns into the field above.
      </p>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <SettingsButton data-testid="theme-agent-copy" @click="copy">
        <PhCheck v-if="copied" class="h-4 w-4" />
        <PhCopy v-else class="h-4 w-4" />
        {{ copied ? "Copied" : "Copy prompt" }}
      </SettingsButton>
      <span v-if="copyError" class="text-xs text-theme-danger" role="alert">{{ copyError }}</span>
    </div>
    <details class="text-xs">
      <summary class="cursor-pointer select-none text-theme-text-secondary">
        Show the prompt
      </summary>
      <pre
        class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-theme-bg-tertiary p-3 font-mono text-[11px] text-theme-text-primary"
        data-testid="theme-agent-prompt-text"
        >{{ prompt }}</pre>
    </details>
  </section>
</template>

<script setup lang="ts">
import { onUnmounted, ref, useId } from "vue"
import { PhCheck, PhCopy } from "@phosphor-icons/vue"
import { buildThemeAgentPrompt } from "@/services/theme/agentPrompt"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"

/** The copy-paste prompt that turns a screenshot into theme CSS. */
const uid = useId()
const prompt = buildThemeAgentPrompt()
const copied = ref(false)
const copyError = ref("")
let copiedTimer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  copyError.value = ""
  try {
    await navigator.clipboard.writeText(prompt)
  } catch {
    copyError.value = "Couldn't copy. Open “Show the prompt” and copy it by hand."
    return
  }
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 2000)
}

onUnmounted(() => clearTimeout(copiedTimer))
</script>
