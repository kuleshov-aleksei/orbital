<template>
  <div
    class="flex rounded overflow-hidden border border-theme-border flex-shrink-0"
    :class="{ 'w-full': size === 'lg' }"
    role="radiogroup"
    :aria-label="label">
    <button
      v-for="state in visibleStates"
      :key="state.value"
      type="button"
      role="radio"
      :aria-checked="modelValue === state.value"
      :title="state.title"
      :data-testid="`${testidPrefix}-${state.value}`"
      class="font-semibold transition-colors"
      :class="[
        size === 'lg' ? 'flex-1 h-11 text-base' : 'w-9 h-8 text-sm',
        modelValue === state.value
          ? state.activeClass
          : 'bg-theme-bg-primary text-theme-text-faint hover:bg-theme-bg-tertiary',
      ]"
      :disabled="disabled"
      @click="$emit('update:modelValue', state.value)">
      {{ state.symbol }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"

export type TriState = "deny" | "inherit" | "allow"

interface Props {
  modelValue: TriState
  label: string
  testidPrefix: string
  disabled?: boolean
  /** Hide "inherit" (used by @everyone, which has nothing below it to inherit from). */
  twoState?: boolean
  /** "lg": full-width, touch-sized buttons (mobile). */
  size?: "md" | "lg"
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  twoState: false,
  size: "md",
})
defineEmits<{ "update:modelValue": [value: TriState] }>()

const states: Array<{ value: TriState; symbol: string; title: string; activeClass: string }> = [
  {
    value: "deny",
    symbol: "✕",
    title: "Deny",
    activeClass: "bg-theme-danger-fill text-theme-text-on-fill",
  },
  {
    value: "inherit",
    symbol: "/",
    title: "Inherit",
    activeClass: "bg-theme-bg-hover text-theme-text-primary",
  },
  {
    value: "allow",
    symbol: "✓",
    title: "Allow",
    activeClass: "bg-theme-success-fill text-theme-text-on-fill",
  },
]

const visibleStates = computed(() =>
  props.twoState ? states.filter((s) => s.value !== "inherit") : states,
)
</script>
