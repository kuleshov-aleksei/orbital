<template>
  <!-- Shows where a setting is used while hovered or focused; a tap does the
       same on touch screens (the card goes when focus leaves). -->
  <button
    type="button"
    :class="
      $slots.default
        ? 'rounded text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-focus'
        : 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-focus'
    "
    :aria-label="$slots.default ? undefined : `Show where ${label} is used`"
    :title="$slots.default ? undefined : 'Show where this is used'"
    :aria-describedby="active ? describedby : undefined"
    :data-active="active || undefined"
    @pointerenter="onPointer($event, true)"
    @pointerleave="onPointer($event, false)"
    @focus="show"
    @blur="emit('hide')"
    @click="show"
    @keydown.esc="onEscape">
    <slot><PhCrosshair class="h-4 w-4" /></slot>
  </button>
</template>

<script setup lang="ts">
import { PhCrosshair } from "@phosphor-icons/vue"

defineProps<{
  /** What it locates, for the accessible name ("Show where Accent is used"). */
  label: string
  /** This button's card is showing. */
  active?: boolean
  /** The card's id while it shows. */
  describedby?: string
}>()

const emit = defineEmits<{ show: [anchor: HTMLElement]; hide: [] }>()

function show(e: Event) {
  emit("show", e.currentTarget as HTMLElement)
}

// Touch fires enter and leave around every tap; click and blur handle it.
function onPointer(e: PointerEvent, entering: boolean) {
  if (e.pointerType !== "mouse") return
  if (entering) show(e)
  else emit("hide")
}

function onEscape(e: KeyboardEvent) {
  // Escape closes the card first, and only then the editor.
  if (!(e.currentTarget as HTMLElement).dataset.active) return
  e.preventDefault()
  e.stopPropagation()
  emit("hide")
}
</script>
