<template>
  <SlideFrame :active="active">
    <h2>
      <span class="hero block">{{ formatNumber(shown) }}</span>
      <span class="title block mt-[1.5cqh]">{{ headline.unit }} in voice</span>
    </h2>
    <p v-if="days" class="lead">That's {{ days }} without a break.</p>
    <template #side>
      <p class="title">
        {{ share === 0 ? "All of it on your own" : `${share}% of it in good company` }}
      </p>
      <div
        class="meter"
        role="img"
        :aria-label="`${formatDuration(voice.company_seconds)} with others, ${formatDuration(alone)} alone`">
        <div class="fill" :style="{ width: active ? `${share}%` : '0%' }"></div>
      </div>
      <div class="lead flex justify-between gap-6">
        <span>{{ formatDuration(voice.company_seconds) }} with others</span>
        <span v-if="alone >= 60" class="text-right">{{ formatDuration(alone) }} alone</span>
      </div>
    </template>
  </SlideFrame>
</template>

<script setup lang="ts">
import { computed } from "vue"
import type { WrappedView } from "@/types/wrapped"
import { formatDuration, formatNumber, headlineTime, inDays } from "./format"
import SlideFrame from "./SlideFrame.vue"
import { useCountUp } from "./useCountUp"

const props = defineProps<{ view: WrappedView; active: boolean }>()

const voice = computed(() => props.view.voice!)
const headline = computed(() => headlineTime(voice.value.seconds))
const days = computed(() => inDays(voice.value.seconds))
const alone = computed(() => voice.value.seconds - voice.value.company_seconds)
const share = computed(() => Math.round((voice.value.company_seconds / voice.value.seconds) * 100))
const shown = useCountUp(
  () => headline.value.value,
  () => props.active,
)
</script>

<style scoped>
.meter {
  height: 1rem;
  margin-top: 5cqh;
  overflow: hidden;
  border-radius: 9999px;
  background-color: var(--orb-bg-tertiary);
}
.fill {
  height: 100%;
  border-radius: 9999px;
  background-color: var(--orb-text-link);
  transition: width 1100ms cubic-bezier(0.22, 0.8, 0.2, 1) 250ms;
}
@media (prefers-reduced-motion: reduce) {
  .fill {
    transition: none;
  }
}
</style>
