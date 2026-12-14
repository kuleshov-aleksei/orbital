<template>
  <div data-testid="nickname-color-preview">
    <span class="block text-xs font-medium uppercase tracking-wide text-theme-text-muted mb-1"
      >Preview</span
    >
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
      <!-- Each tile sets the theme's --orb-* tokens, so it renders in that theme -->
      <div
        v-for="tile in tiles"
        :key="tile.id"
        class="rounded border px-3 py-2"
        :style="{
          ...tile.vars,
          backgroundColor: 'var(--orb-bg-secondary)',
          borderColor: 'var(--orb-border)',
        }">
        <div class="flex items-center justify-between gap-2 mb-1.5">
          <span class="text-[11px] truncate" :style="{ color: 'var(--orb-text-muted)' }">
            {{ tile.name }}
          </span>
          <PhWarning
            v-if="lowContrast[tile.id]"
            class="w-3.5 h-3.5 flex-shrink-0 text-theme-warning"
            :title="`Hard to read on ${tile.name}`" />
        </div>
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="w-6 h-6 rounded-full flex-shrink-0"
            :style="{ backgroundColor: 'var(--orb-bg-tertiary)' }"></span>
          <span class="text-sm font-medium truncate" :style="nameStyle">{{ nickname }}</span>
        </div>
        <!-- Offline users show the role colour dimmed (see UserCard) -->
        <div class="flex items-center gap-2 min-w-0 mt-1 opacity-60">
          <span
            class="w-6 h-6 rounded-full flex-shrink-0"
            :style="{ backgroundColor: 'var(--orb-bg-tertiary)' }"></span>
          <span class="text-sm font-medium truncate" :style="nameStyle">{{ nickname }}</span>
          <span class="text-[11px] flex-shrink-0" :style="{ color: 'var(--orb-text-muted)' }"
            >offline</span
          >
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhWarning } from "@phosphor-icons/vue"
import { BUILTIN_THEMES } from "@/services/theme/builtins"
import { resolveTokens, themeVariables } from "@/services/theme/resolve"
import { contrastRatio, parseRgba } from "@/services/theme/contrast"

const props = defineProps<{
  /** #rrggbb, or empty for the theme's default text colour */
  color: string
  nickname: string
}>()

const nameStyle = computed(() => ({ color: props.color || "var(--orb-text-primary)" }))

// Built-in themes; names sit on the secondary surface (sidebars, member list).
const tiles = BUILTIN_THEMES.map((b) => ({
  id: b.id,
  name: b.theme.name,
  vars: themeVariables(b.theme),
  background: parseRgba(resolveTokens(b.theme)["bg-secondary"]),
}))

// WCAG contrast below 3:1 (large/bold text minimum) gets a warning icon
const lowContrast = computed(() => {
  const out: Record<string, boolean> = {}
  const fg = props.color ? parseRgba(props.color) : null
  if (!fg) return out
  for (const tile of tiles) {
    if (tile.background) out[tile.id] = contrastRatio(fg, tile.background) < 3
  }
  return out
})
</script>
