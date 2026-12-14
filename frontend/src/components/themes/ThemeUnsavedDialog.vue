<template>
  <!-- Asked when the theme editor (or settings around it) is closed with
       unsaved changes. Escape or a click outside keeps editing. -->
  <div
    class="orb-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-theme-backdrop p-4"
    data-testid="theme-unsaved-dialog"
    @click.self="emit('cancel')">
    <div
      ref="panel"
      class="w-full max-w-md rounded-xl border border-theme-border bg-theme-bg-secondary p-5 shadow-2xl"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="`${uid}-title`"
      :aria-describedby="`${uid}-desc`">
      <h2 :id="`${uid}-title`" class="text-base font-semibold text-theme-text-primary">
        Save changes to “{{ name }}”?
      </h2>
      <p :id="`${uid}-desc`" class="mt-2 text-sm text-theme-text-secondary">
        You changed this theme. If you close the editor without saving, the changes are lost.
      </p>
      <p v-if="error" class="mt-2 text-sm text-theme-danger">It can't be saved yet: {{ error }}</p>
      <div class="mt-5 flex flex-wrap justify-end gap-2">
        <SettingsButton variant="ghost" data-testid="theme-unsaved-cancel" @click="emit('cancel')">
          Keep editing
        </SettingsButton>
        <SettingsButton
          variant="danger-outline"
          data-testid="theme-unsaved-discard"
          @click="emit('discard')">
          Close without saving
        </SettingsButton>
        <SettingsButton
          variant="primary"
          :disabled="!!error"
          data-autofocus
          data-testid="theme-unsaved-save"
          @click="emit('save')">
          {{ saveLabel }}
        </SettingsButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef } from "vue"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"

defineProps<{
  name: string
  /** Why the theme can't be saved (disables Save). */
  error?: string
  saveLabel: string
}>()
const emit = defineEmits<{ save: []; discard: []; cancel: [] }>()

const uid = useId()
const panel = useTemplateRef<HTMLElement>("panel")
let returnFocus: HTMLElement | null = null

/** Capture phase: settings and the editor must not see this Escape. */
function onKeydown(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.isComposing) return
  e.preventDefault()
  e.stopPropagation()
  emit("cancel")
}

onMounted(() => {
  returnFocus = document.activeElement as HTMLElement | null
  window.addEventListener("keydown", onKeydown, true)
  const save = panel.value?.querySelector<HTMLButtonElement>("[data-autofocus]")
  const first = save && !save.disabled ? save : panel.value?.querySelector("button")
  first?.focus()
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true)
  returnFocus?.focus?.()
})
</script>
