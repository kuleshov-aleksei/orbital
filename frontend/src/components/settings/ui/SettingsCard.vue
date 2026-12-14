<template>
  <div
    class="rounded-lg border p-4"
    :class="
      danger
        ? 'border-theme-danger-fill/40 bg-theme-danger-fill/5'
        : 'border-theme-border bg-theme-bg-secondary/60'
    ">
    <div v-if="title || $slots.actions" class="mb-3 flex items-start justify-between gap-4">
      <div class="min-w-0">
        <div v-if="title" class="text-sm font-semibold text-theme-text-primary">{{ title }}</div>
        <p v-if="description" class="mt-0.5 text-[13px] leading-snug text-theme-text-muted">
          {{ description }}
        </p>
      </div>
      <div v-if="$slots.actions" class="shrink-0"><slot name="actions" /></div>
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  title?: string
  description?: string
  /** Red border for irreversible actions (Delete account). */
  danger?: boolean
}>()
</script>
