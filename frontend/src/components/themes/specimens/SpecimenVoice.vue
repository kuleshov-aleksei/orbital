<template>
  <!-- A call: someone speaking, someone muted, someone playing a soundboard
       sound, and the control bar with its button groups. -->
  <div class="flex h-48 flex-col bg-theme-bg-primary text-[10px]">
    <div class="orb-voice-grid grid min-h-0 flex-1 grid-cols-3 gap-1.5 p-2">
      <div
        class="orb-voice-tile flex flex-col items-center justify-center gap-1 rounded-lg bg-theme-bg-secondary ring-2 ring-theme-speaking"
        data-speaking>
        <span class="h-8 w-8 rounded-full bg-theme-accent ring-2 ring-theme-speaking" />
        <span class="text-theme-text-primary">Mira</span>
      </div>
      <div
        class="orb-voice-tile relative flex flex-col items-center justify-center gap-1 rounded-lg bg-theme-bg-secondary"
        data-muted>
        <span class="h-8 w-8 rounded-full bg-theme-success-fill" />
        <span class="flex items-center gap-0.5 text-theme-text-secondary">
          <PhMicrophoneSlash class="h-3 w-3 text-theme-danger" /> Jon
        </span>
      </div>
      <div
        class="orb-voice-tile flex flex-col items-center justify-center gap-1 rounded-lg bg-theme-bg-secondary"
        style="
          box-shadow:
            0 0 0 2px var(--orb-soundboard),
            0 0 14px var(--orb-soundboard);
        "
        data-soundboard>
        <span class="h-8 w-8 rounded-full bg-theme-info-fill" />
        <span class="flex items-center gap-0.5 text-theme-text-secondary">
          <PhMusicNotes class="h-3 w-3 text-theme-soundboard" /> Ana
        </span>
      </div>
    </div>
    <div
      class="orb-control-bar flex shrink-0 items-center justify-center gap-1.5 border-t border-theme-border-subtle bg-theme-bg-secondary p-1.5">
      <div class="orb-control-group flex gap-0.5 rounded-lg bg-theme-bg-tertiary p-0.5">
        <span
          class="orb-button orb-button-secondary flex h-6 w-7 items-center justify-center rounded-md text-theme-text-primary"
          ><PhMicrophone class="h-3.5 w-3.5"
        /></span>
        <span
          class="orb-button orb-button-secondary flex h-6 w-7 items-center justify-center rounded-md text-theme-text-primary"
          ><PhHeadphones class="h-3.5 w-3.5"
        /></span>
      </div>
      <div class="orb-control-group flex gap-0.5 rounded-lg bg-theme-bg-tertiary p-0.5">
        <span
          class="orb-button orb-button-secondary flex h-6 w-7 items-center justify-center rounded-md text-theme-text-primary"
          ><PhVideoCamera class="h-3.5 w-3.5"
        /></span>
        <span
          class="orb-button orb-button-secondary flex h-6 w-7 items-center justify-center rounded-md text-theme-text-primary"
          ><PhMonitorArrowUp class="h-3.5 w-3.5"
        /></span>
      </div>
      <span
        class="orb-button orb-button-danger flex h-7 w-9 items-center justify-center rounded-lg bg-theme-danger-fill text-theme-text-on-fill"
        ><PhPhoneDisconnect class="h-4 w-4"
      /></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  PhHeadphones,
  PhMicrophone,
  PhMicrophoneSlash,
  PhMonitorArrowUp,
  PhMusicNotes,
  PhPhoneDisconnect,
  PhVideoCamera,
} from "@phosphor-icons/vue"
</script>
