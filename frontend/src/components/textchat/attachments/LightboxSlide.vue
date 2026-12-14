<template>
  <!-- Frame: sized to the fitted image (position, size and transform come from the
       lightbox), so a grid tile's object-cover crop grows into it without distortion.
       Layers, bottom to top: the tile's own image (instant), the thumbnail, then the
       original once loaded. -->
  <div
    class="absolute overflow-hidden"
    :class="active ? 'z-10' : 'z-0'"
    :data-active="active ? '' : undefined"
    :aria-hidden="active ? undefined : 'true'">
    <img
      v-if="placeholderSrc"
      :src="placeholderSrc"
      alt=""
      aria-hidden="true"
      :class="[layer, fitClass]"
      draggable="false" />
    <img
      v-if="thumbUrl && !originalLoaded"
      :src="thumbUrl"
      alt=""
      aria-hidden="true"
      :class="[layer, fitClass]"
      draggable="false" />
    <img
      v-if="url"
      :src="url"
      :alt="active ? attachment.filename : ''"
      :class="[layer, fitClass, { 'opacity-0': !originalLoaded }]"
      draggable="false"
      @load="onImageLoad"
      @error="onError" />
    <PhSpinner
      v-if="!url && !thumbUrl && !placeholderSrc"
      class="absolute inset-0 m-auto w-8 h-8 text-theme-text-primary/60 animate-spin" />
  </div>
</template>

<script setup lang="ts">
// One image of AttachmentLightbox. An instance shows a single attachment for its
// whole life (the lightbox keys slides by id), so its URLs never point at another
// image while a new one resolves.
import { computed, ref } from "vue"
import { PhSpinner } from "@phosphor-icons/vue"
import { useAttachmentUrl } from "@/services/attachments/urls"
import { isMediaCached, mediaKey } from "@/services/attachments/mediaCache"
import type { TextAttachment } from "@/types/textChat"
import type { Size } from "./lightboxLayout"

const props = defineProps<{
  attachment: TextAttachment
  /** The frame has the image's exact aspect ratio (cover), or fills the stage (contain). */
  exact: boolean
  /** The grid tile's already-decoded image, shown until better layers load. */
  placeholderSrc?: string | null
  /** The image the lightbox is showing (the others wait beside it). */
  active: boolean
}>()
const emit = defineEmits<{ natural: [size: Size]; loaded: [] }>()

const layer = "absolute inset-0 w-full h-full select-none"
const fitClass = computed(() => (props.exact ? "object-cover" : "object-contain"))

const { url, onError } = useAttachmentUrl(
  () => props.attachment.id,
  () => "original",
)
// Progressive loading: the thumbnail fills in while the original downloads. Skipped
// when the original is already cached on the device (it loads at once).
const showThumb =
  !!props.attachment.has_thumb && !isMediaCached(mediaKey(props.attachment.id, "original"))
const { url: thumbUrl } = useAttachmentUrl(
  () => (showThumb ? props.attachment.id : null),
  () => "thumb",
)

const originalLoaded = ref(false)
function onImageLoad(e: Event) {
  const img = e.target as HTMLImageElement
  emit("natural", { w: img.naturalWidth, h: img.naturalHeight })
  originalLoaded.value = true
  emit("loaded")
}
</script>
