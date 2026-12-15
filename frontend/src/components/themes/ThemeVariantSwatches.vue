<template>
  <!-- One swatch per variant of a theme family (docs/specs/THEMES.md "Variants"). -->
  <div
    ref="groupEl"
    class="flex flex-wrap gap-0.5"
    role="radiogroup"
    :aria-label="`${family.name} variants`"
    @keydown="onKeydown">
    <button
      v-for="s in swatches"
      :key="s.id"
      type="button"
      role="radio"
      :aria-checked="s.id === activeId"
      :aria-label="s.label"
      :title="s.label"
      :tabindex="s.id === focusId ? 0 : -1"
      :data-testid="`theme-variant-${s.id}`"
      class="flex h-6 w-6 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent"
      @click="emit('select', s.id)">
      <span
        class="h-4 w-4 rounded-sm border"
        :class="
          s.id === activeId
            ? 'border-theme-accent ring-2 ring-theme-accent ring-offset-1 ring-offset-theme-bg-secondary'
            : 'border-theme-border'
        "
        :style="{ background: `linear-gradient(135deg, ${s.from} 50%, ${s.to} 50%)` }" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from "vue"
import { autoId, type BuiltinFamily, type BuiltinTheme } from "@/services/theme/builtins"
import { resolveTokens } from "@/services/theme/resolve"

const props = defineProps<{
  family: BuiltinFamily
  members: BuiltinTheme[]
  /** The active built-in id when it belongs to this family, else null. */
  activeId: string | null
}>()
const emit = defineEmits<{ select: [id: string] }>()

const groupEl = useTemplateRef<HTMLElement>("groupEl")

interface Swatch {
  id: string
  label: string
  /** The two halves of the dot. */
  from: string
  to: string
}

const swatches = computed<Swatch[]>(() => {
  const out: Swatch[] = props.members.map((m) => {
    const t = resolveTokens(m.theme)
    return { id: m.id, label: m.variant ?? m.theme.name, from: t["bg-app"], to: t.accent }
  })
  const auto = props.family.auto
  const light = auto && props.members.find((m) => m.id === auto.light)
  const dark = auto && props.members.find((m) => m.id === auto.dark)
  if (light && dark) {
    out.push({
      id: autoId(props.family),
      label: "Auto (follows the system)",
      from: resolveTokens(light.theme)["bg-app"],
      to: resolveTokens(dark.theme)["bg-app"],
    })
  }
  return out
})

/** Roving tab stop: the checked swatch, or the first one. */
const focusId = computed(
  () => swatches.value.find((s) => s.id === props.activeId)?.id ?? swatches.value[0]?.id,
)

// Radio group keys: arrows move and select, as in a native radio group.
function onKeydown(e: KeyboardEvent) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
  if (!step) return
  e.preventDefault()
  const list = swatches.value
  const at = list.findIndex((s) => s.id === focusId.value)
  const next = list[(at + step + list.length) % list.length]
  emit("select", next.id)
  groupEl.value?.querySelector<HTMLElement>(`[data-testid="theme-variant-${next.id}"]`)?.focus()
}
</script>
