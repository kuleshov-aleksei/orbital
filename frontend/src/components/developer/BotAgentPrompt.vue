<template>
  <section
    class="space-y-3 rounded-md border border-theme-border p-3"
    :aria-labelledby="`${uid}-title`"
    data-testid="bot-agent-prompt">
    <div>
      <h4 :id="`${uid}-title`" class="text-sm font-medium text-theme-text-primary">
        Build it with an AI agent
      </h4>
      <p class="mt-0.5 text-xs text-theme-text-muted">
        Copy this prompt into your coding agent. It points the agent at this server's bot docs and
        lists what {{ bot.name }} may do. It doesn't contain the token: give it to the bot through
        the <code class="font-mono">ORBITAL_BOT_TOKEN</code> environment variable, never to the
        agent.
      </p>
    </div>
    <div>
      <label :for="`${uid}-goal`" class="block text-xs font-medium text-theme-text-secondary mb-1">
        What should the bot do?
      </label>
      <textarea
        :id="`${uid}-goal`"
        v-model="goal"
        rows="3"
        maxlength="4000"
        class="w-full rounded-md border border-theme-border bg-theme-bg-tertiary px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:ring-2 focus:ring-theme-accent"
        placeholder="For example: /remind <minutes> <text> pings the user later; answers “help” when pinged."
        data-testid="bot-agent-goal" />
    </div>
    <details class="text-xs">
      <summary class="cursor-pointer select-none text-theme-text-secondary">
        Show the prompt
      </summary>
      <pre
        class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-theme-bg-tertiary p-3 font-mono text-[11px] text-theme-text-primary"
        data-testid="bot-agent-prompt-text"
        >{{ prompt }}</pre>
    </details>
    <div class="flex flex-wrap items-center gap-2">
      <SettingsButton variant="primary" data-testid="bot-agent-copy" @click="copy">
        <PhCheck v-if="copied" class="w-4 h-4" />
        <PhCopy v-else class="w-4 h-4" />
        {{ copied ? "Copied" : "Copy prompt" }}
      </SettingsButton>
      <SettingsButton variant="ghost" data-testid="bot-agent-docs" @click="openDocs">
        <PhArrowSquareOut class="w-4 h-4" />
        Open the docs
      </SettingsButton>
      <span v-if="copyError" class="text-xs text-theme-danger" role="alert">{{ copyError }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from "vue"
import { PhArrowSquareOut, PhCheck, PhCopy } from "@phosphor-icons/vue"
import type { Bot } from "@/types/bots"
import { BACKEND_BASE } from "@/services/api"
import { openExternal } from "@/services/platform"
import { botDocsUrl, buildBotAgentPrompt } from "@/services/botAgentPrompt"
import { appVersion } from "@/services/appVersion"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"

/** The copy-paste prompt for the owner's AI coding agent. */
const props = defineProps<{ bot: Bot }>()

const uid = useId()
const origin = BACKEND_BASE || window.location.origin
// Starts from the bot's description; edits stay in this panel only.
const goal = ref(props.bot.description)
const copied = ref(false)
const copyError = ref("")

const prompt = computed(() => buildBotAgentPrompt(props.bot, origin, goal.value, appVersion()))

watch(prompt, () => {
  copied.value = false
})

async function copy() {
  copyError.value = ""
  try {
    await navigator.clipboard.writeText(prompt.value)
    copied.value = true
  } catch {
    copyError.value = "Couldn't copy. Open “Show the prompt” and copy it by hand."
  }
}

function openDocs() {
  void openExternal(botDocsUrl(origin))
}
</script>
