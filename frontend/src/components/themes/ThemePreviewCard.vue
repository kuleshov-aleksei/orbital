<template>
  <!-- Mini app in the theme's own tokens (inline --orb-* variables). -->
  <div
    class="relative flex h-20 overflow-hidden"
    :style="{
      ...vars,
      background: 'var(--orb-bg-primary)',
      backgroundImage: 'var(--orb-gradient-app)',
    }"
    aria-hidden="true">
    <div
      class="w-1/4"
      :style="{
        background: 'var(--orb-bg-secondary)',
        backgroundImage: 'var(--orb-gradient-sidebar)',
      }">
      <div class="m-1.5 h-1.5 rounded-full" :style="{ background: 'var(--orb-text-muted)' }" />
      <div
        class="mx-1.5 h-1.5 w-2/3 rounded-full"
        :style="{ background: 'var(--orb-bg-selected)' }" />
    </div>
    <div class="flex-1 space-y-1.5 p-2">
      <div class="h-2 w-3/4 rounded-full" :style="{ background: 'var(--orb-text-secondary)' }" />
      <div class="h-2 w-1/2 rounded-full" :style="{ background: 'var(--orb-text-muted)' }" />
      <div
        class="h-3 w-10 rounded"
        :style="{
          background: 'var(--orb-accent)',
          backgroundImage: 'var(--orb-gradient-accent)',
        }" />
    </div>
    <span
      v-if="hasCss"
      class="absolute bottom-1 right-1 rounded px-1 text-[9px] font-semibold uppercase"
      :style="{ background: 'var(--orb-bg-tertiary)', color: 'var(--orb-text-secondary)' }"
      >CSS</span
    >
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { themeVariables } from "@/services/theme/resolve"
import type { ThemeDefinition } from "@/services/theme/types"

const props = defineProps<{
  theme: ThemeDefinition
  /** Shows the CSS badge when the definition given has its CSS left out (gallery lists). */
  css?: boolean
}>()
const vars = computed(() => themeVariables(props.theme))
const hasCss = computed(() => props.css ?? !!props.theme.css)
</script>
