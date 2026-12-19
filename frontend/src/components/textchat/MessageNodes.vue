<template>
  <template v-for="(node, i) in nodes" :key="i">
    <template v-if="node.type === 'text'">{{ node.text }}</template>
    <br v-else-if="node.type === 'br'" />
    <mark
      v-else-if="node.type === 'highlight'"
      class="rounded-sm px-px bg-theme-warning/30 text-theme-text-primary"
      >{{ node.text }}</mark
    >
    <strong v-else-if="node.type === 'bold'" class="font-semibold"
      ><MessageNodes :nodes="node.children" :emoji-size="emojiSize"
    /></strong>
    <em v-else-if="node.type === 'italic'"
      ><MessageNodes :nodes="node.children" :emoji-size="emojiSize"
    /></em>
    <s v-else-if="node.type === 'strike'"
      ><MessageNodes :nodes="node.children" :emoji-size="emojiSize"
    /></s>
    <SpoilerText v-else-if="node.type === 'spoiler'"
      ><MessageNodes :nodes="node.children" :emoji-size="emojiSize"
    /></SpoilerText>
    <a
      v-else-if="node.type === 'link'"
      :href="node.href"
      target="_blank"
      rel="noopener noreferrer nofollow"
      class="text-theme-accent hover:underline break-all"
      @click="handleExternalLinkClick($event, node.href)"
      @auxclick="handleExternalLinkClick($event, node.href)"
      >{{ node.text }}</a
    >
    <a
      v-else-if="node.type === 'maskedLink'"
      :href="node.href"
      :title="node.href"
      target="_blank"
      rel="noopener noreferrer nofollow"
      class="text-theme-accent hover:underline"
      data-testid="message-masked-link"
      @click="handleExternalLinkClick($event, node.href, true)"
      @auxclick="handleExternalLinkClick($event, node.href, true)"
      ><MessageNodes :nodes="node.children" :emoji-size="emojiSize"
    /></a>
    <code
      v-else-if="node.type === 'code'"
      class="md-code rounded px-1 py-px bg-theme-bg-tertiary border border-theme-border"
      >{{ codeText(node.text) }}</code
    >
    <pre
      v-else-if="node.type === 'codeblock'"
      class="md-code my-1 max-w-full overflow-x-auto whitespace-pre rounded-md px-3 py-2 bg-theme-bg-tertiary border border-theme-border"
      :data-lang="node.lang || undefined"><code>{{ codeText(node.text) }}</code></pre>
    <blockquote
      v-else-if="node.type === 'quote'"
      class="my-0.5 border-l-4 border-theme-border pl-3 text-theme-text-secondary">
      <MessageNodes :nodes="node.children" :emoji-size="emojiSize" />
    </blockquote>
    <div
      v-else-if="node.type === 'heading'"
      role="heading"
      :aria-level="node.level"
      class="mt-1 mb-0.5 font-bold leading-snug"
      :class="HEADING_SIZE[node.level]">
      <MessageNodes :nodes="node.children" :emoji-size="emojiSize" />
    </div>
    <component
      :is="node.ordered ? 'ol' : 'ul'"
      v-else-if="node.type === 'list'"
      class="my-0.5 pl-6"
      :class="node.ordered ? 'list-decimal' : 'list-disc'"
      :start="node.ordered && node.start !== 1 ? node.start : undefined">
      <li v-for="(item, k) in node.items" :key="k">
        <MessageNodes :nodes="item" :emoji-size="emojiSize" />
      </li>
    </component>
    <div v-else-if="node.type === 'table'" class="my-1 max-w-full overflow-x-auto">
      <table class="border-collapse text-sm">
        <thead>
          <tr>
            <th
              v-for="(cell, k) in node.header"
              :key="k"
              class="border border-theme-border bg-theme-bg-tertiary px-2 py-1 font-semibold"
              :style="{ textAlign: node.align[k] ?? 'left' }">
              <MessageNodes :nodes="cell" :emoji-size="emojiSize" />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, r) in node.rows" :key="r">
            <td
              v-for="(cell, k) in row"
              :key="k"
              class="border border-theme-border px-2 py-1"
              :style="node.align[k] ? { textAlign: node.align[k] } : undefined">
              <MessageNodes :nodes="cell" :emoji-size="emojiSize" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <EmojiGlyph
      v-else-if="node.type === 'emoji'"
      :emoji-ref="`custom:${node.id}`"
      :size="emojiSize"
      pausable
      :title="`:${node.shortcode}:`" />
    <span
      v-else-if="node.type === 'mention' && node.kind === 'user'"
      class="rounded px-0.5 bg-theme-accent/20 text-theme-accent font-medium cursor-pointer hover:underline"
      role="button"
      tabindex="0"
      data-testid="user-mention"
      @click.stop="userProfileStore.openFromEvent(node.id, $event)"
      @keydown.enter.prevent="userProfileStore.openFromEvent(node.id, $event)"
      >@{{ mentionName(node.kind, node.id) }}</span
    >
    <span
      v-else-if="node.type === 'mention'"
      class="rounded px-0.5 bg-theme-accent/20 text-theme-accent font-medium"
      :style="mentionStyle(node.kind, node.id)"
      >@{{ mentionName(node.kind, node.id) }}</span
    >
  </template>
</template>

<script setup lang="ts">
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import SpoilerText from "./SpoilerText.vue"
import { codeToPlain, type MarkupNode } from "@/utils/messageMarkup"
import { handleExternalLinkClick } from "@/utils/externalLink"
import { usePermissionsStore, useUserProfileStore, useUsersStore } from "@/stores"

withDefaults(defineProps<{ nodes: MarkupNode[]; emojiSize?: number }>(), { emojiSize: 22 })
defineOptions({ name: "MessageNodes" })
const usersStore = useUsersStore()
const permissionsStore = usePermissionsStore()
const userProfileStore = useUserProfileStore()

// Mentions always show the current name (renames never touch stored text).
function mentionName(kind: "user" | "role", id: string): string {
  if (kind === "user") {
    return usersStore.displayName(id)
  }
  return permissionsStore.roles.find((r) => r.id === id)?.name ?? "unknown-role"
}

const HEADING_SIZE = { 1: "text-2xl", 2: "text-xl", 3: "text-base" } as const

// Code is literal, but picked mentions are tokens: show them as names.
function codeText(text: string): string {
  return codeToPlain(text, mentionName)
}

// Role pills take the role colour (users keep the accent).
function mentionStyle(kind: "user" | "role", id: string) {
  if (kind !== "role") return undefined
  const color = permissionsStore.roles.find((r) => r.id === id)?.color
  if (!color) return undefined
  return { color, backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)` }
}
</script>

<style scoped>
.md-code {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.875em;
}
</style>
