<template>
  <!-- A context menu, a profile popover and a tooltip over a pane. -->
  <div class="relative h-48 bg-theme-bg-primary text-[11px]">
    <div
      class="orb-menu absolute left-3 top-3 w-40 rounded-md border border-theme-border bg-theme-bg-elevated p-1 shadow-lg">
      <div
        class="orb-menu-item flex items-center gap-2 rounded px-2 py-1 text-theme-text-secondary">
        <PhPencilSimple class="h-3.5 w-3.5" /> Edit
      </div>
      <div
        class="orb-menu-item flex items-center gap-2 rounded bg-theme-bg-hover px-2 py-1 text-theme-text-primary"
        data-active>
        <PhCopy class="h-3.5 w-3.5" /> Copy text
      </div>
      <div
        class="orb-menu-item flex items-center gap-2 rounded px-2 py-1 text-theme-text-secondary"
        data-checked>
        <PhCheck class="h-3.5 w-3.5 text-theme-accent" /> Notifications
      </div>
      <div class="my-1 border-t border-theme-border-subtle" />
      <div
        class="orb-menu-item flex items-center gap-2 rounded px-2 py-1 text-theme-danger"
        data-danger>
        <PhTrash class="h-3.5 w-3.5" /> Delete
      </div>
    </div>
    <div
      class="orb-popover absolute right-3 top-3 w-32 overflow-hidden rounded-lg border border-theme-border bg-theme-bg-elevated shadow-lg">
      <div class="h-6 bg-theme-accent" />
      <div class="-mt-3 px-2 pb-2">
        <span
          class="block h-7 w-7 rounded-full border-2 border-theme-bg-elevated bg-theme-success-fill" />
        <p class="mt-0.5 font-semibold text-theme-text-primary">Mira</p>
        <p class="text-[10px] text-theme-text-muted">Playing a game</p>
      </div>
    </div>
    <div
      class="orb-tooltip absolute bottom-4 right-6 rounded-md border border-theme-border bg-theme-bg-secondary px-2 py-1 text-[10px] text-theme-text-secondary shadow-lg">
      Bitrate 64 kbps · 12 ms
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhCheck, PhCopy, PhPencilSimple, PhTrash } from "@phosphor-icons/vue"
</script>
