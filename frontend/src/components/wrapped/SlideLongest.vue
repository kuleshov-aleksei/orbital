<template>
  <SlideFrame :active="active">
    <p class="title">Your longest call</p>
    <h2 class="hero mt-[3cqh]">{{ formatNumber(shown) }}</h2>
    <p class="title mt-[1.5cqh]">{{ headline.unit }}</p>
    <p class="lead">
      {{ formatDuration(voice.longest_seconds) }} to be exact, starting on
      {{ formatDay(voice.longest_date, true) }}.
    </p>
    <template v-if="voice.room_name" #side>
      <p class="lead">Your favourite room</p>
      <p class="title room mt-[1.5cqh]"><EmojiText :text="voice.room_name" /></p>
      <p class="lead">{{ formatDuration(voice.room_seconds) }} spent there.</p>
    </template>
  </SlideFrame>
</template>

<script setup lang="ts">
import { computed } from "vue"
import EmojiText from "@/components/common/EmojiText.vue"
import type { WrappedView } from "@/types/wrapped"
import { formatDay, formatDuration, formatNumber, headlineTime } from "./format"
import SlideFrame from "./SlideFrame.vue"
import { useCountUp } from "./useCountUp"

const props = defineProps<{ view: WrappedView; active: boolean }>()

const voice = computed(() => props.view.voice!)
const headline = computed(() => headlineTime(voice.value.longest_seconds))
const shown = useCountUp(
  () => headline.value.value,
  () => props.active,
)
</script>

<style scoped>
.room {
  overflow-wrap: anywhere;
}
</style>
