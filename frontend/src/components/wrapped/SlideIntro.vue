<template>
  <div class="relative h-full overflow-hidden">
    <OrbitRings class="absolute right-[-12vh] top-1/2 h-[125vh] w-[125vh] -translate-y-1/2" />
    <SlideFrame :active="active">
      <div class="max-w-[62%]">
        <h2 class="title big">
          {{ userStore.nickname }}, this was your {{ view.year }} on Orbital
        </h2>
        <p v-if="view.voice || view.chat?.messages" class="lead">
          <template v-if="view.since">
            Calls are counted since {{ formatDay(view.since) }}, when Orbital started keeping call
            history.
          </template>
          Only you can see these numbers.
        </p>
        <p v-else class="lead">
          There isn't much to show for you yet, but here is what happened to Orbital itself.
        </p>
        <p class="note mt-8 flex items-center gap-2">
          <PhArrowRight class="w-5 h-5" /> Use the arrow keys or scroll
        </p>
      </div>
    </SlideFrame>
  </div>
</template>

<script setup lang="ts">
import { PhArrowRight } from "@phosphor-icons/vue"
import { useUserStore } from "@/stores"
import type { WrappedView } from "@/types/wrapped"
import { formatDay } from "./format"
import OrbitRings from "./OrbitRings.vue"
import SlideFrame from "./SlideFrame.vue"

defineProps<{ view: WrappedView; active: boolean }>()
const userStore = useUserStore()
</script>

<style scoped>
.title.big {
  font-size: min(13cqh, 6.5cqw);
  font-weight: 800;
  overflow-wrap: anywhere;
}
</style>
