<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-[60] p-4 safe-area-pad"
      @pointerdown="backdropDown = $event.target === $event.currentTarget"
      @click.self="onBackdropClick"
      @keydown.esc="$emit('close')">
      <div
        ref="dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="`Edit ${upload.sourceFile.name}`"
        tabindex="-1"
        data-testid="image-edit-modal"
        class="bg-theme-bg-secondary border border-theme-border rounded-lg p-4 w-full max-w-3xl max-h-[95vh] overflow-y-auto text-sm flex flex-col gap-3 focus:outline-none">
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-base font-semibold text-theme-text-primary truncate">Edit image</h2>
          <button
            type="button"
            class="text-theme-text-muted hover:text-theme-text-primary"
            title="Close"
            @click="$emit('close')">
            <PhX class="w-5 h-5" />
          </button>
        </div>

        <ImageCropEditor
          ref="editor"
          :source="upload.sourceFile"
          :initial="upload.edit"
          variant="dialog" />

        <p v-if="applyError" class="text-xs text-theme-danger">{{ applyError }}</p>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="h-9 px-3 rounded text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover disabled:opacity-50"
            :disabled="applying || !upload.edit"
            title="Send the image as picked"
            data-testid="image-edit-reset"
            @click="apply(null)">
            Reset to original
          </button>
          <div class="ml-auto flex gap-2">
            <button
              type="button"
              class="h-9 px-3 rounded text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover"
              @click="$emit('close')">
              Cancel
            </button>
            <button
              type="button"
              class="orb-button orb-button-primary h-9 px-4 rounded bg-theme-accent text-theme-text-on-accent font-medium hover:opacity-90 disabled:opacity-50"
              :disabled="applying || !editor?.ready"
              data-testid="image-edit-apply"
              @click="apply(editor?.result() ?? null)">
              {{ applying ? "Applying…" : "Apply" }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, ref, useTemplateRef } from "vue"
import { PhX } from "@phosphor-icons/vue"
import ImageCropEditor from "./ImageCropEditor.vue"
import { useAttachmentsStore, type ComposerUpload } from "@/stores/attachments"
import type { ImageEdit } from "@/utils/editImage"

const props = defineProps<{ upload: ComposerUpload }>()
const emit = defineEmits<{ close: [] }>()
const store = useAttachmentsStore()

const dialog = useTemplateRef<HTMLElement>("dialog")
const editor = useTemplateRef<InstanceType<typeof ImageCropEditor>>("editor")
const applyError = ref<string | null>(null)
const applying = ref(false)

// Close on a backdrop click only when the press started there too (a crop
// drag released outside the dialog must not close it).
const backdropDown = ref(false)
function onBackdropClick() {
  if (backdropDown.value) emit("close")
  backdropDown.value = false
}

onMounted(() => dialog.value?.focus())

async function apply(edit: ImageEdit | null) {
  applying.value = true
  applyError.value = null
  try {
    await store.applyEdit(props.upload.localId, edit)
    emit("close")
  } catch {
    applyError.value = "The image could not be edited."
  }
  applying.value = false
}
</script>
