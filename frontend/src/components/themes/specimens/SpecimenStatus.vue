<template>
  <!-- Each status: text and icon on its soft background, then its button and
       the button hovered. Written out per status so the classes stay literal
       (Tailwind and theme.test.ts read them from this file). -->
  <div class="space-y-1.5 bg-theme-bg-primary p-3 text-[11px]">
    <div class="flex items-center gap-1.5">
      <div
        class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-theme-danger-fill/40 bg-theme-danger-tint/50 px-2 py-1 text-theme-danger">
        <PhWarningOctagon class="h-3.5 w-3.5 shrink-0" /> Couldn't connect
      </div>
      <span
        class="orb-button orb-button-danger rounded-md bg-theme-danger-fill px-2 py-1 text-theme-text-on-fill"
        >Leave</span
      >
      <span class="rounded-md bg-theme-danger-fill-hover px-2 py-1 text-theme-text-on-fill"
        >Hover</span
      >
    </div>
    <div class="flex items-center gap-1.5">
      <div
        class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-theme-success-fill/40 bg-theme-success-tint/50 px-2 py-1 text-theme-success">
        <PhCheckCircle class="h-3.5 w-3.5 shrink-0" /> Saved
      </div>
      <span class="rounded-md bg-theme-success-fill px-2 py-1 text-theme-text-on-fill">Join</span>
      <span class="rounded-md bg-theme-success-fill-hover px-2 py-1 text-theme-text-on-fill"
        >Hover</span
      >
    </div>
    <div class="flex items-center gap-1.5">
      <div
        class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-theme-warning-fill/40 bg-theme-warning-tint/50 px-2 py-1 text-theme-warning">
        <PhWarning class="h-3.5 w-3.5 shrink-0" /> Mic is quiet
      </div>
      <span
        class="orb-button orb-button-warning rounded-md bg-theme-warning-fill px-2 py-1 text-theme-text-on-fill"
        >Stop</span
      >
      <span class="rounded-md bg-theme-warning-fill-hover px-2 py-1 text-theme-text-on-fill"
        >Hover</span
      >
    </div>
    <div class="flex items-center gap-1.5">
      <div
        class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-theme-info-fill/40 bg-theme-info-tint/50 px-2 py-1 text-theme-info">
        <PhInfo class="h-3.5 w-3.5 shrink-0" /> Update ready
      </div>
      <span class="rounded-md bg-theme-info-fill px-2 py-1 text-theme-text-on-fill">Restart</span>
      <span class="rounded-md bg-theme-info-fill-hover px-2 py-1 text-theme-text-on-fill"
        >Hover</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhCheckCircle, PhInfo, PhWarning, PhWarningOctagon } from "@phosphor-icons/vue"
</script>
