<template>
  <!-- The settings window. `.orb-settings` draws the theme's background as a
       fixed layer, so the root uses a stand-in. -->
  <div class="specimen-settings flex h-44 bg-theme-bg-primary text-[11px]">
    <div class="w-[32%] space-y-0.5 bg-theme-bg-secondary p-1.5">
      <div class="flex items-center gap-1 rounded px-1.5 py-1 text-theme-text-secondary">
        <PhUser class="h-3.5 w-3.5" /> Account
      </div>
      <div
        class="flex items-center gap-1 rounded bg-theme-bg-selected px-1.5 py-1 text-theme-text-primary">
        <PhPaintBrush class="h-3.5 w-3.5" /> Appearance
      </div>
      <div class="flex items-center gap-1 rounded px-1.5 py-1 text-theme-text-secondary">
        <PhMicrophone class="h-3.5 w-3.5" /> Voice
      </div>
    </div>
    <div class="min-w-0 flex-1 space-y-2 p-3">
      <h3 class="text-xs font-semibold text-theme-text-primary">Appearance</h3>
      <div class="flex items-center justify-between gap-2">
        <span>
          <span class="block text-theme-text-primary">Compact mode</span>
          <span class="block text-[10px] text-theme-text-muted">Smaller messages</span>
        </span>
        <ToggleSwitch :model-value="true" label="Compact mode" />
      </div>
      <div class="flex items-center justify-between gap-2">
        <span class="text-theme-text-primary">Font size</span>
        <span
          class="orb-input rounded-md border border-theme-border bg-theme-bg-input px-2 py-0.5 text-theme-text-primary"
          >Medium</span
        >
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhMicrophone, PhPaintBrush, PhUser } from "@phosphor-icons/vue"
import ToggleSwitch from "@/components/settings/ui/ToggleSwitch.vue"
</script>
