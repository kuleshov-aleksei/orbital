<template>
  <!-- Data saver (composables/useDataSaver.ts): stands in for media that has
       not been loaded. Interactive: any activation loads it; otherwise the
       parent (e.g. a tile that is already a button) handles the click. -->
  <div
    class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-theme-bg-tertiary text-theme-text-muted transition-colors"
    :class="
      interactive
        ? 'cursor-pointer hover:text-theme-text-primary hover:bg-theme-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-accent'
        : 'pointer-events-none'
    "
    :role="interactive ? 'button' : undefined"
    :tabindex="interactive ? 0 : undefined"
    :aria-label="interactive ? `Load ${what}` : undefined"
    :title="compact ? `Load ${what}` : undefined"
    data-testid="media-hold"
    @click.stop.prevent="interactive && $emit('load')"
    @keydown.enter.prevent.stop="interactive && $emit('load')"
    @keydown.space.prevent.stop="interactive && $emit('load')">
    <component :is="icon" :class="compact ? 'h-5 w-5' : 'h-7 w-7'" />
    <template v-if="!compact">
      <span class="text-xs font-semibold select-none">Tap to load</span>
      <span v-if="size" class="text-[11px] select-none">{{ formatBytes(size) }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhFilmSlate, PhGif, PhImage } from "@phosphor-icons/vue"
import { formatBytes } from "@/utils/formatBytes"

const props = withDefaults(
  defineProps<{
    kind?: "image" | "video" | "gif"
    /** File size in bytes, when known. */
    size?: number
    interactive?: boolean
    /** Icon only, for small thumbnails. */
    compact?: boolean
  }>(),
  { kind: "image", size: 0, interactive: true, compact: false },
)
defineEmits<{ load: [] }>()

const icon = computed(() =>
  props.kind === "video" ? PhFilmSlate : props.kind === "gif" ? PhGif : PhImage,
)
const what = computed(() => props.kind)
</script>
