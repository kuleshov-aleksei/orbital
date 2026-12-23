<template>
  <div class="relative h-full overflow-hidden">
    <OrbitRings
      class="absolute left-1/2 top-1/2 h-[150cqh] w-[150cqh] -translate-x-1/2 -translate-y-1/2 opacity-15" />
    <SlideFrame :active="active">
      <div class="mx-auto flex max-h-full w-full max-w-[56rem] flex-col items-center text-center">
        <!-- Written by the server owner in the admin panel. Always plain text. -->
        <div
          v-if="view.outro_message"
          class="message"
          :class="size"
          tabindex="0"
          data-wrapped-scroll
          data-testid="wrapped-outro-message">
          {{ view.outro_message }}
        </div>
        <p :class="view.outro_message ? 'lead closing' : 'title'">Here's to {{ view.year + 1 }}</p>
      </div>
    </SlideFrame>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import type { WrappedView } from "@/types/wrapped"
import OrbitRings from "./OrbitRings.vue"
import SlideFrame from "./SlideFrame.vue"

const props = defineProps<{
  view: Pick<WrappedView, "year" | "outro_message">
  active: boolean
}>()

/** Longer messages get smaller text; what still doesn't fit scrolls. */
const size = computed(() => {
  const length = Array.from(props.view.outro_message).length
  const lines = props.view.outro_message.split("\n").length
  if (length <= 90 && lines <= 3) return "short"
  return length <= 320 && lines <= 7 ? "medium" : "long"
})
</script>

<style scoped>
.message {
  max-height: 62cqh;
  overflow-y: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  user-select: text;
  outline: none;
}
.short {
  font-size: min(10cqh, 5cqw);
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.02em;
  text-wrap: balance;
}
.medium {
  font-size: min(5cqh, 2.6cqw);
  font-weight: 500;
  line-height: 1.45;
}
.long {
  font-size: max(1.0625rem, min(3cqh, 1.6cqw));
  line-height: 1.6;
}
.closing {
  flex-shrink: 0;
}
</style>
