<template>
  <main
    v-if="!appStore.isMobile || appStore.mobileView === 'room'"
    class="flex-1 flex flex-col min-h-0 min-w-0"
    :class="
      appStore.mobileBackPeek
        ? 'absolute inset-0 z-20 overflow-hidden'
        : 'relative bg-theme-bg-primary'
    ">
    <!-- Drops down from under the channel header while the server is unreachable. -->
    <ConnectionStatusPill />

    <!-- An open text channel is shown instead of the call view. The call view
         stays mounted (hidden): unmounting it would disconnect from LiveKit. -->
    <TextChannelView v-if="textChatStore.activeChannel" :channel="textChatStore.activeChannel" />

    <WelcomeView
      v-else-if="!roomStore.activeRoomId"
      @room-selected="$emit('room-selected', $event)"
      @create-room="$emit('create-room')" />

    <div
      v-if="roomStore.activeRoomId"
      v-show="!textChatStore.activeChannel"
      class="flex-1 flex flex-col min-h-0">
      <!-- Keyed by room: each room gets a fresh LiveKit session (useLiveKit
           captures the room id once). -->
      <VoiceCallView
        v-if="roomStore.activeRoom?.type !== 'spatial_audio'"
        :key="roomStore.activeRoomId"
        ref="voiceCallViewRef"
        v-model:model-value-muted="callStore.isMuted"
        v-model:model-value-deafened="callStore.isDeafened"
        v-model:model-value-screen-sharing="callStore.isScreenSharing"
        v-model:model-value-camera-enabled="callStore.isCameraEnabled"
        :room-id="roomStore.activeRoomId"
        :room-name="roomStore.activeRoomName"
        :users="roomStore.currentRoomUsers"
        :remote-stream-volumes="roomStore.remoteStreamVolumes"
        :is-mobile="appStore.isMobile"
        @leave-room="$emit('leave-room')"
        @show-room-list="appStore.showRoomsView()"
        @toggle-user-sidebar="appStore.toggleMobileUserSidebar()"
        @ping-update="(ping, quality) => $emit('ping-update', { ping, quality })"
        @request-screen-share="$emit('request-screen-share')" />

      <SpatialWorldView
        v-else
        :key="roomStore.activeRoomId"
        v-model:model-value-muted="callStore.isMuted"
        v-model:model-value-deafened="callStore.isDeafened"
        :room-id="roomStore.activeRoomId"
        :room-name="roomStore.activeRoomName"
        :users="roomStore.currentRoomUsers"
        :remote-stream-volumes="roomStore.remoteStreamVolumes"
        :is-mobile="appStore.isMobile"
        :world-id="roomStore.activeRoom?.world || 'default'"
        @leave-room="$emit('leave-room')"
        @show-room-list="appStore.showRoomsView()"
        @toggle-user-sidebar="appStore.toggleMobileUserSidebar()" />
    </div>
  </main>
</template>

<script setup lang="ts">
import { defineAsyncComponent, useTemplateRef } from "vue"
import { useRoomStore, useAppStore, useCallStore, useTextChatStore } from "@/stores"
import WelcomeView from "@/views/WelcomeView.vue"
import ConnectionStatusPill from "@/components/common/ConnectionStatusPill.vue"

defineEmits<{
  (e: "room-selected", roomId: string): void
  (e: "create-room"): void
  (e: "leave-room"): void
  (
    e: "ping-update",
    payload: { ping: number; quality: "sub-wave" | "excellent" | "good" | "fair" | "poor" },
  ): void
  (e: "request-screen-share"): void
}>()

const VoiceCallView = defineAsyncComponent(() => import("@/views/VoiceCallView.vue"))
const SpatialWorldView = defineAsyncComponent(() => import("@/views/SpatialWorldView.vue"))
const TextChannelView = defineAsyncComponent(() => import("@/views/TextChannelView.vue"))

const roomStore = useRoomStore()
const appStore = useAppStore()
const callStore = useCallStore()
const textChatStore = useTextChatStore()

const voiceCallViewRef = useTemplateRef<InstanceType<typeof VoiceCallView>>("voiceCallViewRef")

defineExpose({
  voiceCallViewRef,
})
</script>
