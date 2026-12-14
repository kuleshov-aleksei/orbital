<template>
  <div class="space-y-2 py-3">
    <div class="text-sm font-medium text-theme-text-primary">Preview</div>
    <p class="text-[13px] text-theme-text-muted">Play sounds from your selected pack.</p>

    <ul
      class="divide-y divide-theme-border/60 rounded-lg border border-theme-border bg-theme-bg-secondary/60"
      data-testid="sound-preview">
      <li v-for="group in groups" :key="group.label" class="flex items-center gap-3 px-3 py-2">
        <component :is="group.icon" class="h-4 w-4 shrink-0 text-theme-text-muted" />
        <span class="min-w-0 flex-1 truncate text-sm text-theme-text-primary">
          {{ group.label }}
        </span>
        <div class="flex shrink-0 gap-1.5">
          <button
            v-for="sound in group.sounds"
            :key="sound.label"
            type="button"
            class="orb-button orb-button-secondary flex h-8 w-[6.5rem] items-center sm:w-28 gap-1.5 rounded-md bg-theme-bg-tertiary px-2.5 text-xs font-medium text-theme-text-primary transition-colors hover:bg-theme-bg-hover"
            :aria-label="`Play ${group.label.toLowerCase()}: ${sound.label}`"
            @click="sound.play">
            <PhPlay class="h-3 w-3 shrink-0 text-theme-text-muted" weight="fill" />
            <span class="truncate">{{ sound.label }}</span>
          </button>
          <!-- Keeps a single sound aligned with the first column -->
          <span v-if="group.sounds.length === 1" class="w-[6.5rem] sm:w-28" aria-hidden="true" />
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import type { Component } from "vue"
import { useSounds } from "@/services/sounds"
import {
  PhArrowsClockwise,
  PhCamera,
  PhChatText,
  PhEye,
  PhMicrophone,
  PhMonitorPlay,
  PhPlay,
  PhSpeakerHigh,
  PhUserPlus,
} from "@phosphor-icons/vue"

const sounds = useSounds()

/** Paired events share a row so you can compare the on/off sounds side by side. */
const groups: { label: string; icon: Component; sounds: { label: string; play: () => void }[] }[] =
  [
    {
      label: "Joining a room",
      icon: PhUserPlus,
      sounds: [
        { label: "Join", play: sounds.playJoinRoom },
        { label: "Leave", play: sounds.playLeaveRoom },
      ],
    },
    {
      label: "Microphone",
      icon: PhMicrophone,
      sounds: [
        { label: "Mute", play: sounds.playMute },
        { label: "Unmute", play: sounds.playUnmute },
      ],
    },
    {
      label: "Deafen",
      icon: PhSpeakerHigh,
      sounds: [
        { label: "Deafen", play: sounds.playDeafen },
        { label: "Undeafen", play: sounds.playUndeafen },
      ],
    },
    {
      label: "Camera",
      icon: PhCamera,
      sounds: [
        { label: "On", play: sounds.playCameraStart },
        { label: "Off", play: sounds.playCameraStop },
      ],
    },
    {
      label: "Screen share",
      icon: PhMonitorPlay,
      sounds: [
        { label: "Start", play: sounds.playScreenShareStart },
        { label: "Stop", play: sounds.playScreenShareStop },
      ],
    },
    {
      label: "Stream viewers",
      icon: PhEye,
      sounds: [
        { label: "Joined", play: sounds.playViewerJoined },
        { label: "Left", play: sounds.playViewerLeft },
      ],
    },
    {
      label: "Connection",
      icon: PhArrowsClockwise,
      sounds: [
        { label: "Reconnecting", play: sounds.playReconnecting },
        { label: "Reconnected", play: sounds.playReconnected },
      ],
    },
    {
      label: "Message",
      icon: PhChatText,
      sounds: [{ label: "Message", play: sounds.playMessage }],
    },
  ]
</script>
