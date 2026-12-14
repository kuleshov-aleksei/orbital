<template>
  <div class="flex items-center gap-2">
    <label
      class="relative h-8 w-8 shrink-0 cursor-pointer overflow-hidden rounded-md border border-theme-border"
      :title="`Pick ${label ?? 'a color'}`">
      <span
        class="absolute inset-0"
        :style="{ background: modelValue || placeholder || 'transparent' }" />
      <input
        type="color"
        class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        :value="pickerValue"
        :aria-label="label ? `${label}: color picker` : 'Color picker'"
        @input="onPick(($event.target as HTMLInputElement).value)" />
    </label>
    <input
      :id="id"
      type="text"
      spellcheck="false"
      autocomplete="off"
      class="orb-input h-8 w-44 rounded-md border bg-theme-bg-input px-2 font-mono text-xs text-theme-text-primary focus:outline-none"
      :class="
        invalid ? 'border-theme-danger-fill' : 'border-theme-border focus:border-theme-accent'
      "
      :placeholder="placeholder"
      :value="text"
      :aria-label="label"
      :aria-labelledby="labelledby"
      :aria-invalid="invalid || undefined"
      @input="onText(($event.target as HTMLInputElement).value)"
      @blur="text = modelValue ?? ''" />
    <button
      v-if="modelValue"
      type="button"
      class="rounded-md p-1.5 text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
      :title="resetLabel"
      :aria-label="resetLabel"
      @click="emit('update:modelValue', undefined)">
      <PhArrowCounterClockwise class="h-4 w-4" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { PhArrowCounterClockwise } from "@phosphor-icons/vue"
import { isColor } from "@/services/theme/parse"
import { toRgba } from "@/services/theme/contrast"

/**
 * A theme color: swatch with the native picker plus a text field that takes
 * any CSS color the theme format allows (hex, rgb(), hsl(), oklch()…).
 * Empty means "not set": the placeholder shows the value it falls back to.
 */
const props = defineProps<{
  modelValue: string | undefined
  /** What applies when unset (derived or default). */
  placeholder?: string
  label?: string
  labelledby?: string
  id?: string
}>()
const emit = defineEmits<{ "update:modelValue": [value: string | undefined] }>()

const text = ref(props.modelValue ?? "")
watch(
  () => props.modelValue,
  (v) => {
    if (v !== text.value) text.value = v ?? ""
  },
)
const invalid = computed(() => text.value.trim() !== "" && !isColor(text.value))
const resetLabel = computed(() => `Reset ${props.label ?? "color"}`)

const pickerValue = computed(() => {
  const rgba = toRgba(props.modelValue || props.placeholder || "#000000")
  if (!rgba) return "#000000"
  return `#${rgba
    .slice(0, 3)
    .map((n) => Math.round(n).toString(16).padStart(2, "0"))
    .join("")}`
})

function onText(value: string) {
  text.value = value
  const v = value.trim()
  if (v === "") emit("update:modelValue", undefined)
  else if (isColor(v)) emit("update:modelValue", v)
}

function onPick(hex: string) {
  text.value = hex
  emit("update:modelValue", hex)
}
</script>
