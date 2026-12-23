<template>
  <nav class="orbit" aria-label="Slides">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 90 Q50 -50 100 90" />
    </svg>
    <button
      v-for="(title, i) in titles"
      :key="title"
      type="button"
      class="stop"
      :class="{ passed: i < index }"
      :style="place(i)"
      :title="title"
      :aria-label="title"
      :aria-current="i === index ? 'step' : undefined"
      @click="emit('go', i)"></button>
    <span class="planet" :style="place(index)" aria-hidden="true"></span>
  </nav>
</template>

<script setup lang="ts">
// Slide navigation: a planet that travels along an orbit, one stop per slide.
const props = defineProps<{ titles: string[]; index: number }>()
const emit = defineEmits<{ go: [index: number] }>()

/** A point on the arc drawn above (quadratic curve, 90% to 20% of the height). */
function place(i: number) {
  const x = i / Math.max(props.titles.length - 1, 1)
  return { left: `${x * 100}%`, top: `${90 - 280 * x * (1 - x)}%` }
}
</script>

<style scoped>
.orbit {
  width: min(34rem, 50vw);
  height: 2.5rem;
}
svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}
path {
  fill: none;
  stroke: var(--orb-bg-hover);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
.stop,
.planet {
  position: absolute;
  transform: translate(-50%, -50%);
  border-radius: 9999px;
}
/* The button is bigger than its dot, so it is easy to hit. */
.stop {
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
}
.stop::before {
  content: "";
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 9999px;
  background-color: var(--orb-bg-strong);
  box-shadow: 0 0 0 4px var(--orb-bg-primary);
}
.stop.passed::before {
  background-color: var(--orb-text-link);
}
.stop:hover::before {
  background-color: var(--orb-text-primary);
}
.planet {
  width: 1.25rem;
  height: 1.25rem;
  background-color: var(--orb-text-link);
  box-shadow: 0 0 0 5px var(--orb-bg-primary);
  pointer-events: none;
  transition:
    left 700ms cubic-bezier(0.22, 0.8, 0.2, 1),
    top 700ms cubic-bezier(0.22, 0.8, 0.2, 1);
}
@media (prefers-reduced-motion: reduce) {
  .planet {
    transition: none;
  }
}
</style>
