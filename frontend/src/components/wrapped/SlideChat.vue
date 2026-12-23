<template>
  <SlideFrame :active="active">
    <h2>
      <span class="hero block">{{ formatNumber(shown) }}</span>
      <span class="title block mt-[1.5cqh]"
        >{{ chat.messages === 1 ? "message" : "messages" }} in text channels</span
      >
    </h2>
    <p class="lead">Direct messages are not counted.</p>
    <template v-if="stats.length" #side><StatList :stats="stats" /></template>
  </SlideFrame>
</template>

<script setup lang="ts">
import { computed } from "vue"
import type { WrappedView } from "@/types/wrapped"
import { formatDay, formatNumber, plural } from "./format"
import SlideFrame from "./SlideFrame.vue"
import StatList from "./StatList.vue"
import { useCountUp } from "./useCountUp"

const props = defineProps<{ view: WrappedView; active: boolean }>()

const chat = computed(() => props.view.chat!)
const stats = computed(() => {
  const { busiest_count, busiest_date, gifs, files } = chat.value
  const list = []
  if (busiest_count > 1) {
    list.push({
      label: `on ${formatDay(busiest_date)}, your chattiest day`,
      value: plural(busiest_count, "message"),
    })
  }
  if (files) list.push({ label: "pictures, videos and other files", value: plural(files, "file") })
  if (gifs) list.push({ label: "when words weren't enough", value: plural(gifs, "GIF") })
  return list
})
const shown = useCountUp(
  () => chat.value.messages,
  () => props.active,
)
</script>
