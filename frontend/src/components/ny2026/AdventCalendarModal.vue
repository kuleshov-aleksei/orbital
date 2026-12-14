<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50 p-4 safe-area-pad"
      role="dialog"
      aria-modal="true"
      aria-label="Advent calendar"
      data-testid="ny2026-calendar"
      @click.self="close">
      <div
        class="ny-calendar relative w-full max-w-xl max-h-full overflow-y-auto rounded-xl shadow-2xl p-5 text-theme-text-primary">
        <div class="flex items-start gap-3 mb-4">
          <div class="flex-1 min-w-0">
            <h2 class="text-lg font-semibold">Advent calendar</h2>
            <p class="text-sm text-theme-text-primary/75">
              Open a day to get a toy, then hang it on a friend's tree.
            </p>
          </div>
          <button
            type="button"
            class="p-1.5 rounded text-theme-text-primary/70 hover:text-theme-text-primary hover:bg-white/10"
            aria-label="Close"
            @click="close">
            <PhX class="w-5 h-5" />
          </button>
        </div>

        <div v-if="!ny.state" class="py-12 flex justify-center">
          <div
            class="animate-spin rounded-full h-6 w-6 border-2 border-white/30 border-t-white"></div>
        </div>

        <!-- Static grid: one cell per toy, in date order (5 columns fit 15 days). -->
        <div v-else class="grid grid-cols-5 gap-2 sm:gap-3">
          <button
            v-for="(cell, i) in ny.state.cells"
            :key="cell.date"
            type="button"
            class="ny-cell relative aspect-square rounded-lg flex items-center justify-center overflow-hidden transition-transform"
            :class="[
              cell.opened
                ? 'ny-cell-opened'
                : cell.openable
                  ? 'ny-cell-openable'
                  : 'ny-cell-locked',
              `ny-tone-${i % 4}`,
            ]"
            :disabled="!cell.openable || opening !== null"
            :aria-label="cellLabel(cell)"
            :data-testid="`ny2026-cell-${cell.date}`"
            @click="open(cell)">
            <img
              v-if="cell.opened && cell.toy_id"
              :src="toyImage(cell.toy_id)"
              alt=""
              class="w-4/5 h-4/5 object-contain" />
            <span
              class="absolute font-bold leading-none"
              :class="cell.opened ? 'top-1 left-1.5 text-xs opacity-80' : 'text-2xl sm:text-3xl'">
              {{ cell.day }}
            </span>
            <PhLock
              v-if="!cell.opened && !cell.openable"
              class="absolute bottom-1.5 right-1.5 w-3.5 h-3.5 opacity-60" />
            <div
              v-if="opening === cell.date"
              class="absolute inset-0 flex items-center justify-center bg-black/30">
              <div
                class="animate-spin rounded-full h-5 w-5 border-2 border-white/30 border-t-white"></div>
            </div>
          </button>
        </div>

        <p
          v-if="ny.state && !ny.state.calendar_active"
          class="mt-4 text-sm text-theme-text-primary/75">
          The first day opens on {{ firstDayLabel }}.
        </p>
        <p v-if="error" class="mt-3 text-sm text-theme-danger" role="alert">{{ error }}</p>

        <!-- Reveal of the toy just granted -->
        <Transition name="ny-reveal">
          <div
            v-if="revealed"
            class="absolute inset-0 rounded-xl bg-black/70 backdrop-blur-sm flex flex-col items-center justify-center gap-4 p-6 text-center"
            data-testid="ny2026-reveal">
            <img
              :src="toyImage(revealed)"
              alt="Your new toy"
              class="ny-reveal-toy w-40 h-40 object-contain" />
            <div>
              <div class="text-lg font-semibold">A new toy!</div>
              <div class="text-sm text-theme-text-primary/75">
                Hang it on a friend's tree from their profile or in a call.
              </div>
            </div>
            <button
              type="button"
              class="px-4 py-2 rounded-md bg-white text-slate-900 text-sm font-medium hover:bg-white/90"
              @click="revealed = null">
              Nice!
            </button>
          </div>
        </Transition>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"
import { PhLock, PhX } from "@phosphor-icons/vue"
import { useConnectionStore, useNY2026Store } from "@/stores"
import { toyImage } from "@/stores/ny2026"
import { ny2026ErrorMessage } from "@/services/ny2026Api"
import type { NY2026Cell } from "@/types/ny2026"

const emit = defineEmits<{ close: [] }>()

const ny = useNY2026Store()
const connection = useConnectionStore()
const opening = ref<string | null>(null)
const revealed = ref<string | null>(null)
const error = ref("")

const firstDayLabel = computed(() => {
  const first = ny.state?.cells[0]
  if (!first) return ""
  const d = new Date(`${first.date}T12:00:00`)
  return d.toLocaleDateString(undefined, { day: "numeric", month: "long" })
})

function cellLabel(cell: NY2026Cell): string {
  if (cell.opened) return `Day ${cell.day}: opened`
  if (cell.openable) return `Open day ${cell.day}`
  return `Day ${cell.day}: locked`
}

async function open(cell: NY2026Cell) {
  if (!cell.openable || opening.value) return
  if (!connection.isOnline) {
    error.value = "You're offline. Try again when the connection is back."
    return
  }
  error.value = ""
  opening.value = cell.date
  try {
    revealed.value = await ny.openDay(cell.date)
  } catch (e) {
    error.value = ny2026ErrorMessage(e, "Couldn't open this day.")
    void ny.loadState()
  } finally {
    opening.value = null
  }
}

function close() {
  emit("close")
}

const onKeydown = (e: KeyboardEvent) => {
  if (e.key !== "Escape") return
  if (revealed.value) revealed.value = null
  else close()
}
onMounted(() => window.addEventListener("keydown", onKeydown))
onUnmounted(() => window.removeEventListener("keydown", onKeydown))
</script>

<style scoped>
/* Night-sky palette taken from tree.png (deep blue, violet, pink lights). */
.ny-calendar {
  background:
    radial-gradient(circle at 20% 0%, rgb(236 72 153 / 0.25), transparent 45%),
    radial-gradient(circle at 90% 100%, rgb(56 189 248 / 0.2), transparent 50%),
    linear-gradient(160deg, #1e1b4b, #312e81 55%, #1e3a8a);
}
.ny-tone-0 {
  --ny-cell: #4338ca;
}
.ny-tone-1 {
  --ny-cell: #7e22ce;
}
.ny-tone-2 {
  --ny-cell: #1d4ed8;
}
.ny-tone-3 {
  --ny-cell: #be185d;
}
.ny-cell {
  background: color-mix(in srgb, var(--ny-cell) 70%, transparent);
  border: 1px solid rgb(255 255 255 / 0.15);
}
.ny-cell-openable {
  cursor: pointer;
  box-shadow:
    0 0 0 2px rgb(253 224 71 / 0.8),
    0 0 14px rgb(253 224 71 / 0.45);
  animation: ny-glow 2.4s ease-in-out infinite;
}
.ny-cell-openable:hover {
  transform: scale(1.05);
}
.ny-cell-locked {
  opacity: 0.45;
  cursor: not-allowed;
}
.ny-cell-opened {
  background: rgb(255 255 255 / 0.1);
  cursor: default;
}
@keyframes ny-glow {
  50% {
    box-shadow:
      0 0 0 2px rgb(253 224 71 / 1),
      0 0 22px rgb(253 224 71 / 0.7);
  }
}
.ny-reveal-enter-active,
.ny-reveal-leave-active {
  transition: opacity 0.2s ease;
}
.ny-reveal-enter-from,
.ny-reveal-leave-to {
  opacity: 0;
}
.ny-reveal-enter-active .ny-reveal-toy {
  animation: ny-pop 0.6s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes ny-pop {
  from {
    transform: scale(0.2) rotate(-30deg);
  }
  to {
    transform: scale(1) rotate(0deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ny-cell-openable,
  .ny-reveal-enter-active .ny-reveal-toy {
    animation: none;
  }
}
</style>
