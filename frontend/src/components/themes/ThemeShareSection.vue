<template>
  <SettingsSection
    id="theme-editor-share"
    title="Share"
    description="Themes with custom CSS are reviewed by an owner before they appear in the gallery; others are published right away. Images from other sites are copied to the server when you submit.">
    <SettingRow :label="statusLabel" :description="statusDescription" setting="theme-share">
      <div class="flex flex-wrap justify-end gap-2">
        <SettingsButton
          v-if="server"
          variant="danger-outline"
          :disabled="busy"
          data-testid="theme-share-remove"
          @click="remove">
          Remove from gallery
        </SettingsButton>
        <SettingsButton
          variant="primary"
          :disabled="busy || !canSubmit"
          data-testid="theme-share-submit"
          @click="submit">
          {{ submitLabel }}
        </SettingsButton>
      </div>
    </SettingRow>
    <SettingsCallout
      v-if="server?.review === 'denied' && server.review_note"
      tone="warning"
      title="Reviewer's note">
      {{ server.review_note }}
    </SettingsCallout>
    <p v-if="error" class="mt-2 text-xs text-theme-danger" data-testid="theme-share-error">
      {{ error }}
    </p>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { useThemeGalleryStore, themeErrorMessage } from "@/stores/themeGallery"
import { useThemeStore } from "@/stores/theme"
import SettingsSection from "@/components/settings/ui/SettingsSection.vue"
import SettingRow from "@/components/settings/ui/SettingRow.vue"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"
import SettingsCallout from "@/components/settings/ui/SettingsCallout.vue"

const props = defineProps<{
  draftId: string
  /** Saves the editor's changes first; false when they can't be saved. */
  beforeSubmit: () => boolean
  canSubmit: boolean
  /** The editor's current CSS is non-empty (unsaved edits included). */
  hasCss: boolean
}>()

const gallery = useThemeGalleryStore()
const themeStore = useThemeStore()
const busy = ref(false)
const error = ref("")

const serverId = computed(() => themeStore.draftById(props.draftId)?.serverId)
const server = computed(() => (serverId.value ? gallery.mineById.get(serverId.value) : undefined))

const statusLabel = computed(() => {
  const s = server.value
  if (!s) return "Not shared"
  if (s.review === "pending")
    return s.definition ? `Published (v${s.version}), new version in review` : "Waiting for review"
  if (s.review === "denied")
    return s.definition ? `Published (v${s.version}), last version denied` : "Denied"
  return s.definition ? `Published (v${s.version})` : "Not published"
})
/** Without custom CSS the server publishes at once (no review). */
const needsReview = computed(() => props.hasCss)
const submitLabel = computed(() => {
  if (busy.value) return needsReview.value ? "Submitting…" : "Publishing…"
  if (needsReview.value) return server.value ? "Submit new version" : "Submit for review"
  return server.value ? "Publish new version" : "Publish"
})
const statusDescription = computed(() =>
  server.value?.definition ? `${server.value.installs} installs` : undefined,
)

async function submit() {
  if (!props.beforeSubmit()) return
  busy.value = true
  error.value = ""
  try {
    await gallery.submitDraft(props.draftId)
  } catch (e) {
    error.value = themeErrorMessage(e)
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (
    !serverId.value ||
    !window.confirm("Remove this theme from the gallery? People who use it keep their copy.")
  )
    return
  busy.value = true
  error.value = ""
  try {
    await gallery.removeMine(serverId.value)
  } catch (e) {
    error.value = themeErrorMessage(e)
  } finally {
    busy.value = false
  }
}

onMounted(() => void gallery.loadMine())
</script>
