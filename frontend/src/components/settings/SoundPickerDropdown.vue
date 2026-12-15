<template>
  <div
    ref="root"
    class="orb-menu absolute left-0 top-full mt-1 w-64 bg-theme-bg-secondary border border-theme-border rounded-lg shadow-lg z-50 flex flex-col"
    data-testid="sound-picker"
    @keydown.esc.stop="$emit('close')">
    <div class="p-2 border-b border-theme-border">
      <div class="relative">
        <PhMagnifyingGlass
          class="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-theme-text-muted pointer-events-none" />
        <input
          ref="input"
          v-model="query"
          type="text"
          placeholder="Search sounds"
          class="orb-input w-full pl-7 pr-2 py-1.5 text-sm bg-theme-bg-tertiary border border-theme-border rounded focus:outline-none focus:border-theme-accent text-theme-text-primary"
          @keydown.enter.prevent="pickFirst" />
      </div>
    </div>
    <div class="p-1 max-h-60 overflow-y-auto">
      <div
        v-if="soundboardStore.isLoading && !soundboardStore.isLoaded"
        class="py-4 text-center text-sm text-theme-text-muted">
        Loading…
      </div>
      <div v-else-if="soundboardStore.error" class="py-4 text-center text-sm text-theme-danger">
        {{ soundboardStore.error }}
      </div>
      <div v-else-if="results.length === 0" class="py-4 text-center text-sm text-theme-text-muted">
        {{ query ? "No sounds match your search" : "No sounds yet" }}
      </div>
      <template v-else>
        <button
          v-for="sound in results"
          :key="sound.id"
          type="button"
          class="orb-menu-item w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-sm text-theme-text-primary hover:bg-theme-bg-hover"
          @click="$emit('pick', sound)">
          <EmojiGlyph v-if="sound.emoji" :emoji-ref="sound.emoji" :size="16" />
          <PhSpeakerHigh v-else class="w-4 h-4 text-theme-text-muted shrink-0" />
          <span class="truncate">{{ sound.name }}</span>
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from "vue"
import { PhMagnifyingGlass, PhSpeakerHigh } from "@phosphor-icons/vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import { useEscapeToClose } from "@/composables/useEscapeToClose"
import { useSoundboardStore } from "@/stores"
import type { SoundboardSound } from "@/types"

const emit = defineEmits<{ pick: [sound: SoundboardSound]; close: [] }>()

const soundboardStore = useSoundboardStore()
const root = useTemplateRef<HTMLElement>("root")
const input = useTemplateRef<HTMLInputElement>("input")
const query = ref("")

const results = computed(() => soundboardStore.search(query.value))

function pickFirst(): void {
  const first = results.value[0]
  if (first) emit("pick", first)
}

// Toggle buttons stop their own pointerdown, so a click on them toggles
// instead of closing here and reopening right after.
function onPointerDown(e: PointerEvent): void {
  if (root.value && !root.value.contains(e.target as Node)) emit("close")
}

// Mounted only while open. Without this, Escape would close settings.
useEscapeToClose(
  () => true,
  () => emit("close"),
)

onMounted(() => {
  void soundboardStore.ensureLoaded()
  input.value?.focus()
  document.addEventListener("pointerdown", onPointerDown)
})

onUnmounted(() => {
  document.removeEventListener("pointerdown", onPointerDown)
})
</script>
