// Orbital Wrapped: the viewer's own year-end stats, computed by the server at
// startup (backend service/wrapped). Desktop only: browser and Electron.
import { defineStore } from "pinia"
import { computed, ref } from "vue"
import { isCapacitor } from "@/services/platform"
import { wrappedApi } from "@/services/wrappedApi"
import { useAppStore } from "@/stores/app"
import type { WrappedView } from "@/types/wrapped"

/** Opening refreshes stats older than this (the outro message may have changed). */
const STALE_MS = 5 * 60 * 1000

export const useWrappedStore = defineStore("wrapped", () => {
  const appStore = useAppStore()
  const view = ref<WrappedView | null>(null)
  const isOpen = ref(false)
  let loadedAt = 0
  let loading: Promise<void> | null = null
  // Bumped on reset, so an answer for the previous account is dropped.
  let generation = 0

  const available = computed(() => !!view.value?.active && !appStore.isMobile && !isCapacitor())

  /** Wants to open by itself; WrappedRoot decides when it is a good moment. */
  const wantsToOpen = computed(
    () =>
      available.value &&
      !isOpen.value &&
      !!view.value?.eligible &&
      !view.value.seen &&
      !view.value.chat_pending,
  )

  function load(): Promise<void> {
    if (loading) return loading
    const gen = generation
    const request = wrappedApi
      .getMine()
      .then((result) => {
        if (gen !== generation) return
        // Opened while this was on its way: the server may not know yet.
        view.value = { ...result, seen: result.seen || !!view.value?.seen }
        loadedAt = Date.now()
      })
      .catch((error) => console.warn("[Wrapped] Failed to load:", error))
      .finally(() => {
        if (loading === request) loading = null
      })
    loading = request
    return request
  }

  function openDeck() {
    if (!available.value || !view.value) return
    isOpen.value = true
    if (!view.value.seen) {
      view.value.seen = true
      wrappedApi.markSeen().catch((error) => console.warn("[Wrapped] Not marked as seen:", error))
    }
    if (view.value.chat_pending || Date.now() - loadedAt > STALE_MS) void load()
  }

  function closeDeck() {
    isOpen.value = false
  }

  function reset() {
    generation++
    loading = null
    loadedAt = 0
    view.value = null
    isOpen.value = false
  }

  return { view, isOpen, available, wantsToOpen, load, openDeck, closeDeck, reset }
})
