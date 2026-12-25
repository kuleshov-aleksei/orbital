<template>
  <SettingsSection
    id="theme-editor-background"
    title="Background image"
    description="Stored on the server. Panels turn see-through so the image shows.">
    <div v-if="modelValue" class="mb-3 flex items-center gap-3">
      <img
        :src="backgroundImageUrl(modelValue.asset)"
        alt="Background image"
        class="h-20 w-32 rounded-lg border border-theme-border object-cover"
        data-testid="theme-background-preview"
        @load="loadError = false"
        @error="loadError = true" />
      <SettingsButton variant="danger-outline" @click="emit('update:modelValue', undefined)">
        Remove
      </SettingsButton>
    </div>
    <SettingRow
      :label="modelValue ? 'Replace image' : 'Upload an image'"
      description="PNG, JPEG, GIF (first frame) or WebP, up to 8 MB. Large images are scaled to 3840 px.">
      <label
        class="orb-button orb-button-secondary inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-theme-border bg-theme-bg-tertiary px-4 text-sm font-medium text-theme-text-primary hover:bg-theme-bg-hover"
        :class="{ 'pointer-events-none opacity-50': busy }">
        <PhUploadSimple class="h-4 w-4" />
        {{ busy ? "Uploading…" : "Choose image" }}
        <input
          type="file"
          class="hidden"
          accept="image/png,image/jpeg,image/gif,image/webp"
          data-testid="theme-background-file"
          @change="onFile" />
      </label>
    </SettingRow>
    <p v-if="error" class="mb-2 text-xs text-theme-danger">{{ error }}</p>
    <p
      v-else-if="modelValue && loadError"
      class="mb-2 text-xs text-theme-danger"
      data-testid="theme-background-load-error">
      The image was uploaded but can't be loaded from the server's storage, so the background stays
      empty. Ask whoever runs this server to check the media storage address.
    </p>

    <template v-if="modelValue && !isBuiltin">
      <div v-if="modelValue.portrait_asset" class="mb-3 flex items-center gap-3">
        <img
          :src="themeAssetUrl(modelValue.portrait_asset)"
          alt="Portrait background image"
          class="h-20 w-12 rounded-lg border border-theme-border object-cover"
          data-testid="theme-background-portrait-preview" />
        <SettingsButton
          variant="danger-outline"
          data-testid="theme-background-portrait-remove"
          @click="patch({ portrait_asset: undefined })">
          Remove
        </SettingsButton>
      </div>
      <SettingRow
        :label="modelValue.portrait_asset ? 'Replace portrait image' : 'Portrait image (optional)'"
        description="Shown instead when the window is taller than wide, as on phones. Without it, the image above is used everywhere.">
        <label
          class="orb-button orb-button-secondary inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-theme-border bg-theme-bg-tertiary px-4 text-sm font-medium text-theme-text-primary hover:bg-theme-bg-hover"
          :class="{ 'pointer-events-none opacity-50': busy }">
          <PhUploadSimple class="h-4 w-4" />
          {{ busy ? "Uploading…" : "Choose image" }}
          <input
            type="file"
            class="hidden"
            accept="image/png,image/jpeg,image/gif,image/webp"
            data-testid="theme-background-portrait-file"
            @change="onPortraitFile" />
        </label>
      </SettingRow>
    </template>

    <template v-if="modelValue">
      <SettingRow v-slot="{ labelId }" label="Fit">
        <SettingSelect
          class="w-36"
          :model-value="modelValue.fit"
          :options="fitOptions"
          :labelledby="labelId"
          @update:model-value="(v) => patch({ fit: v as BackgroundFit })" />
      </SettingRow>
      <SettingRow v-slot="{ labelId }" label="Position">
        <SettingSelect
          class="w-36"
          :model-value="modelValue.position"
          :options="positionOptions"
          :labelledby="labelId"
          @update:model-value="(v) => patch({ position: v as BackgroundPosition })" />
      </SettingRow>
      <SettingRow v-slot="{ labelId }" label="Blur" stacked>
        <SettingSlider
          :model-value="modelValue.blur"
          :min="0"
          :max="20"
          :default-value="0"
          :format="(v) => `${v} px`"
          :labelledby="labelId"
          @update:model-value="(v) => patch({ blur: v })" />
      </SettingRow>
      <SettingRow v-slot="{ labelId }" label="Darken" stacked>
        <SettingSlider
          :model-value="Math.round(modelValue.dim * 100)"
          :min="0"
          :max="90"
          :default-value="20"
          :labelledby="labelId"
          @update:model-value="(v) => patch({ dim: v / 100 })" />
      </SettingRow>
      <SettingRow
        v-slot="{ labelId }"
        label="Panel opacity"
        description="Lower shows more of the image behind the chat and sidebars."
        stacked>
        <SettingSlider
          :model-value="Math.round(modelValue.surface_opacity * 100)"
          :min="10"
          :max="100"
          :default-value="70"
          :labelledby="labelId"
          @update:model-value="(v) => patch({ surface_opacity: v / 100 })" />
      </SettingRow>
    </template>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from "vue"
import { PhUploadSimple } from "@phosphor-icons/vue"
import { apiService } from "@/services/api"
import { backgroundImageUrl, themeAssetUrl } from "@/services/theme/apply"
import { builtinBackground } from "@/services/theme/backgrounds"
import type { BackgroundFit, BackgroundPosition, ThemeBackground } from "@/services/theme/types"
import { themeErrorMessage } from "@/stores/themeGallery"
import SettingsSection from "@/components/settings/ui/SettingsSection.vue"
import SettingRow from "@/components/settings/ui/SettingRow.vue"
import SettingSelect from "@/components/settings/ui/SettingSelect.vue"
import SettingSlider from "@/components/settings/ui/SettingSlider.vue"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"

const props = defineProps<{ modelValue: ThemeBackground | undefined }>()
const emit = defineEmits<{ "update:modelValue": [value: ThemeBackground | undefined] }>()

const busy = ref(false)
const error = ref("")
const loadError = ref(false)

const fitOptions = [
  { value: "cover", label: "Fill" },
  { value: "contain", label: "Fit" },
  { value: "tile", label: "Tile" },
]
const positionOptions = [
  { value: "center", label: "Center" },
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
]

/** A copied built-in image brings its own portrait variant. */
const isBuiltin = computed(() => !!props.modelValue && !!builtinBackground(props.modelValue.asset))

function patch(p: Partial<ThemeBackground>) {
  if (!props.modelValue) return
  const next = { ...props.modelValue, ...p }
  if (!next.portrait_asset) delete next.portrait_asset
  emit("update:modelValue", next)
}

/** Uploads the chosen file; resolves to the asset id, or undefined on failure. */
async function upload(e: Event): Promise<string | undefined> {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return undefined
  if (file.size > 8 * 1024 * 1024) {
    error.value = "The image is larger than 8 MB"
    return undefined
  }
  busy.value = true
  error.value = ""
  try {
    return (await apiService.uploadThemeImage(file)).id
  } catch (err) {
    error.value = themeErrorMessage(err)
    return undefined
  } finally {
    busy.value = false
  }
}

async function onFile(e: Event) {
  const id = await upload(e)
  if (!id) return
  const next: ThemeBackground = {
    fit: "cover",
    position: "center",
    blur: 0,
    dim: 0.2,
    surface_opacity: 0.7,
    ...(props.modelValue ?? {}),
    asset: id,
  }
  // Replacing a built-in image with an upload: nothing to carry over.
  if (!next.portrait_asset) delete next.portrait_asset
  emit("update:modelValue", next)
}

async function onPortraitFile(e: Event) {
  const id = await upload(e)
  if (id) patch({ portrait_asset: id })
}
</script>
