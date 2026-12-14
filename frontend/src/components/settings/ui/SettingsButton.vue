<template>
  <button
    :type="type"
    class="orb-button inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent disabled:cursor-not-allowed disabled:opacity-50"
    :class="[variantClass, block ? 'w-full' : '']">
    <slot />
  </button>
</template>

<script setup lang="ts">
import { computed } from "vue"

/** Settings button. `danger` is for destructive actions; `danger-outline` arms them. */
const props = withDefaults(
  defineProps<{
    variant?: "primary" | "secondary" | "danger" | "danger-outline" | "ghost"
    type?: "button" | "submit"
    block?: boolean
  }>(),
  { variant: "secondary", type: "button", block: false },
)

const variantClass = computed(() => {
  switch (props.variant) {
    case "primary":
      return "orb-button-primary bg-theme-accent text-theme-text-on-accent hover:bg-theme-accent-hover"
    case "danger":
      return "orb-button-danger bg-theme-danger-fill text-theme-text-on-fill hover:bg-theme-danger-fill-hover"
    case "danger-outline":
      return "orb-button-danger-outline border border-theme-danger-fill/50 text-theme-danger hover:bg-theme-danger-fill hover:text-theme-text-on-fill hover:border-theme-danger-fill"
    case "ghost":
      return "orb-button-ghost text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary"
    default:
      return "orb-button-secondary border border-theme-border bg-theme-bg-tertiary text-theme-text-primary hover:bg-theme-bg-hover"
  }
})
</script>
