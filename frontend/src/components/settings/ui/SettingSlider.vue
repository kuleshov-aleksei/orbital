<template>
  <div class="flex items-center gap-3" :class="{ 'opacity-50': disabled }">
    <input
      :id="id"
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="modelValue"
      :disabled="disabled"
      :aria-labelledby="labelledby"
      :aria-label="label"
      :aria-valuetext="display"
      class="h-2 flex-1 cursor-pointer accent-theme-accent disabled:cursor-not-allowed"
      @input="emit('update:modelValue', Number(($event.target as HTMLInputElement).value))"
      @change="emit('commit', Number(($event.target as HTMLInputElement).value))" />
    <span class="w-11 text-right text-sm tabular-nums text-theme-text-secondary">
      {{ display }}
    </span>
    <span class="w-7">
      <button
        v-if="showReset"
        type="button"
        class="rounded-md p-1.5 text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
        :title="`Reset to ${format(defaultValue!)}`"
        :aria-label="`Reset to ${format(defaultValue!)}`"
        :disabled="disabled"
        @click="reset">
        <PhArrowCounterClockwise class="h-4 w-4" />
      </button>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhArrowCounterClockwise } from "@phosphor-icons/vue"

/** Range input with the current value and a ↺ reset shown only when it differs from the default. */
const props = withDefaults(
  defineProps<{
    modelValue: number
    min?: number
    max?: number
    step?: number
    defaultValue?: number
    /** Display formatter; defaults to a 0–100 percentage. */
    format?: (value: number) => string
    id?: string
    labelledby?: string
    label?: string
    disabled?: boolean
  }>(),
  {
    min: 0,
    max: 100,
    step: 1,
    defaultValue: undefined,
    format: (v: number) => `${Math.round(v)}%`,
    id: undefined,
    labelledby: undefined,
    label: undefined,
  },
)

const emit = defineEmits<{
  "update:modelValue": [value: number]
  /** Fired when the user releases the thumb or presses reset (for previews). */
  commit: [value: number]
}>()

const display = computed(() => props.format(props.modelValue))
const showReset = computed(
  () => props.defaultValue !== undefined && Math.abs(props.modelValue - props.defaultValue) > 1e-6,
)

function reset() {
  if (props.defaultValue === undefined) return
  emit("update:modelValue", props.defaultValue)
  emit("commit", props.defaultValue)
}
</script>
