<template>
  <!-- Long-press on Send (mobile): other ways to send the draft. A popover over
       the Send button; pointerdown is prevented on the items so the textarea
       keeps focus and the soft keyboard stays up. -->
  <div
    ref="root"
    class="orb-menu send-menu absolute bottom-full right-0 mb-2 z-30 w-64 rounded-lg border border-theme-border bg-theme-bg-secondary p-1 shadow-xl"
    role="menu"
    aria-label="Send options"
    data-testid="composer-send-menu">
    <button
      v-for="item in items"
      :key="item.key"
      type="button"
      role="menuitem"
      class="orb-menu-item w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-left text-[15px] text-theme-text-primary active:bg-theme-bg-hover hover:bg-theme-bg-hover disabled:opacity-50"
      :disabled="item.disabled"
      :data-testid="item.testid"
      @pointerdown.prevent
      @mousedown.prevent
      @click="emit('select', item.key)">
      <component :is="item.icon" class="w-5 h-5 flex-shrink-0 text-theme-text-secondary" />
      <span class="min-w-0">
        <span class="block">{{ item.label }}</span>
        <span v-if="item.hint" class="block text-xs text-theme-text-muted">{{ item.hint }}</span>
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, type Component } from "vue"
import { pushBackHandler } from "@/services/backButton"

export interface SendMenuItem {
  key: string
  label: string
  hint?: string
  icon: Component
  disabled?: boolean
  testid: string
}

defineProps<{ items: SendMenuItem[] }>()
const emit = defineEmits<{ select: [key: string]; close: [] }>()

const root = useTemplateRef<HTMLDivElement>("root")

// A touch anywhere else closes the menu; so do Android back and Escape.
function onPointerdown(e: PointerEvent) {
  if (!root.value?.contains(e.target as Node)) emit("close")
}
function onKeydown(e: KeyboardEvent) {
  if (e.key !== "Escape") return
  e.preventDefault()
  e.stopPropagation()
  emit("close")
}

let stopBack: (() => void) | null = null
onMounted(() => {
  document.addEventListener("pointerdown", onPointerdown, true)
  document.addEventListener("keydown", onKeydown, true)
  stopBack = pushBackHandler(() => emit("close"))
})
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onPointerdown, true)
  document.removeEventListener("keydown", onKeydown, true)
  stopBack?.()
})
</script>

<style scoped>
.send-menu {
  animation: send-menu-in 0.12s ease-out;
}
@keyframes send-menu-in {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .send-menu {
    animation: none;
  }
}
</style>
