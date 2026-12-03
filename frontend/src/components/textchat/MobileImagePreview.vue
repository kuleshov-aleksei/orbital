<template>
  <!-- Mobile full-screen preview of a photo about to be attached (gallery dock
       tile or composer thumbnail), with a crop/rotate mode. Crops are applied
       before the upload, so the uncropped photo never leaves the device. -->
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[100] flex flex-col bg-black text-white safe-area-pad"
      role="dialog"
      aria-modal="true"
      :aria-label="mode === 'crop' ? `Crop ${name}` : name"
      tabindex="-1"
      data-testid="mobile-image-preview"
      @keydown.esc="back">
      <div class="flex items-center gap-1 pl-1 pr-2 py-1 shrink-0">
        <button
          type="button"
          class="w-11 h-11 flex items-center justify-center rounded-full active:bg-white/10"
          :aria-label="mode === 'crop' ? 'Cancel crop' : 'Close preview'"
          data-testid="mobile-preview-close"
          @click="back">
          <PhX v-if="mode === 'view'" class="w-6 h-6" />
          <PhArrowLeft v-else class="w-6 h-6" />
        </button>
        <span class="flex-1 min-w-0 truncate text-sm text-white/90">
          {{ mode === "crop" ? "Crop" : name }}
        </span>
        <button
          v-if="mode === 'view' && selectionOrder !== undefined"
          type="button"
          class="w-11 h-11 flex items-center justify-center"
          :aria-pressed="selectionOrder > 0"
          :aria-label="selectionOrder > 0 ? 'Unselect' : 'Select'"
          data-testid="mobile-preview-select"
          @click="emit('toggleSelect')">
          <span
            class="w-7 h-7 flex items-center justify-center rounded-full border-2 text-sm font-bold"
            :class="
              selectionOrder > 0
                ? 'border-white bg-theme-accent text-white'
                : 'border-white/90 bg-black/25 text-transparent'
            "
            aria-hidden="true">
            {{ selectionOrder || "" }}
          </span>
        </button>
      </div>

      <template v-if="mode === 'view'">
        <div class="relative flex-1 min-h-0 flex items-center justify-center select-none">
          <img
            v-if="!broken"
            :src="displayUrl"
            :alt="name"
            draggable="false"
            class="max-w-full max-h-full object-contain"
            data-testid="mobile-preview-image"
            @error="broken = true" />
          <p v-else class="text-sm text-white/60">This photo could not be shown.</p>
          <span
            v-if="edit"
            class="absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-black/60 text-xs text-white/80">
            Edited
          </span>
        </div>
        <p
          v-if="error || notice"
          class="shrink-0 px-4 pb-1 text-xs"
          :class="error ? 'text-red-300' : 'text-white/80'"
          data-testid="mobile-preview-error">
          {{ error || notice }}
        </p>
        <div class="shrink-0 flex items-center gap-2 px-3 py-2">
          <button
            v-if="editable"
            type="button"
            class="h-11 px-4 flex items-center gap-2 rounded-full bg-white/10 text-sm font-medium active:bg-white/20 disabled:opacity-50"
            :disabled="opening"
            data-testid="mobile-preview-crop"
            @click="openCrop">
            <PhSpinner v-if="opening" class="w-5 h-5 animate-spin" aria-hidden="true" />
            <PhCrop v-else class="w-5 h-5" aria-hidden="true" />
            Crop
          </button>
          <button
            v-if="actionLabel"
            type="button"
            class="ml-auto h-11 px-5 rounded-full bg-theme-accent text-sm font-semibold text-white active:opacity-80 disabled:opacity-50"
            :disabled="actionDisabled"
            data-testid="mobile-preview-action"
            @click="emit('action')">
            {{ actionLabel }}
          </button>
        </div>
      </template>

      <template v-else-if="file">
        <div class="flex-1 min-h-0 flex flex-col pb-1">
          <ImageCropEditor ref="editor" :source="file" :initial="edit" variant="fullscreen" />
        </div>
        <p v-if="error" class="shrink-0 px-4 pb-1 text-xs text-red-300">{{ error }}</p>
        <div class="shrink-0 flex items-center gap-2 px-3 py-2">
          <button
            type="button"
            class="h-11 px-4 rounded-full text-sm text-white/80 active:bg-white/10"
            :disabled="saving"
            data-testid="mobile-preview-reset"
            @click="editor?.reset()">
            Reset
          </button>
          <button
            type="button"
            class="ml-auto h-11 px-4 rounded-full text-sm text-white/80 active:bg-white/10"
            :disabled="saving"
            @click="mode = 'view'">
            Cancel
          </button>
          <button
            type="button"
            class="h-11 px-5 rounded-full bg-theme-accent text-sm font-semibold text-white active:opacity-80 disabled:opacity-50"
            :disabled="saving || !editor?.ready"
            data-testid="mobile-preview-crop-done"
            @click="saveCrop">
            {{ saving ? "Saving…" : "Done" }}
          </button>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue"
import { PhArrowLeft, PhCrop, PhSpinner, PhX } from "@phosphor-icons/vue"
import ImageCropEditor from "./ImageCropEditor.vue"
import { pushBackHandler } from "@/services/backButton"
import { editImage, type ImageEdit } from "@/utils/editImage"

const props = defineProps<{
  /** What to show while unedited (gallery file URL or the upload's preview). */
  src: string
  name: string
  /** The current edit, if any. */
  edit: ImageEdit | null
  /** Show the edited image (made here) instead of `src` when `edit` is set. */
  previewEdit?: boolean
  /** Still images only: GIFs would lose their animation. */
  editable: boolean
  /** The picked file, read only when the crop opens. */
  loadFile: () => Promise<File>
  /** Gallery: 0 = not selected, otherwise the pick order; undefined hides the circle. */
  selectionOrder?: number
  actionLabel?: string
  actionDisabled?: boolean
  /** A message from the parent (a refused pick). */
  notice?: string | null
  /** Open straight in crop mode (the composer thumbnail's crop button). */
  startInCrop?: boolean
}>()

const emit = defineEmits<{
  /** A new edit (null = back to the picked file) and the file it produced. */
  edit: [edit: ImageEdit | null, file: File]
  toggleSelect: []
  action: []
  close: []
}>()

const editor = useTemplateRef<InstanceType<typeof ImageCropEditor>>("editor")
const mode = ref<"view" | "crop">("view")
const file = shallowRef<File | null>(null)
const opening = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const broken = ref(false)
let disposed = false

/** Object URL of the edited image when `previewEdit` (revoked on change). */
const editedUrl = ref<string | null>(null)
const displayUrl = computed(() => (props.edit && editedUrl.value) || props.src)
watch(
  () => props.src,
  () => (broken.value = false),
)

function setEditedUrl(f: File | null) {
  if (editedUrl.value) URL.revokeObjectURL(editedUrl.value)
  editedUrl.value = f ? URL.createObjectURL(f) : null
}

async function ensureFile(): Promise<File> {
  if (!file.value) file.value = await props.loadFile()
  return file.value
}

async function openCrop() {
  if (opening.value) return
  opening.value = true
  error.value = null
  try {
    await ensureFile()
    if (!disposed) mode.value = "crop"
  } catch {
    error.value = "This photo could not be opened."
  } finally {
    opening.value = false
  }
}

async function saveCrop() {
  const edit = editor.value?.result()
  const source = file.value
  if (!edit || !source || saving.value) return
  saving.value = true
  error.value = null
  try {
    const out = await editImage(source, edit)
    if (disposed) return
    const unchanged = out === source
    if (props.previewEdit) setEditedUrl(unchanged ? null : out)
    emit("edit", unchanged ? null : edit, out)
    mode.value = "view"
  } catch {
    error.value = "The photo could not be cropped."
  } finally {
    saving.value = false
  }
}

function back() {
  if (mode.value === "crop" && !saving.value) mode.value = "view"
  else if (mode.value === "view") emit("close")
}

let removeBack: (() => void) | null = null
onMounted(async () => {
  removeBack = pushBackHandler(back)
  if (props.startInCrop && props.editable) void openCrop()
  // Reopened on an edited gallery photo: rebuild its edited preview.
  if (props.previewEdit && props.edit) {
    try {
      const out = await editImage(await ensureFile(), props.edit)
      if (!disposed && out !== file.value) setEditedUrl(out)
    } catch {
      // The unedited photo is shown instead.
    }
  }
})

onBeforeUnmount(() => {
  disposed = true
  removeBack?.()
  setEditedUrl(null)
})
</script>
