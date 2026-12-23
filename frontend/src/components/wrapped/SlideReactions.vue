<template>
  <SlideFrame :active="active">
    <template v-if="chat.reactions_given">
      <h2>
        <span class="hero block">{{ formatNumber(shown) }}</span>
        <span class="title block mt-[1.5cqh]">{{
          chat.reactions_given === 1 ? "reaction left" : "reactions left"
        }}</span>
      </h2>
      <p v-if="chat.reactions_received" class="lead">
        And {{ formatNumber(chat.reactions_received) }} received from others.
      </p>
    </template>
    <h2 v-else class="title">
      Your messages got {{ plural(chat.reactions_received, "reaction") }}
    </h2>
    <template v-if="top.length" #side>
      <div class="flex items-center gap-[5cqw]">
        <EmojiGlyph :emoji-ref="top[0].emoji" :size="emojiSize" />
        <div>
          <p class="title">Your favourite</p>
          <p class="lead">Used {{ plural(top[0].count, "time") }}.</p>
        </div>
      </div>
      <ul v-if="top.length > 1" class="mt-[8cqh] flex flex-wrap gap-x-10 gap-y-4">
        <li v-for="e in top.slice(1)" :key="e.emoji" class="flex items-center gap-3">
          <EmojiGlyph :emoji-ref="e.emoji" :size="40" />
          <span class="title count">{{ formatNumber(e.count) }}</span>
        </li>
      </ul>
    </template>
  </SlideFrame>
</template>

<script setup lang="ts">
import { computed } from "vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import { resolveEmoji } from "@/services/emoji"
import type { WrappedView } from "@/types/wrapped"
import { formatNumber, plural } from "./format"
import SlideFrame from "./SlideFrame.vue"
import { useCountUp } from "./useCountUp"

const props = defineProps<{ view: WrappedView; active: boolean }>()

const chat = computed(() => props.view.chat!)
// Custom emojis deleted from the server don't resolve: the next one moves up.
const top = computed(() => chat.value.emojis.filter((e) => resolveEmoji(e.emoji)).slice(0, 5))
const emojiSize = Math.round(Math.min(window.innerHeight * 0.24, 220))
const shown = useCountUp(
  () => chat.value.reactions_given,
  () => props.active,
)
</script>

<style scoped>
.count {
  font-size: min(5cqh, 2.6cqw);
}
</style>
