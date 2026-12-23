<template>
  <svg viewBox="-100 -100 200 200" aria-hidden="true">
    <g v-for="ring in RINGS" :key="ring.r" class="ring" :style="{ animationDuration: ring.time }">
      <circle class="path" :r="ring.r" />
      <circle class="planet" :r="ring.size" :cx="ring.r" :style="{ fill: ring.color }" />
    </g>
    <circle class="sun" r="13" />
  </svg>
</template>

<script setup lang="ts">
const RINGS = [
  { r: 30, size: 2.5, time: "24s", color: "var(--orb-text-secondary)" },
  { r: 50, size: 5, time: "46s", color: "var(--orb-text-link)" },
  { r: 71, size: 3.5, time: "80s", color: "var(--orb-warning)" },
  { r: 93, size: 4.5, time: "130s", color: "var(--orb-success)" },
]
</script>

<style scoped>
.path {
  fill: none;
  stroke: var(--orb-bg-tertiary);
  stroke-width: 0.35;
}
.sun {
  fill: var(--orb-accent);
}
.ring {
  animation: orbit linear infinite;
}
.ring:nth-child(1) {
  animation-delay: -5s;
}
.ring:nth-child(2) {
  animation-delay: -25s;
}
.ring:nth-child(3) {
  animation-delay: -33s;
}
.ring:nth-child(4) {
  animation-delay: -78s;
}
@keyframes orbit {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ring {
    animation-play-state: paused;
  }
}
</style>
