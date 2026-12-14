<template>
  <section
    :id="`settings-${id}`"
    :data-settings-section="id"
    :data-settings-title="title"
    class="settings-section scroll-mt-4 border-t border-theme-border py-6 first:border-t-0 first:pt-0">
    <header class="mb-3 flex items-start justify-between gap-4">
      <div class="min-w-0">
        <h2
          class="text-xs font-semibold uppercase tracking-wide"
          :class="danger ? 'text-theme-danger' : 'text-theme-text-secondary'">
          {{ title }}
        </h2>
        <p v-if="description" class="mt-1 text-[13px] leading-snug text-theme-text-muted">
          {{ description }}
        </p>
      </div>
      <div v-if="$slots.actions" class="shrink-0">
        <slot name="actions" />
      </div>
    </header>
    <div>
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * A titled group on a settings page. `id` must match the section id in
 * settingsIndex.ts; the sidebar lists rendered sections as sub-items and
 * deep links / search scroll to `#settings-<id>`.
 */
defineProps<{
  id: string
  title: string
  description?: string
  danger?: boolean
}>()
</script>
