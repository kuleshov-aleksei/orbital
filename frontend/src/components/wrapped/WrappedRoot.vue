<template>
  <WrappedDeck v-if="wrapped.isOpen && wrapped.available" @close="wrapped.closeDeck()" />
</template>

<script setup lang="ts">
// Orbital Wrapped, app-wide part: loads the stats after sign-in and opens the
// deck once per user when nothing else needs the screen.
import { computed, defineAsyncComponent, onUnmounted, watch } from "vue"
import { useRoute } from "vue-router"
import {
  useAppUpdateStore,
  useConnectionStore,
  useNY2026Store,
  useRoomStore,
  useThemeEditorStore,
  useThemeStore,
  useUserStore,
  useWrappedStore,
} from "@/stores"
import { wsService } from "@/services/websocket"

const WrappedDeck = defineAsyncComponent(() => import("./WrappedDeck.vue"))

/** How often to ask again while the server still counts messages. */
const PENDING_RETRY_MS = 60_000

const wrapped = useWrappedStore()
const ny = useNY2026Store()
const userStore = useUserStore()
const roomStore = useRoomStore()
const themeStore = useThemeStore()
const themeEditorStore = useThemeEditorStore()
const appUpdateStore = useAppUpdateStore()
const connection = useConnectionStore()
const route = useRoute()

const onConnected = () => {
  if (userStore.isAuthenticated) void wrapped.load()
}
wsService.onGlobalConnection(onConnected)

let retry: ReturnType<typeof setTimeout> | null = null
watch(
  () => wrapped.view,
  (view) => {
    if (retry) clearTimeout(retry)
    retry = view?.chat_pending ? setTimeout(() => void wrapped.load(), PENDING_RETRY_MS) : null
  },
)
onUnmounted(() => {
  wsService.removeGlobalConnectionCallback(onConnected)
  if (retry) clearTimeout(retry)
})

watch(
  () => (userStore.isAuthenticated ? userStore.userId : null),
  (userId, previous) => {
    if (previous && previous !== userId) wrapped.reset()
    if (userId) void wrapped.load()
  },
  { immediate: true },
)

// The advent calendar goes first: it opens by itself on the same start.
const calendarBusy = computed(
  () =>
    ny.loadingState ||
    ny.calendarOpen ||
    (!!ny.state?.calendar_active && ny.hasOpenableCell && !ny.calendarAutoShown),
)

watch(
  () =>
    wrapped.wantsToOpen &&
    route.path === "/" &&
    userStore.isAuthenticated &&
    userStore.hasCompletedAuth &&
    !userStore.needsTermsAcceptance &&
    !roomStore.isInRoom &&
    !calendarBusy.value &&
    !themeStore.pendingKeep &&
    !themeEditorStore.draftId &&
    !appUpdateStore.required &&
    !appUpdateStore.updateAvailable &&
    connection.isOnline,
  (show) => {
    if (show) wrapped.openDeck()
  },
  { immediate: true },
)
</script>
