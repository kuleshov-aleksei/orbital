<template>
  <div
    class="settings-row -mx-3 rounded-lg px-3 py-3"
    :class="stacked ? 'space-y-2.5' : 'flex min-h-11 items-center justify-between gap-6'"
    :data-setting="setting">
    <div class="min-w-0" :class="stacked ? '' : 'flex-1'">
      <component
        :is="forId ? 'label' : 'div'"
        :id="labelId"
        :for="forId"
        class="settings-row-label block text-sm font-medium text-theme-text-primary">
        {{ label }}
      </component>
      <p
        v-if="description || $slots.description"
        class="mt-0.5 text-[13px] leading-snug text-theme-text-muted">
        <slot name="description">{{ description }}</slot>
      </p>
    </div>
    <div :class="stacked ? '' : 'shrink-0'">
      <slot :label-id="labelId" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from "vue"

/**
 * One setting: label + description on the left, the control on the right
 * (or below with `stacked`, for selects and sliders). The default slot gets
 * `labelId` for aria-labelledby.
 */
const props = defineProps<{
  label: string
  description?: string
  /** Put the control under the label (full-width selects, sliders). */
  stacked?: boolean
  /** Fixed label id (keeps ids that tests or aria-labelledby already use). */
  id?: string
  /** Makes the label a <label for> a native input. */
  forId?: string
  /** Search target: Settings search flashes `[data-setting=…]` after jumping. */
  setting?: string
}>()

const generatedId = useId()
const labelId = computed(() => props.id ?? `setting-${generatedId}`)
</script>
