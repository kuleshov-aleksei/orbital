<template>
  <div
    class="fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-sm"
    style="top: calc(0.75rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))"
    data-testid="install-app-banner"
    role="dialog"
    aria-labelledby="install-app-title">
    <div
      class="orb-toast flex items-start gap-3 bg-theme-bg-secondary border border-theme-border rounded-lg shadow-xl px-4 py-3">
      <img src="/icons/icon-192.png" alt="" class="w-10 h-10 rounded-lg flex-shrink-0" />
      <div class="flex-1 min-w-0 space-y-2">
        <div>
          <p id="install-app-title" class="text-sm font-medium text-theme-text-primary">
            Install Orbital Lite
          </p>
          <p v-if="ios" class="text-xs text-theme-text-muted mt-0.5">
            Opens full screen and gets message notifications. Tap
            <PhExport class="inline w-3.5 h-3.5 align-text-bottom" aria-label="Share" />
            <span class="font-medium text-theme-text-secondary">Share</span>, then
            <span class="font-medium text-theme-text-secondary">Add to Home Screen</span>.
          </p>
          <p v-else-if="canInstall" class="text-xs text-theme-text-muted mt-0.5">
            Opens full screen from your home screen and gets message notifications.
          </p>
          <p v-else class="text-xs text-theme-text-muted mt-0.5">
            Open your browser's menu and choose
            <span class="font-medium text-theme-text-secondary">Install app</span> or
            <span class="font-medium text-theme-text-secondary">Add to Home screen</span>.
          </p>
        </div>
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="px-3 py-1.5 text-sm text-theme-text-secondary hover:text-theme-text-primary rounded-lg transition-colors"
            data-testid="install-app-later"
            @click="dismiss">
            Not now
          </button>
          <button
            v-if="!ios && canInstall"
            type="button"
            class="orb-button orb-button-primary px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent font-semibold rounded-lg transition-colors"
            data-testid="install-app-install"
            @click="install">
            Install
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhExport } from "@phosphor-icons/vue"
import { canInstall, isIOS, promptInstall, snoozeInstallSuggestion } from "@/services/pwa"

// Suggests installing the web app in a mobile browser tab (App.vue decides
// when, via shouldSuggestInstall). iOS has no install prompt, so it shows the
// Share → Add to Home Screen steps instead of a button.
const dismissed = defineModel<boolean>("dismissed", { default: false })
const ios = isIOS()

function dismiss() {
  snoozeInstallSuggestion()
  dismissed.value = true
}

async function install() {
  // Accepted or declined in the browser's own dialog: don't ask again here.
  await promptInstall()
  dismiss()
}
</script>
