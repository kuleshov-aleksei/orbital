<template>
  <figure>
    <figcaption class="note mb-3">{{ title }}</figcaption>
    <div class="plot" :style="{ height }">
      <div
        v-for="(value, i) in values"
        :key="i"
        class="slot"
        tabindex="0"
        role="img"
        :aria-label="`${names[i]}: ${formatDuration(value)}`"
        @pointerenter="hovered = i"
        @pointerleave="hovered = null"
        @focus="hovered = i"
        @blur="hovered = null">
        <div
          class="bar"
          :class="{ peak: i === peak }"
          :style="{ height: active ? `${(value / max) * 100}%` : '0%' }"></div>
        <div v-if="hovered === i" class="tip" :class="tipSide(i)">
          <strong>{{ formatDuration(value) }}</strong>
          <span>{{ names[i] }}</span>
        </div>
      </div>
    </div>
    <div class="ticks note" aria-hidden="true">
      <span v-for="(tick, i) in ticks" :key="i">{{ tick }}</span>
    </div>
  </figure>
</template>

<script setup lang="ts">
import { computed, ref } from "vue"
import { formatDuration } from "./format"

const props = defineProps<{
  title: string
  /** Seconds per column. */
  values: number[]
  /** Full column names, for the tooltip. */
  names: string[]
  /** Axis labels, one per column ("" = none). */
  ticks: string[]
  height: string
  active: boolean
}>()

const hovered = ref<number | null>(null)
const max = computed(() => Math.max(...props.values, 1))
const peak = computed(() => props.values.indexOf(max.value))

/** Keeps the tooltip of the outer columns inside the chart. */
function tipSide(i: number): string {
  if (i < 2) return "tip-start"
  return i >= props.values.length - 2 ? "tip-end" : ""
}
</script>

<style scoped>
.plot {
  display: flex;
  border-bottom: 1px solid var(--orb-bg-hover);
}
.slot {
  position: relative;
  display: flex;
  flex: 1;
  align-items: flex-end;
  justify-content: center;
  height: 100%;
  padding: 0 1px;
  outline: none;
}
.bar {
  width: 100%;
  max-width: 24px;
  border-radius: 4px 4px 0 0;
  background-color: var(--orb-accent);
  transition: height 900ms cubic-bezier(0.22, 0.8, 0.2, 1) 200ms;
}
.bar.peak {
  background-color: var(--orb-text-link);
}
.slot:hover .bar,
.slot:focus-visible .bar {
  filter: brightness(1.25);
}
.ticks {
  display: flex;
  margin-top: 0.5rem;
}
.ticks span {
  flex: 1;
  width: 0;
  display: flex;
  justify-content: center;
  white-space: nowrap;
}
.tip {
  position: absolute;
  z-index: 1;
  bottom: calc(100% + 0.25rem);
  left: 50%;
  display: flex;
  flex-direction: column;
  transform: translateX(-50%);
  padding: 0.5rem 0.75rem;
  border-radius: 0.5rem;
  background-color: var(--orb-bg-tertiary);
  font-size: 0.875rem;
  line-height: 1.35;
  white-space: nowrap;
  pointer-events: none;
}
.tip span {
  color: var(--orb-text-secondary);
}
.tip-start {
  left: 0;
  transform: none;
}
.tip-end {
  right: 0;
  left: auto;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .bar {
    transition: none;
  }
}
</style>
