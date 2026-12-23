<template>
  <SlideFrame :active="active">
    <div>
      <h2 class="title">Meanwhile, Orbital grew to {{ formatNumber(shown) }} lines of code</h2>
      <p class="lead">
        In {{ ageDays }} days since {{ formatDay(devStats.first_commit) }}:
        {{ formatNumber(devStats.commits) }} commits and
        {{ formatNumber(devStats.releases) }} releases.
      </p>
      <div class="mt-[4cqh] flex items-stretch gap-8">
        <div class="h-[46cqh] min-w-0 flex-1"><LinesChart v-if="active || drawn" /></div>
        <!-- Same order as the bands, top to bottom, with today's size. -->
        <ul class="legend note flex flex-col justify-center gap-3">
          <li v-for="l in legend" :key="l.name" class="flex items-center gap-3">
            <i :style="{ backgroundColor: l.color }"></i>
            <span class="flex-1">{{ l.name }}</span>
            <span class="tabular-nums text-theme-text-primary">{{ formatNumber(l.lines) }}</span>
          </li>
        </ul>
      </div>
      <p class="note mt-4">
        Code without blank lines and comments, as of {{ formatDay(devStats.as_of) }}.
      </p>
    </div>
  </SlideFrame>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import type { WrappedView } from "@/types/wrapped"
import devStats from "./devStats.json"
import { formatDay, formatNumber } from "./format"
import LinesChart from "./LinesChart.vue"
import { LANGUAGE_COLORS } from "./languageColors"
import SlideFrame from "./SlideFrame.vue"
import { useCountUp } from "./useCountUp"

const props = defineProps<{ view: WrappedView; active: boolean }>()

const drawn = ref(false)
watch(
  () => props.active,
  (on) => (drawn.value ||= on),
  { immediate: true },
)

const today = devStats.points[devStats.points.length - 1].lines
const legend = devStats.languages
  .map((name, i) => ({ name, lines: today[i], color: LANGUAGE_COLORS[i] }))
  .reverse()
const total = computed(() => today.reduce((a, b) => a + b, 0))
const ageDays = Math.round(
  (Date.parse(devStats.as_of) - Date.parse(devStats.first_commit)) / 86_400_000,
)
const shown = useCountUp(
  () => total.value,
  () => props.active,
)
</script>

<style scoped>
.legend {
  width: 11rem;
}
.legend i {
  width: 0.875rem;
  height: 0.875rem;
  border-radius: 4px;
}
</style>
