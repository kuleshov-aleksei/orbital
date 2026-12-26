<template>
  <!-- Our copy of an outside picture. Until there is one (or without file
       storage) only the link shows: loading the URL itself would hand the
       viewer's address to the sender's server. -->
  <a
    :href="image.url"
    target="_blank"
    rel="noopener noreferrer nofollow"
    :class="
      src
        ? 'relative block overflow-hidden rounded-md bg-theme-bg-tertiary max-w-full'
        : 'text-sm text-theme-accent hover:underline break-all'
    "
    :style="src ? box : undefined"
    data-testid="component-image"
    @click="handleExternalLinkClick($event, image.url)"
    @auxclick="handleExternalLinkClick($event, image.url)">
    <template v-if="!src">{{ image.url }}</template>
    <MediaHoldCover v-else-if="held" @load="release" />
    <img
      v-else
      :src="src"
      alt="Image"
      :width="image.width"
      :height="image.height"
      class="w-full h-full object-contain"
      loading="lazy"
      draggable="false" />
  </a>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { resolveUrl } from "@/services/api"
import { handleExternalLinkClick } from "@/utils/externalLink"
import { useMediaHold } from "@/composables/useDataSaver"
import MediaHoldCover from "../MediaHoldCover.vue"
import type { TextComponent } from "@/types/textChat"

const props = defineProps<{ image: Extract<TextComponent, { type: "image" }> }>()

const src = computed(() =>
  props.image.image_id ? resolveUrl(`/api/embeds/${props.image.image_id}/image`) : "",
)
const { held, release } = useMediaHold()
const box = computed(() => ({
  width: `${props.image.width || 480}px`,
  aspectRatio: `${props.image.width || 16} / ${props.image.height || 9}`,
}))
</script>
