<template>
  <!-- Buttons, fields and switches: the real settings components where they
       stand alone; hovered and focused states drawn statically. -->
  <div class="space-y-2.5 bg-theme-bg-secondary p-3 text-[11px]">
    <div class="flex flex-wrap items-center gap-1.5">
      <SettingsButton variant="primary">Save</SettingsButton>
      <span
        class="orb-button orb-button-primary inline-flex h-9 items-center rounded-lg bg-theme-accent-hover px-4 text-sm font-medium text-theme-text-on-accent"
        >Hovered</span
      >
      <SettingsButton>Cancel</SettingsButton>
      <SettingsButton variant="ghost">Skip</SettingsButton>
    </div>
    <div class="flex flex-wrap items-center gap-1.5">
      <SettingsButton variant="danger">Delete</SettingsButton>
      <SettingsButton variant="danger-outline">Remove</SettingsButton>
      <span
        class="orb-button orb-button-warning inline-flex h-9 items-center rounded-lg bg-theme-warning-fill px-4 text-sm font-medium text-theme-text-on-fill"
        >Stop watching</span
      >
    </div>
    <div class="flex items-center gap-1.5">
      <span
        class="orb-input flex h-8 min-w-0 flex-1 items-center rounded-lg border border-theme-border bg-theme-bg-input px-2.5 text-theme-text-faint"
        >Placeholder</span
      >
      <span
        class="orb-input flex h-8 min-w-0 flex-1 items-center rounded-lg border border-theme-focus bg-theme-bg-input px-2.5 text-theme-text-primary ring-2 ring-theme-focus"
        >Focused</span
      >
    </div>
    <div class="flex flex-wrap items-center gap-2.5">
      <ToggleSwitch :model-value="true" label="On" />
      <ToggleSwitch :model-value="false" label="Off" />
      <span class="rounded bg-theme-bg-strong px-1.5 py-0.5 font-medium text-theme-text-primary"
        >Badge</span
      >
      <span class="h-1.5 w-16 rounded-full bg-theme-bg-strong">
        <span class="block h-full w-2/3 rounded-full bg-theme-accent" />
      </span>
      <span
        class="rounded-md border border-theme-border-strong px-1.5 py-0.5 text-theme-text-secondary"
        >Outline</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"
import ToggleSwitch from "@/components/settings/ui/ToggleSwitch.vue"
</script>
