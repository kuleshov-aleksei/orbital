<template>
  <div
    class="flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] leading-snug"
    :class="toneClass"
    :role="tone === 'info' ? undefined : 'alert'">
    <component :is="icon" class="mt-0.5 h-4 w-4 shrink-0" :class="iconClass" aria-hidden="true" />
    <div class="min-w-0 flex-1 text-theme-text-secondary">
      <p v-if="title" class="font-medium text-theme-text-primary">{{ title }}</p>
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhInfo, PhWarning, PhWarningOctagon } from "@phosphor-icons/vue"

const props = withDefaults(
  defineProps<{
    tone?: "info" | "warning" | "danger"
    title?: string
  }>(),
  { tone: "info", title: undefined },
)

const icon = computed(() =>
  props.tone === "danger" ? PhWarningOctagon : props.tone === "warning" ? PhWarning : PhInfo,
)

const toneClass = computed(() => {
  switch (props.tone) {
    case "danger":
      return "border-red-500/40 bg-red-500/10"
    case "warning":
      return "border-amber-500/40 bg-amber-500/10"
    default:
      return "border-theme-border bg-theme-bg-tertiary/60"
  }
})

const iconClass = computed(() => {
  switch (props.tone) {
    case "danger":
      return "text-red-400"
    case "warning":
      return "text-amber-400"
    default:
      return "text-theme-accent"
  }
})
</script>
