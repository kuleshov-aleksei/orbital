<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="label"
    :aria-labelledby="labelledby"
    :disabled="disabled"
    class="orb-switch relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent focus-visible:ring-offset-2 focus-visible:ring-offset-theme-bg-primary disabled:cursor-not-allowed disabled:opacity-50"
    :class="modelValue ? 'bg-theme-accent' : 'bg-theme-bg-hover'"
    :data-checked="modelValue || undefined"
    @click="emit('update:modelValue', !modelValue)">
    <span
      class="inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-150 ease-out motion-reduce:transition-none"
      :class="modelValue ? 'translate-x-[22px]' : 'translate-x-0.5'">
      <PhCheck v-if="modelValue" class="h-3 w-3 text-theme-accent" weight="bold" />
      <PhX v-else class="h-3 w-3 text-theme-text-muted" weight="bold" />
    </span>
  </button>
</template>

<script setup lang="ts">
import { PhCheck, PhX } from "@phosphor-icons/vue"

/** The one on/off switch for settings: role="switch", 44×24, accent when on. */
defineProps<{
  modelValue: boolean
  /** Accessible name when there is no visible label to point at. */
  label?: string
  /** Id of the visible label (SettingRow passes its own). */
  labelledby?: string
  disabled?: boolean
}>()

const emit = defineEmits<{ "update:modelValue": [value: boolean] }>()
</script>
