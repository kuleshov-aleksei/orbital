<template>
  <div class="relative">
    <select
      :id="id"
      :value="modelValue"
      :aria-labelledby="labelledby"
      :aria-label="label"
      :disabled="disabled"
      class="orb-input h-10 w-full cursor-pointer appearance-none truncate rounded-lg border border-theme-border bg-theme-bg-tertiary pl-3 pr-9 text-sm text-theme-text-primary transition-colors hover:border-theme-text-muted focus:border-theme-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value)">
      <option
        v-for="option in options"
        :key="option.value"
        :value="option.value"
        :disabled="option.disabled">
        {{ option.label }}
      </option>
    </select>
    <PhCaretDown
      class="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-theme-text-muted"
      aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { PhCaretDown } from "@phosphor-icons/vue"
import type { SelectOption } from "./types"

defineProps<{
  modelValue: string
  options: SelectOption[]
  id?: string
  labelledby?: string
  label?: string
  disabled?: boolean
}>()

const emit = defineEmits<{ "update:modelValue": [value: string] }>()
</script>
