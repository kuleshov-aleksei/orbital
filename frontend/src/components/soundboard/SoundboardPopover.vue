<template>
  <div
    data-testid="soundboard-popover"
    class="orb-popover absolute bottom-full mb-2 bg-theme-bg-secondary border border-theme-border rounded-lg shadow-lg z-50 flex flex-col"
    :class="
      fullWidth ? 'left-3 right-3' : 'left-1/2 -translate-x-1/2 w-96 max-w-[calc(100vw-2rem)]'
    "
    @click.stop
    @keydown.esc="$emit('close')">
    <div class="p-2 flex items-center gap-2 border-b border-theme-border">
      <div class="relative flex-1">
        <PhMagnifyingGlass
          class="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-theme-text-muted pointer-events-none" />
        <input
          v-model="query"
          type="text"
          placeholder="Search sounds"
          class="orb-input w-full pl-7 pr-2 py-1.5 text-sm bg-theme-bg-tertiary border border-theme-border rounded focus:outline-none focus:border-theme-accent text-theme-text-primary"
          @keydown.enter.prevent="playFirst" />
      </div>
      <button
        v-if="canUpload"
        type="button"
        class="orb-button orb-button-secondary h-8 w-8 shrink-0 rounded flex items-center justify-center bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-secondary hover:text-theme-text-primary"
        title="Upload a sound"
        @click="$emit('upload')">
        <PhPlus class="w-4 h-4" />
      </button>
    </div>

    <p
      v-if="!soundboardStore.enabled || soundboardStore.volume === 0"
      class="px-3 pt-2 text-[11px] text-theme-text-muted">
      Soundboard is muted for you. Others will still hear what you play. Change this in Settings →
      Sounds.
    </p>

    <p
      v-if="isCoolingDown"
      data-testid="soundboard-cooldown"
      class="px-3 pt-2 flex items-center gap-1.5 text-[11px] tabular-nums"
      :class="
        soundboardStore.cooldownReason === 'spam' ? 'text-theme-warning' : 'text-theme-text-muted'
      "
      aria-live="polite">
      <PhHourglassMedium class="w-3.5 h-3.5 shrink-0" />
      <span>{{ cooldownText }}</span>
    </p>

    <div class="p-2 max-h-72 overflow-y-auto">
      <div
        v-if="soundboardStore.isLoading && !soundboardStore.isLoaded"
        class="py-6 text-center text-sm text-theme-text-muted">
        Loading…
      </div>
      <div v-else-if="soundboardStore.error" class="py-6 text-center text-sm text-theme-danger">
        {{ soundboardStore.error }}
      </div>
      <div v-else-if="results.length === 0" class="py-6 text-center text-sm text-theme-text-muted">
        {{ query ? "No sounds match your search" : "No sounds yet" }}
        <button
          v-if="canUpload && !query"
          type="button"
          class="block mx-auto mt-2 text-theme-accent hover:underline"
          @click="$emit('upload')">
          Upload the first one
        </button>
      </div>
      <div v-else class="grid grid-cols-3 gap-1.5">
        <button
          v-for="sound in results"
          :key="sound.id"
          type="button"
          class="orb-button orb-button-secondary flex flex-col items-center gap-1 px-1 py-2 rounded-md bg-theme-bg-tertiary transition-colors"
          :class="
            isCoolingDown
              ? 'opacity-50 cursor-wait'
              : 'hover:bg-theme-bg-hover text-theme-text-primary cursor-pointer'
          "
          :title="tileTitle(sound)"
          :disabled="isCoolingDown"
          @click="play(sound.id)">
          <EmojiGlyph v-if="sound.emoji" :emoji-ref="sound.emoji" :size="22" />
          <PhSpeakerHigh v-else class="w-[22px] h-[22px] text-theme-text-muted" />
          <span class="text-xs w-full truncate text-center text-theme-text-secondary">
            {{ sound.name }}
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"
import { PhHourglassMedium, PhMagnifyingGlass, PhPlus, PhSpeakerHigh } from "@phosphor-icons/vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import { usePermissionsStore, useSoundboardStore, useUserStore } from "@/stores"
import { Permission } from "@/types/permissions"
import type { SoundboardSound } from "@/types"

// fullWidth: span the nearest positioned ancestor (the mobile call bar) instead of
// centering on the button, which overflows the screen edge on phones.
defineProps<{ fullWidth?: boolean }>()
defineEmits<{ close: []; upload: [] }>()

const soundboardStore = useSoundboardStore()
const permissionsStore = usePermissionsStore()
const userStore = useUserStore()

const query = ref("")

const canUpload = computed(
  () => !userStore.isGuest && permissionsStore.can(Permission.UploadSounds),
)
const results = computed(() => soundboardStore.search(query.value))

// Mirror the shared cooldown so tiles look disabled while it runs.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
const isCoolingDown = computed(() => now.value < soundboardStore.cooldownUntil)
const cooldownSeconds = computed(() =>
  Math.max(1, Math.ceil((soundboardStore.cooldownUntil - now.value) / 1000)),
)
const cooldownText = computed(() =>
  soundboardStore.cooldownReason === "spam"
    ? `Too many sounds in a row. Soundboard is blocked for ${cooldownSeconds.value}s.`
    : `Next sound in ${cooldownSeconds.value}s`,
)

const tileTitle = (sound: SoundboardSound) =>
  sound.aliases.length ? `${sound.name} (${sound.aliases.join(", ")})` : sound.name

const play = (id: string) => {
  if (soundboardStore.play(id)) now.value = Date.now()
}

const playFirst = () => {
  const first = results.value[0]
  if (first && !isCoolingDown.value) play(first.id)
}

onMounted(() => {
  void soundboardStore.ensureLoaded()
  timer = setInterval(() => (now.value = Date.now()), 250)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>
