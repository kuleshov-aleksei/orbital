<template>
  <!-- A room: room list, header, messages, member list. `.orb-app` draws
       the theme's background as a fixed layer, so the root uses a stand-in. -->
  <div
    class="specimen-app flex h-56 bg-theme-bg-app p-1 text-[11px]"
    style="background-image: var(--orb-gradient-app)">
    <div class="orb-layout flex min-w-0 flex-1 overflow-hidden rounded-md">
      <div class="orb-room-list flex w-[34%] flex-col bg-theme-bg-secondary">
        <div
          class="orb-pane-header flex h-7 shrink-0 items-center border-b border-theme-border-subtle px-2 font-semibold text-theme-text-primary">
          Orbital
        </div>
        <div class="min-h-0 flex-1 space-y-0.5 p-1.5">
          <div
            class="mb-1 rounded bg-theme-bg-tertiary px-1.5 text-[10px] leading-4 text-theme-text-muted">
            Search
          </div>
          <div
            class="orb-category px-1 pt-0.5 text-[9px] font-semibold uppercase tracking-wide text-theme-text-muted">
            Voice
          </div>
          <div
            class="orb-room-item flex items-center gap-1 rounded bg-theme-bg-selected px-1.5 py-0.5 text-theme-text-primary"
            data-selected>
            <PhSpeakerHigh class="h-3 w-3 shrink-0" /> Lounge
          </div>
          <div
            class="orb-room-item flex items-center gap-1 rounded bg-theme-bg-hover px-1.5 py-0.5 text-theme-text-primary">
            <PhHash class="h-3 w-3 shrink-0" /> general
          </div>
          <div
            class="orb-room-item flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-theme-text-primary"
            data-unread>
            <PhHash class="h-3 w-3 shrink-0" /> news
          </div>
          <div
            class="orb-room-item flex items-center gap-1 rounded px-1.5 py-0.5 text-theme-text-muted"
            data-locked>
            <PhLock class="h-3 w-3 shrink-0" /> staff
          </div>
        </div>
        <div
          class="orb-user-panel flex shrink-0 items-center gap-1.5 border-t border-theme-border-subtle px-1.5 py-1">
          <span class="relative h-5 w-5 shrink-0 rounded-full bg-theme-accent">
            <span
              class="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-theme-bg-secondary bg-theme-online" />
          </span>
          <span class="min-w-0 leading-tight">
            <span class="block truncate text-theme-text-primary">You</span>
            <span class="block truncate text-[9px] text-theme-text-muted">Online</span>
          </span>
        </div>
      </div>
      <div
        class="flex min-w-0 flex-1 flex-col border-l border-theme-border-subtle bg-theme-bg-primary">
        <div
          class="orb-header flex h-7 shrink-0 items-center gap-1 border-b border-theme-border-subtle bg-theme-bg-secondary px-2 font-semibold text-theme-text-primary">
          <PhHash class="h-3 w-3 text-theme-text-muted" /> general
        </div>
        <div class="min-h-0 flex-1 space-y-1.5 p-2 text-[10px] leading-snug">
          <p>
            <span class="font-semibold text-theme-text-primary">Mira</span>
            <span class="ml-1 text-[9px] text-theme-text-muted">12:04</span><br />
            <span class="text-theme-text-secondary">Anyone up for a game tonight?</span>
          </p>
          <p>
            <span class="font-semibold text-theme-text-primary">Jon</span>
            <span class="ml-1 text-[9px] text-theme-text-muted">12:06</span><br />
            <span class="text-theme-text-secondary">Sure, after nine.</span>
          </p>
        </div>
      </div>
      <div
        class="orb-member-list flex w-[26%] flex-col border-l border-theme-border-subtle bg-theme-bg-secondary">
        <div
          class="orb-pane-header flex h-7 shrink-0 items-center border-b border-theme-border-subtle px-2 font-semibold text-theme-text-primary">
          Members
        </div>
        <div class="space-y-1 p-1.5 text-[10px]">
          <div v-for="m in members" :key="m.name" class="orb-member flex items-center gap-1.5">
            <span class="h-2 w-2 shrink-0 rounded-full" :class="m.dot" />
            <span class="truncate" :class="m.text">{{ m.name }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhHash, PhLock, PhSpeakerHigh } from "@phosphor-icons/vue"

const members = [
  { name: "Mira", dot: "bg-theme-online", text: "text-theme-text-secondary" },
  { name: "Jon", dot: "bg-theme-idle", text: "text-theme-text-secondary" },
  { name: "Ana", dot: "bg-theme-dnd", text: "text-theme-text-secondary" },
  { name: "Leo", dot: "bg-theme-offline", text: "text-theme-text-muted" },
]
</script>
