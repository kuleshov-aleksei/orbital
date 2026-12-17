<template>
  <!-- Drawn in the Default theme's colors so the new theme cannot make it
       unreadable; hiding it with CSS only means the theme is undone. -->
  <div
    class="fixed left-1/2 top-4 -translate-x-1/2 z-[200] w-[calc(100%-2rem)] max-w-md"
    :style="defaultVars"
    data-testid="theme-keep-dialog"
    role="alertdialog"
    aria-labelledby="theme-keep-title"
    aria-describedby="theme-keep-desc">
    <div
      class="orb-toast rounded-lg border border-theme-border bg-theme-bg-secondary px-4 py-3 shadow-2xl"
      style="font-family: var(--orb-font-sans)">
      <p id="theme-keep-title" class="text-sm font-semibold text-theme-text-primary">
        Keep this theme?
      </p>
      <p id="theme-keep-desc" class="mt-0.5 text-sm text-theme-text-muted">
        It has custom CSS. Going back in {{ secondsLeft }} s.
        <span class="block text-xs mt-1">Ctrl+Shift+Alt+X resets to Default at any time.</span>
      </p>
      <div class="mt-3 flex justify-end gap-2">
        <button
          type="button"
          class="rounded-lg px-3 py-1.5 text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary"
          data-testid="theme-keep-revert"
          @click="themeStore.revertPending()">
          Go back
        </button>
        <button
          ref="keepButton"
          type="button"
          class="rounded-lg bg-theme-accent px-3 py-1.5 text-sm font-semibold text-theme-text-on-accent hover:bg-theme-accent-hover"
          data-testid="theme-keep-confirm"
          @click="themeStore.keepPending()">
          Keep
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from "vue"
import { useThemeStore } from "@/stores/theme"
import { DEFAULT_BUILTIN } from "@/services/theme/builtins"
import { themeVariables } from "@/services/theme/resolve"

const themeStore = useThemeStore()
const defaultVars = themeVariables(DEFAULT_BUILTIN.theme)
const keepButton = useTemplateRef<HTMLButtonElement>("keepButton")

const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | null = null
const secondsLeft = computed(() =>
  Math.max(0, Math.ceil(((themeStore.pendingKeep?.deadline ?? now.value) - now.value) / 1000)),
)

onMounted(() => {
  tick = setInterval(() => (now.value = Date.now()), 250)
  keepButton.value?.focus()
})
onUnmounted(() => {
  if (tick) clearInterval(tick)
})
</script>
