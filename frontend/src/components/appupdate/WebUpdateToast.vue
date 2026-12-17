<template>
  <div
    class="fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-sm"
    style="bottom: calc(1rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))"
    data-testid="web-update-toast"
    role="status">
    <div
      class="orb-toast flex items-center gap-3 bg-theme-bg-secondary border border-theme-border rounded-lg shadow-xl px-4 py-3">
      <p class="flex-1 text-sm text-theme-text-primary">
        A new version of Orbital is ready.
        <span class="text-theme-text-muted">Reload to update.</span>
      </p>
      <button
        type="button"
        class="px-3 py-1.5 text-sm text-theme-text-secondary hover:text-theme-text-primary rounded-lg transition-colors"
        data-testid="web-update-later"
        @click="dismissed = true">
        Later
      </button>
      <button
        type="button"
        class="orb-button orb-button-primary px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent font-semibold rounded-lg transition-colors"
        data-testid="web-update-reload"
        @click="applyUpdate()">
        Reload
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { applyUpdate } from "@/services/pwa"

// The service worker installed a newer build (services/pwa.ts). Shown only
// outside calls, since a reload ends one; "Later" hides it until the next
// start, which picks the new version up anyway once every tab is closed.
const dismissed = defineModel<boolean>("dismissed", { default: false })
</script>
