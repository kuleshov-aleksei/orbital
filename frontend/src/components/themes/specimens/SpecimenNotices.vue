<template>
  <!-- Left: a cover screen (app outdated). Right: the app with a toast. -->
  <div class="flex h-44 bg-theme-bg-primary text-[11px]">
    <div
      class="orb-cover flex w-1/2 flex-col items-center justify-center gap-1.5 border-r border-theme-border-subtle bg-theme-bg-primary p-2 text-center">
      <PhArrowClockwise class="h-5 w-5 text-theme-accent" />
      <p class="font-semibold text-theme-text-primary">Update needed</p>
      <p class="text-[10px] text-theme-text-muted">This version is too old.</p>
      <span
        class="orb-button orb-button-primary rounded-md bg-theme-accent px-2 py-1 text-theme-text-on-accent"
        >Update</span
      >
    </div>
    <div class="relative flex-1 p-2 text-[10px] text-theme-text-secondary">
      <p><span class="font-semibold text-theme-text-primary">Mira</span> See you at nine.</p>
      <div
        class="orb-toast absolute bottom-2 left-2 right-2 rounded-lg border border-theme-border bg-theme-bg-secondary p-2 shadow-lg">
        <p class="font-semibold text-theme-text-primary">Update ready</p>
        <p class="text-theme-text-muted">Restart to use it.</p>
        <span
          class="orb-button orb-button-primary mt-1 inline-block rounded-md bg-theme-accent px-2 py-0.5 text-theme-text-on-accent"
          >Restart</span
        >
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhArrowClockwise } from "@phosphor-icons/vue"
</script>
