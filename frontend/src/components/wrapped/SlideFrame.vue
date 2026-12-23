<template>
  <div class="frame" :class="{ split: !!$slots.side, on: active }">
    <div class="main"><slot /></div>
    <div v-if="$slots.side" class="side"><slot name="side" /></div>
  </div>
</template>

<script setup lang="ts">
// Layout and type sizes shared by the Wrapped slides: a statement on the left
// and, on most slides, its chart on the right. Sizes follow the slide's own
// box (container units), so the admin preview is a true miniature.
defineProps<{ active: boolean }>()
</script>

<style scoped>
.frame {
  container-type: size;
  position: relative;
  display: grid;
  height: 100%;
  align-items: center;
  gap: 5%;
  padding: 4.5rem max(6.5rem, 9%) 7rem;
}
.split {
  grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
}
.main,
.side {
  min-width: 0;
  opacity: 0;
  transform: translateX(3rem);
  transition:
    opacity 500ms ease-out,
    transform 700ms cubic-bezier(0.22, 0.8, 0.2, 1);
}
.on > .main,
.on > .side {
  opacity: 1;
  transform: none;
}
.on > .side {
  transition-delay: 150ms;
}
.frame :deep(.hero) {
  font-size: min(30cqh, 15cqw);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.045em;
}
.frame :deep(.title) {
  font-size: min(9.5cqh, 5cqw);
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.025em;
  text-wrap: balance;
}
.frame :deep(.lead) {
  margin-top: 3cqh;
  max-width: 34em;
  font-size: max(1.0625rem, min(3.2cqh, 1.8cqw));
  line-height: 1.5;
  color: var(--orb-text-secondary);
}
.frame :deep(.note) {
  font-size: max(0.875rem, min(2.2cqh, 1.3cqw));
  color: var(--orb-text-muted);
}
.frame :deep(.figure) {
  font-size: min(10cqh, 5cqw);
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.025em;
}
@media (prefers-reduced-motion: reduce) {
  .main,
  .side {
    transform: none;
    transition: none;
  }
}
</style>
