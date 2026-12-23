<template>
  <SlideFrame :active="active">
    <h2 class="title">
      You joined a call {{ voice.joins === 1 ? "once" : `${formatNumber(voice.joins)} times` }}
    </h2>
    <StatList class="mt-[6cqh]" :stats="stats" />
    <template #side
      ><DayHeatmap :days="voice.days" :from="view.since" :year="view.year"
    /></template>
  </SlideFrame>
</template>

<script setup lang="ts">
import { computed } from "vue"
import type { WrappedView } from "@/types/wrapped"
import DayHeatmap from "./DayHeatmap.vue"
import { formatNumber, plural } from "./format"
import SlideFrame from "./SlideFrame.vue"
import StatList from "./StatList.vue"

const props = defineProps<{ view: WrappedView; active: boolean }>()

const voice = computed(() => props.view.voice!)
const stats = computed(() => {
  const list = [{ label: "with at least one call", value: plural(voice.value.active_days, "day") }]
  if (voice.value.longest_streak > 1) {
    list.push({ label: "longest streak", value: `${voice.value.longest_streak} days in a row` })
  }
  return list
})
</script>
