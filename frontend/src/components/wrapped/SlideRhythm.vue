<template>
  <SlideFrame :active="active">
    <h2 class="title">{{ title }}</h2>
    <p class="lead">
      Your busiest hour starts at {{ formatHour(peakHour) }}, your busiest day is
      {{ WEEKDAYS[peakDay] }}.
    </p>
    <p v-if="voice.night_seconds >= 1800" class="lead">
      {{ formatDuration(voice.night_seconds) }} of your calls happened between midnight and 6 in the
      morning.
    </p>
    <template #side>
      <ColumnChart
        title="Total time by hour of the day"
        :values="voice.hours"
        :names="hourNames"
        :ticks="hourTicks"
        height="26cqh"
        :active="active" />
      <ColumnChart
        class="mt-[6cqh]"
        title="Total time by day of the week"
        :values="voice.weekdays"
        :names="WEEKDAYS"
        :ticks="WEEKDAYS.map((d) => d.slice(0, 3))"
        height="18cqh"
        :active="active" />
    </template>
  </SlideFrame>
</template>

<script setup lang="ts">
import { computed } from "vue"
import type { WrappedView } from "@/types/wrapped"
import ColumnChart from "./ColumnChart.vue"
import { formatDuration, formatHour } from "./format"
import SlideFrame from "./SlideFrame.vue"

const props = defineProps<{ view: WrappedView; active: boolean }>()

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

const voice = computed(() => props.view.voice!)
const indexOfMax = (values: number[]) => values.indexOf(Math.max(...values))
const peakHour = computed(() => indexOfMax(voice.value.hours))
const peakDay = computed(() => indexOfMax(voice.value.weekdays))
const title = computed(() => {
  const h = peakHour.value
  if (h < 6) return "You come alive at night"
  if (h < 12) return "You are a morning person"
  return h < 18 ? "Afternoons are your time" : "Evenings are your time"
})
const hourNames = Array.from({ length: 24 }, (_, h) => `${formatHour(h)} to ${formatHour(h + 1)}`)
const hourTicks = Array.from({ length: 24 }, (_, h) => (h % 6 === 0 ? formatHour(h) : ""))
</script>
