<template>
  <button
    type="button"
    class="orb-button orb-button-secondary relative block overflow-hidden rounded-lg bg-theme-bg-tertiary border border-theme-border/60 focus-visible:ring-2 focus-visible:ring-theme-accent"
    :style="boxStyle"
    :aria-label="
      hidden
        ? 'Spoiler image, press to reveal'
        : held
          ? `Load image ${attachment.filename}`
          : `Open image ${attachment.filename}`
    "
    data-testid="attachment-image"
    :data-attachment-id="attachment.id"
    :data-spoiler="hidden ? 'hidden' : undefined"
    @click="onClick"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
    @contextmenu.prevent="$emit('menu', $event)">
    <img
      v-if="url"
      :src="url"
      :alt="hidden ? '' : attachment.description || attachment.filename"
      class="w-full h-full object-cover"
      :class="{ 'opacity-0': !loaded, 'blur-2xl scale-125': hidden }"
      draggable="false"
      @load="loaded = true"
      @error="onError" />
    <div
      v-if="!loaded && !held"
      class="absolute inset-0 flex items-center justify-center text-theme-text-muted">
      <PhImageBroken v-if="gone" class="w-6 h-6" />
      <PhImage v-else class="w-6 h-6 animate-pulse" />
    </div>
    <SpoilerCover v-if="hidden" :interactive="false" />
    <MediaHoldCover
      v-else-if="held"
      :kind="isGif ? 'gif' : 'image'"
      :size="attachment.size"
      :interactive="false" />
    <span
      v-else-if="isGif && showStill"
      class="absolute bottom-1.5 left-1.5 px-1.5 rounded bg-black/60 text-[10px] font-bold text-white tracking-wide"
      >GIF</span
    >
  </button>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { PhImage, PhImageBroken } from "@phosphor-icons/vue"
import SpoilerCover from "./SpoilerCover.vue"
import MediaHoldCover from "../MediaHoldCover.vue"
import { useMediaHold } from "@/composables/useDataSaver"
import { mediaKey } from "@/services/attachments/mediaCache"
import { useAttachmentUrl } from "@/services/attachments/urls"
import { useAppSettingsStore } from "@/stores/appSettings"
import type { TextAttachment } from "@/types/textChat"

const props = withDefaults(
  defineProps<{
    attachment: TextAttachment
    /** Single image: sized by aspect ratio; otherwise a square grid cell. */
    single?: boolean
    /** An unrevealed spoiler: blurred, a click reveals instead of opening. */
    hidden?: boolean
  }>(),
  { single: false, hidden: false },
)

const emit = defineEmits<{ open: []; reveal: []; menu: [event: MouseEvent] }>()

const appSettings = useAppSettingsStore()
const hovered = ref(false)
const loaded = ref(false)

const isGif = computed(() => props.attachment.mime === "image/gif")
// GIFs play unless motion is reduced (then the still thumbnail, animated on hover).
// A hidden spoiler never animates (the still thumbnail, blurred).
const showStill = computed(
  () => isGif.value && (props.hidden || (appSettings.reduceEmojiMotion && !hovered.value)),
)
const variant = computed(() =>
  isGif.value && !showStill.value ? "original" : props.attachment.has_thumb ? "thumb" : "original",
)

// Data saver: nothing is fetched (not even the presigned URL) until a tap,
// unless the file is already in the on-device media cache.
const { held, release } = useMediaHold(() => mediaKey(props.attachment.id, variant.value))

const { url, gone, onError } = useAttachmentUrl(
  () => (held.value ? null : props.attachment.id),
  () => variant.value,
)

// A held tile loads on the first click (revealing a spoiler loads it too);
// opening the lightbox is the next click.
function onClick() {
  if (props.hidden) {
    release()
    emit("reveal")
  } else if (held.value) {
    release()
  } else {
    emit("open")
  }
}
watch(variant, () => (loaded.value = false))

const MAX_W = 400
const MAX_H = 300
const boxStyle = computed(() => {
  if (!props.single) return { width: "100%", aspectRatio: "1 / 1" }
  const w = props.attachment.width || MAX_W
  const h = props.attachment.height || MAX_H
  const scale = Math.min(1, MAX_W / w, MAX_H / h)
  // The minimum keeps the corner "⋯" button off the tile's centre, so a tiny
  // image still opens on click.
  return {
    width: `${Math.max(96, Math.round(w * scale))}px`,
    minHeight: "64px",
    maxWidth: "100%",
    aspectRatio: `${w} / ${h}`,
  }
})
</script>
