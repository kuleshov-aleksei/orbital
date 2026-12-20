<template>
  <!-- A direct message conversation: DM list, messages, a mention,
       reactions, a link, selected text, who's typing and the composer. -->
  <div class="flex h-48 bg-theme-bg-primary text-[10px]">
    <div class="orb-dm-list w-[28%] space-y-0.5 bg-theme-bg-secondary p-1.5">
      <div
        class="orb-dm-item flex items-center gap-1 rounded bg-theme-bg-selected px-1.5 py-0.5 text-theme-text-primary"
        data-selected>
        <span class="h-3.5 w-3.5 shrink-0 rounded-full bg-theme-accent" /> Mira
      </div>
      <div
        class="orb-dm-item flex items-center gap-1 rounded px-1.5 py-0.5 text-theme-text-secondary">
        <span class="h-3.5 w-3.5 shrink-0 rounded-full bg-theme-success-fill" /> Jon
      </div>
    </div>
    <div class="relative flex min-w-0 flex-1 flex-col">
      <div class="orb-chat min-h-0 flex-1 space-y-1 overflow-hidden py-1.5 pl-2 pr-4 leading-snug">
        <div class="orb-message">
          <span class="font-semibold text-theme-text-primary">Mira</span>
          <p class="text-theme-text-secondary">
            New theme is up:
            <span class="text-theme-text-link underline">orbital.chat/themes</span>
          </p>
        </div>
        <div
          class="orb-message -ml-2 border-l-2 border-theme-mention-border bg-theme-mention-bg pl-1.5"
          data-mention>
          <span class="font-semibold text-theme-text-primary">Mira</span>
          <p class="text-theme-text-secondary">
            <span class="rounded bg-theme-accent-tint px-0.5 text-theme-text-link">@you</span>
            what do you
            <span class="text-theme-text-primary" style="background: var(--orb-selection)"
              >think of it</span
            >?
          </p>
          <div class="mt-0.5 flex gap-1">
            <span
              class="orb-reaction rounded border border-theme-accent bg-theme-accent-tint px-1 text-theme-text-primary"
              >👍 2</span
            >
            <span
              class="orb-reaction rounded border border-theme-border bg-theme-bg-tertiary px-1 text-theme-text-secondary"
              >🎉 1</span
            >
          </div>
        </div>
        <div class="orb-message">
          <span class="font-semibold text-theme-text-primary">Helper</span>
          <div class="orb-bot-components mt-0.5">
            <div
              class="orb-bot-container rounded border border-theme-border bg-theme-bg-secondary px-1.5 py-0.5"
              style="border-left: 3px solid var(--orb-accent)">
              <div class="flex gap-1">
                <span
                  class="orb-button orb-bot-button orb-button-primary rounded bg-theme-accent px-1.5 text-theme-text-on-accent"
                  data-style="primary"
                  >Join</span
                >
                <span
                  class="orb-button orb-bot-button orb-button-secondary rounded bg-theme-bg-tertiary px-1.5 text-theme-text-primary"
                  data-style="secondary"
                  >Later</span
                >
              </div>
            </div>
          </div>
        </div>
      </div>
      <!-- Scrollbars are drawn by the browser; this stands in for one. -->
      <div
        class="absolute bottom-12 right-1 top-1.5 w-1.5 rounded-full"
        style="background: var(--orb-scrollbar-track)">
        <div class="mt-3 h-10 rounded-full" style="background: var(--orb-scrollbar-thumb)" />
      </div>
      <div class="orb-typing h-4 px-2 text-[9px] text-theme-text-muted">Mira is typing…</div>
      <div class="px-2 pb-2">
        <div
          class="orb-composer flex items-center gap-1.5 rounded-md bg-theme-bg-input px-2 py-1.5 text-theme-text-faint">
          <PhPlusCircle class="h-3.5 w-3.5 text-theme-text-muted" />
          <span class="flex-1">Message @Mira</span>
          <PhSmiley class="h-3.5 w-3.5 text-theme-text-muted" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhPlusCircle, PhSmiley } from "@phosphor-icons/vue"
</script>
