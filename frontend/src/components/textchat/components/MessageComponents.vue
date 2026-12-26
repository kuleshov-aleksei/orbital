<template>
  <!-- A bot message's components. Renders itself
       for the children of containers and rows. -->
  <div :class="nested ? 'contents' : 'orb-bot-components mt-1.5 flex flex-col gap-2 max-w-[560px]'">
    <template v-for="(c, i) in components" :key="i">
      <div
        v-if="c.type === 'container'"
        class="orb-bot-container flex flex-col gap-2 rounded-lg border border-theme-border bg-theme-bg-secondary px-3 py-2.5"
        :style="accentStyle(c.accent_color)"
        data-testid="bot-container">
        <MessageComponents :components="c.children" :ctx="ctx" nested />
      </div>

      <div v-else-if="c.type === 'row'" class="flex flex-wrap gap-2" data-testid="bot-row">
        <MessageComponents :components="c.children" :ctx="ctx" nested />
      </div>

      <MessageContent v-else-if="c.type === 'text'" :content="c.content" />

      <div
        v-else-if="c.type === 'separator'"
        :class="[
          c.spacing === 'large' ? 'my-2' : 'my-0.5',
          c.divider ? 'border-t border-theme-border' : '',
        ]"
        role="separator" />

      <button
        v-else-if="c.type === 'button'"
        type="button"
        class="orb-button orb-bot-button inline-flex items-center gap-1.5 min-h-8 max-w-full px-3 py-1 rounded-md text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        :class="[buttonClass(c.style), isBusy(c) ? 'orb-bot-button-busy' : '']"
        :disabled="c.disabled || ctx.pending || isBusy(c)"
        :aria-busy="isBusy(c) || undefined"
        :title="c.style === 'link' && c.url ? c.url : undefined"
        :data-style="c.style"
        data-testid="bot-button"
        @click="press(c)">
        <EmojiGlyph v-if="c.emoji" :emoji-ref="c.emoji" :size="18" />
        <span v-if="c.label" class="truncate">{{ c.label }}</span>
        <PhArrowSquareOut v-if="c.style === 'link'" class="w-3.5 h-3.5 flex-shrink-0" />
      </button>

      <MessageAttachments
        v-else-if="c.type === 'media_gallery'"
        :attachments="galleryFiles(c.items)"
        :is-own="ctx.isOwn"
        :can-manage="ctx.canManage"
        :pending="ctx.pending"
        data-testid="bot-media-gallery" />

      <ComponentImage v-else-if="c.type === 'image'" :image="c" />

      <p v-else class="text-xs italic text-theme-text-muted" data-testid="bot-component-unknown">
        This message needs a newer version of the app.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { PhArrowSquareOut } from "@phosphor-icons/vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import ComponentImage from "./ComponentImage.vue"
import MessageContent from "../MessageContent.vue"
import MessageAttachments from "../attachments/MessageAttachments.vue"
import { useBotInteractionsStore } from "@/stores/botInteractions"
import { useExternalLinkStore } from "@/stores/externalLink"
import type {
  TextAttachment,
  TextButtonStyle,
  TextComponent,
  TextGalleryItem,
} from "@/types/textChat"
import type { BotComponentContext } from "./context"

const props = withDefaults(
  defineProps<{
    components: TextComponent[]
    ctx: BotComponentContext
    /** Children of a container or row: no wrapper of its own. */
    nested?: boolean
  }>(),
  { nested: false },
)

defineOptions({ name: "MessageComponents" })

const interactions = useBotInteractionsStore()
const externalLink = useExternalLinkStore()

type Button = Extract<TextComponent, { type: "button" }>

function isBusy(c: Button): boolean {
  return !!c.custom_id && interactions.isBusy(props.ctx.messageId, c.custom_id)
}

function press(c: Button) {
  if (c.style === "link") {
    if (c.url) externalLink.request(c.url)
    return
  }
  if (!c.custom_id || c.disabled || props.ctx.pending) return
  interactions.click(props.ctx.roomId, props.ctx.messageId, c.custom_id, {
    botId: props.ctx.botId,
    ephemeral: props.ctx.ephemeral,
  })
}

function buttonClass(style: TextButtonStyle | undefined): string {
  switch (style) {
    case "primary":
      return "orb-button-primary bg-theme-accent enabled:hover:bg-theme-accent-hover text-theme-text-on-accent"
    case "success":
      return "bg-theme-success-fill enabled:hover:bg-theme-success-fill-hover text-theme-text-on-fill"
    case "danger":
      return "orb-button-danger bg-theme-danger-fill enabled:hover:bg-theme-danger-fill-hover text-theme-text-on-fill"
    default:
      return "orb-button-secondary bg-theme-bg-tertiary enabled:hover:bg-theme-bg-hover text-theme-text-primary"
  }
}

/** A colour the bot picked for the container's edge (0xRRGGBB). */
function accentStyle(color: number | undefined) {
  if (color === undefined || color < 0 || color > 0xffffff) return undefined
  return { borderLeftWidth: "4px", borderLeftColor: `#${color.toString(16).padStart(6, "0")}` }
}

/** The gallery's files, with the gallery's spoiler and description. */
function galleryFiles(items: TextGalleryItem[]): TextAttachment[] {
  const out: TextAttachment[] = []
  for (const it of items) {
    const att = props.ctx.attachments.find((a) => a.id === it.attachment_id)
    if (!att) continue
    out.push({
      ...att,
      spoiler: att.spoiler || !!it.spoiler,
      ...(it.description ? { description: it.description } : {}),
    })
  }
  return out
}
</script>

<style scoped>
.orb-bot-button-busy {
  animation: orb-bot-busy 1.2s ease-in-out infinite;
}
@keyframes orb-bot-busy {
  50% {
    opacity: 0.55;
  }
}
@media (prefers-reduced-motion: reduce) {
  .orb-bot-button-busy {
    animation: none;
  }
}
</style>
