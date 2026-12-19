<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50 p-4"
      data-testid="external-link-modal"
      @click.self="store.cancel()"
      @keydown.escape.prevent="store.cancel()">
      <form
        class="bg-theme-bg-secondary rounded-lg p-6 w-full max-w-md shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="external-link-title"
        @submit.prevent="store.confirm(remember)">
        <h2 id="external-link-title" class="text-lg font-semibold text-theme-text-primary mb-1">
          Leaving Orbital
        </h2>
        <p class="text-sm text-theme-text-secondary mb-3">
          This link goes to
          <strong class="text-theme-text-primary" data-testid="external-link-host">{{
            link.host
          }}</strong>. Only open it if you trust where it leads.
        </p>
        <p
          class="mb-3 rounded-md px-3 py-2 bg-theme-bg-tertiary border border-theme-border font-mono text-xs text-theme-text-primary break-all"
          data-testid="external-link-url">
          {{ link.url }}
        </p>
        <p
          v-if="labelDiffers"
          class="mb-3 text-xs text-theme-warning"
          data-testid="external-link-label-warning">
          The link text says “{{ link.label }}”, but it opens the address above.
        </p>
        <label
          class="flex items-center gap-2 mb-5 text-sm text-theme-text-primary cursor-pointer select-none">
          <input
            v-model="remember"
            type="checkbox"
            class="accent-theme-accent"
            data-testid="external-link-remember" />
          Always trust <span class="font-semibold">{{ domain }}</span> on this device
        </label>
        <div class="flex gap-3">
          <button
            type="button"
            class="orb-button orb-button-secondary flex-1 px-4 py-2 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded-lg transition-colors"
            data-testid="external-link-cancel"
            @click="store.cancel()">
            Cancel
          </button>
          <button
            ref="openButton"
            type="submit"
            class="orb-button orb-button-primary flex-1 px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg transition-colors"
            data-testid="external-link-open">
            Open link
          </button>
        </div>
      </form>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue"
import { useExternalLinkStore, type PendingExternalLink } from "@/stores/externalLink"

const store = useExternalLinkStore()
const remember = ref(false)
const openButton = useTemplateRef<HTMLButtonElement>("openButton")

// Mounted only while a link is pending (App.vue).
const link = computed<PendingExternalLink>(() => store.pending ?? { url: "", host: "" })
const domain = computed(() => store.pendingDomain())

/** A masked link whose text isn't simply its own address. */
const labelDiffers = computed(() => {
  const label = link.value.label?.trim()
  if (!label) return false
  const strip = (s: string) =>
    s
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/\/$/, "")
  return strip(label) !== strip(link.value.url)
})

onMounted(() => openButton.value?.focus())
</script>
