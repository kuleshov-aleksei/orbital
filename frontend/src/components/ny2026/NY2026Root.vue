<template>
  <TreeDecorateModal
    v-if="ny.decorateTargetUserId"
    :key="ny.decorateTargetUserId"
    :owner-id="ny.decorateTargetUserId"
    @close="ny.closeDecorate()" />
  <AdventCalendarModal v-if="ny.calendarOpen" @close="ny.calendarOpen = false" />
  <!-- Off in the mobile layout (Android app, phones): the canvas loop costs battery. -->
  <SnowOverlay v-if="appSettings.seasonalSnow && !appStore.isMobile" />
</template>

<script setup lang="ts">
// Christmas 2026 seasonal update: everything app-wide in one place (root
// modals, live tree updates, the advent calendar popup on start), so the
// sunset only removes this component from App.vue.
import { onUnmounted, watch } from "vue"
import {
  useAppStore,
  useAppUpdateStore,
  useConnectionStore,
  useNY2026Store,
  useUserStore,
} from "@/stores"
import { useAppSettingsStore } from "@/stores/appSettings"
import { wsService } from "@/services/websocket"
import type { ConnectionCallback, MessageCallback } from "@/services/websocket"
import type { NY2026Ornament } from "@/types/ny2026"
import TreeDecorateModal from "./TreeDecorateModal.vue"
import AdventCalendarModal from "./AdventCalendarModal.vue"
import SnowOverlay from "./SnowOverlay.vue"

const ny = useNY2026Store()
const appSettings = useAppSettingsStore()
const appStore = useAppStore()
const userStore = useUserStore()
const appUpdateStore = useAppUpdateStore()
const connection = useConnectionStore()

const onTreeUpdated: MessageCallback = (message) => {
  const data = message.data as { owner_id?: string; ornaments?: NY2026Ornament[] } | undefined
  if (data?.owner_id) ny.applyTreeUpdate(data.owner_id, data.ornaments ?? [])
}
const onUserDeleted: MessageCallback = (message) => {
  const data = message.data as { user_id?: string } | undefined
  if (data?.user_id) ny.forgetUser(data.user_id)
}
const onConnected: ConnectionCallback = () => {
  if (userStore.isAuthenticated) void ny.resync()
}
wsService.onGlobal("ny2026_tree_updated", onTreeUpdated)
wsService.onGlobal("user_deleted", onUserDeleted)
wsService.onGlobalConnection(onConnected)
onUnmounted(() => {
  wsService.offGlobal("ny2026_tree_updated", onTreeUpdated)
  wsService.offGlobal("user_deleted", onUserDeleted)
  wsService.removeGlobalConnectionCallback(onConnected)
})

// Load the calendar once signed in; forget everything on sign-out.
watch(
  () => (userStore.isAuthenticated ? userStore.userId : null),
  (userId, previous) => {
    if (previous && previous !== userId) ny.reset()
    if (userId) void ny.loadState()
  },
  { immediate: true },
)

// Pop the calendar up once per launch while a day is waiting to be opened,
// but never over the terms gate or an app update screen.
watch(
  () =>
    !ny.calendarAutoShown &&
    !!ny.state?.calendar_active &&
    ny.hasOpenableCell &&
    userStore.isAuthenticated &&
    userStore.hasCompletedAuth &&
    !userStore.needsTermsAcceptance &&
    !appUpdateStore.required &&
    !appUpdateStore.updateAvailable &&
    connection.isOnline,
  (show) => {
    if (!show) return
    ny.calendarAutoShown = true
    ny.calendarOpen = true
  },
  { immediate: true },
)
</script>
