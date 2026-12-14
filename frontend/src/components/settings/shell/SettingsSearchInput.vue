<template>
  <div class="relative">
    <PhMagnifyingGlass
      class="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-theme-text-muted"
      aria-hidden="true" />
    <input
      ref="input"
      :value="modelValue"
      type="search"
      placeholder="Search settings"
      aria-label="Search settings"
      enterkeyhint="search"
      autocomplete="off"
      spellcheck="false"
      data-testid="settings-search"
      class="orb-input w-full rounded-md border border-transparent bg-theme-bg-tertiary pl-8 pr-8 text-sm text-theme-text-primary placeholder:text-theme-text-muted focus:border-theme-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      :class="size === 'lg' ? 'h-11' : 'h-8'"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
      @keydown.esc="onEscape"
      @keydown.enter.prevent="emit('submit')" />
    <button
      v-if="modelValue"
      type="button"
      class="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-theme-text-muted hover:text-theme-text-primary"
      aria-label="Clear search"
      @click="clear">
      <PhX class="h-3.5 w-3.5" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { useTemplateRef } from "vue"
import { PhMagnifyingGlass, PhX } from "@phosphor-icons/vue"

const props = withDefaults(defineProps<{ modelValue: string; size?: "sm" | "lg" }>(), {
  size: "sm",
})
const emit = defineEmits<{ "update:modelValue": [value: string]; submit: [] }>()

const input = useTemplateRef<HTMLInputElement>("input")

function clear() {
  emit("update:modelValue", "")
  input.value?.focus()
}

/** First Escape clears the query; with nothing typed it closes settings as usual. */
function onEscape(event: KeyboardEvent) {
  if (!props.modelValue) return
  event.preventDefault()
  emit("update:modelValue", "")
}

defineExpose({ focus: () => input.value?.focus() })
</script>
