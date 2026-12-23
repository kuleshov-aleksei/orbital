<template>
  <figure>
    <figcaption class="note mb-3">Time in calls, day by day</figcaption>
    <div class="grid-wrap" :style="{ '--weeks': weeks }">
      <span
        v-for="m in months"
        :key="m.label"
        class="note month"
        :style="{ gridColumn: `${m.week + 2} / span 3` }"
        >{{ m.label }}</span
      >
      <span
        v-for="(name, i) in ['Mon', '', 'Wed', '', 'Fri', '', 'Sun']"
        :key="i"
        class="note weekday"
        :style="{ gridRow: i + 2 }"
        >{{ name }}</span
      >
      <div
        v-for="cell in cells"
        :key="cell.date"
        class="cell"
        :data-level="cell.level"
        :style="{ gridColumn: cell.week + 2, gridRow: cell.weekday + 2 }"
        role="img"
        :aria-label="`${formatDay(cell.date)}: ${cell.text}`"
        @pointerenter="hovered = cell"
        @pointerleave="hovered = null"></div>
    </div>
    <div class="note mt-4 flex h-6 items-center justify-between">
      <span
        ><template v-if="hovered"
          ><strong class="text-theme-text-primary">{{ hovered.text }}</strong> on
          {{ formatDay(hovered.date, true) }}</template
        ></span
      >
      <span class="flex items-center gap-1.5">
        Less <i v-for="l in 5" :key="l" class="cell key" :data-level="l - 1"></i> More
      </span>
    </div>
  </figure>
</template>

<script setup lang="ts">
import { computed, ref } from "vue"
import type { WrappedDay } from "@/types/wrapped"
import { formatDay, formatDuration } from "./format"

const props = defineProps<{ days: WrappedDay[]; from: string; year: number }>()

interface Cell {
  date: string
  week: number
  weekday: number
  level: number
  text: string
}

const DAY_MS = 86_400_000
const hovered = ref<Cell | null>(null)

const cells = computed<Cell[]>(() => {
  const seconds = new Map(props.days.map((d) => [d.date, d.seconds]))
  const max = Math.max(...seconds.values(), 1)
  const start = Date.parse(props.from || props.days[0].date)
  const lastCall = Date.parse(props.days[props.days.length - 1].date)
  const end = Math.max(lastCall, Math.min(Date.now(), Date.parse(`${props.year}-12-31`)))
  const firstWeekday = (new Date(start).getUTCDay() + 6) % 7
  const out: Cell[] = []
  for (let t = start, i = firstWeekday; t <= end; t += DAY_MS, i++) {
    const date = new Date(t).toISOString().slice(0, 10)
    const value = seconds.get(date) ?? 0
    out.push({
      date,
      week: Math.floor(i / 7),
      weekday: i % 7,
      level: value === 0 ? 0 : Math.ceil((value / max) * 4),
      text: value === 0 ? "No calls" : formatDuration(value),
    })
  }
  return out
})
const weeks = computed(() => (cells.value[cells.value.length - 1]?.week ?? 0) + 1)

/** Each month is named above the week its first day falls in. */
const months = computed(() =>
  cells.value
    .filter((c, i) => c.date.endsWith("-01") || (i === 0 && Number(c.date.slice(8)) < 16))
    .map((c) => ({
      week: c.week,
      label: new Date(c.date).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }),
    })),
)
</script>

<style scoped>
.grid-wrap {
  display: grid;
  grid-template-columns: 2.75rem repeat(var(--weeks), minmax(0, 2.5rem));
  gap: 4px;
}
.month {
  grid-row: 1;
  white-space: nowrap;
}
.weekday {
  grid-column: 1;
  align-self: center;
  line-height: 1;
}
.cell {
  aspect-ratio: 1;
  border-radius: 4px;
  background-color: color-mix(
    in oklab,
    var(--orb-text-link) var(--mix, 0%),
    var(--orb-bg-secondary)
  );
}
.cell[data-level="1"] {
  --mix: 30%;
}
.cell[data-level="2"] {
  --mix: 52%;
}
.cell[data-level="3"] {
  --mix: 75%;
}
.cell[data-level="4"] {
  --mix: 100%;
}
.cell:not(.key):hover {
  outline: 2px solid var(--orb-text-primary);
}
.key {
  width: 0.875rem;
}
</style>
