<template>
  <div
    role="radiogroup"
    :aria-label="label"
    :class="columns === 2 ? 'grid grid-cols-1 gap-2 sm:grid-cols-2' : 'space-y-2'">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="modelValue === option.value"
      :disabled="disabled"
      :data-testid="testIdPrefix ? `${testIdPrefix}${option.value || 'auto'}` : undefined"
      class="flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors duration-150 disabled:cursor-wait"
      :class="
        modelValue === option.value
          ? 'border-theme-accent bg-theme-accent/10'
          : 'border-theme-border hover:bg-theme-bg-hover'
      "
      @click="emit('update:modelValue', option.value)">
      <slot name="leading" :option="option" :selected="modelValue === option.value" />
      <div class="min-w-0 flex-1">
        <slot name="label" :option="option">
          <div class="truncate text-sm font-medium text-theme-text-primary">{{ option.label }}</div>
        </slot>
        <div
          v-if="option.description"
          class="mt-0.5 break-words text-xs leading-snug text-theme-text-muted">
          {{ option.description }}
        </div>
      </div>
      <span
        class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors"
        :class="
          modelValue === option.value
            ? 'border-theme-accent bg-theme-accent'
            : 'border-theme-text-muted/60'
        "
        aria-hidden="true">
        <PhCheck
          v-if="modelValue === option.value"
          class="h-3 w-3 text-theme-text-on-accent"
          weight="bold" />
      </span>
    </button>
  </div>
</template>

<script setup lang="ts" generic="T extends { value: string; label: string; description?: string }">
import { PhCheck } from "@phosphor-icons/vue"

/** Selectable cards (themes, name color, badge). The check uses the on-accent color for contrast. */
defineProps<{
  modelValue: string
  options: T[]
  label: string
  disabled?: boolean
  columns?: 1 | 2
  /** Adds data-testid="<prefix><value|auto>" to each option. */
  testIdPrefix?: string
}>()

const emit = defineEmits<{ "update:modelValue": [value: string] }>()
</script>
