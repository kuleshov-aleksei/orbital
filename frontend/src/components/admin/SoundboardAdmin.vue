<template>
  <div
    class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle"
    data-testid="soundboard-admin">
    <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between gap-4">
      <h2 class="text-lg font-semibold text-theme-text-primary">Soundboard</h2>
      <div class="flex items-center gap-3">
        <input
          v-model="query"
          type="text"
          placeholder="Search"
          class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none w-40" />
        <span class="text-sm text-theme-text-muted whitespace-nowrap"
          >{{ sounds.length }} sounds</span
        >
        <button
          type="button"
          class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
          :disabled="soundboardStore.isLoading"
          @click="soundboardStore.fetchSounds()">
          {{ soundboardStore.isLoading ? "Loading..." : "Refresh" }}
        </button>
        <button
          v-if="canUpload"
          type="button"
          data-testid="soundboard-admin-upload"
          class="orb-button orb-button-primary px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded transition-colors flex items-center gap-1.5"
          @click="isUploadOpen = true">
          <PhUploadSimple class="w-4 h-4" />
          Upload
        </button>
      </div>
    </div>

    <p v-if="error" class="px-4 pt-3 text-sm text-theme-danger">{{ error }}</p>

    <div class="divide-y divide-theme-border-subtle">
      <div
        v-for="sound in sounds"
        :key="sound.id"
        class="p-4 hover:bg-theme-bg-tertiary/50 transition-colors">
        <!-- Edit mode -->
        <div v-if="editingId === sound.id" class="space-y-2">
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="orb-button orb-button-secondary h-8 w-8 shrink-0 rounded flex items-center justify-center bg-theme-bg-tertiary hover:bg-theme-bg-hover"
              title="Pick an emoji"
              @click="isPickerOpen = !isPickerOpen">
              <EmojiGlyph v-if="draft.emoji" :emoji-ref="draft.emoji" :size="18" />
              <PhSmiley v-else class="w-4 h-4 text-theme-text-muted" />
            </button>
            <input
              v-model="draft.name"
              type="text"
              maxlength="32"
              placeholder="Name"
              class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none flex-1"
              @keyup.enter="save(sound.id)"
              @keyup.escape="cancelEdit" />
            <button
              v-if="draft.emoji"
              type="button"
              class="text-xs text-theme-text-muted hover:text-theme-text-primary"
              @click="draft.emoji = ''">
              Clear emoji
            </button>
          </div>
          <EmojiPicker
            v-if="isPickerOpen"
            class="max-w-sm"
            @select="pickEmoji"
            @close="isPickerOpen = false" />
          <input
            v-model="draft.aliases"
            type="text"
            placeholder="Aliases, comma separated"
            class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none w-full"
            @keyup.enter="save(sound.id)"
            @keyup.escape="cancelEdit" />
          <div class="flex justify-end gap-2">
            <button
              type="button"
              class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded"
              @click="cancelEdit">
              Cancel
            </button>
            <button
              type="button"
              class="orb-button orb-button-primary px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded disabled:opacity-50"
              :disabled="busyId === sound.id || !draft.name.trim()"
              @click="save(sound.id)">
              {{ busyId === sound.id ? "Saving..." : "Save" }}
            </button>
          </div>
        </div>

        <!-- View mode -->
        <div v-else class="flex items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <span class="w-8 text-center shrink-0">
              <EmojiGlyph v-if="sound.emoji" :emoji-ref="sound.emoji" :size="20" />
              <PhSpeakerHigh v-else class="w-5 h-5 text-theme-text-faint inline" />
            </span>
            <div class="min-w-0">
              <div class="font-medium text-theme-text-primary truncate">{{ sound.name }}</div>
              <div class="text-sm text-theme-text-muted truncate">
                <span v-if="sound.aliases.length">{{ sound.aliases.join(", ") }} · </span>
                {{ formatSize(sound.file_size) }} · {{ uploaderName(sound.uploaded_by) }} ·
                {{ new Date(sound.created_at).toLocaleDateString() }}
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              class="orb-button orb-button-secondary h-8 w-8 flex items-center justify-center bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded"
              title="Preview (only you hear it)"
              @click="previewSoundboardSound(sound)">
              <PhPlay class="w-4 h-4" />
            </button>
            <template v-if="confirmDeleteId === sound.id">
              <span class="text-sm text-theme-text-secondary">Delete?</span>
              <button
                type="button"
                class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded disabled:opacity-50"
                :disabled="busyId === sound.id"
                @click="remove(sound.id)">
                {{ busyId === sound.id ? "Deleting..." : "Yes" }}
              </button>
              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded"
                @click="confirmDeleteId = null">
                No
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded"
                @click="startEdit(sound)">
                Edit
              </button>
              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded flex items-center gap-1.5"
                title="Trim and normalize this clip"
                @click="audioEditSound = sound">
                <PhWaveform class="w-4 h-4" />
                Edit audio
              </button>
              <button
                type="button"
                class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded"
                @click="confirmDeleteId = sound.id">
                Delete
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <SoundboardAudioEditModal
      v-if="audioEditSound"
      :sound="audioEditSound"
      @close="audioEditSound = null" />

    <SoundboardUploadModal v-if="isUploadOpen" @close="isUploadOpen = false" />

    <div v-if="sounds.length === 0 && !soundboardStore.isLoading" class="p-8 text-center">
      <PhMusicNotes class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />
      <p class="text-theme-text-muted">
        {{ query ? "No sounds match your search" : "No soundboard sounds yet" }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue"
import {
  PhMusicNotes,
  PhPlay,
  PhSmiley,
  PhSpeakerHigh,
  PhUploadSimple,
  PhWaveform,
} from "@phosphor-icons/vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import EmojiPicker from "@/components/EmojiPicker.vue"
import SoundboardAudioEditModal from "@/components/soundboard/SoundboardAudioEditModal.vue"
import SoundboardUploadModal from "@/components/soundboard/SoundboardUploadModal.vue"
import { usePermissionsStore, useSoundboardStore, useUsersStore } from "@/stores"
import { previewSoundboardSound } from "@/services/soundboardPlayer"
import type { EmojiRef } from "@/services/emoji"
import type { SoundboardSound } from "@/types"
import { Permission } from "@/types/permissions"

const soundboardStore = useSoundboardStore()
const usersStore = useUsersStore()
const permissionsStore = usePermissionsStore()

// Upload is gated separately from management; the backend checks UploadSounds.
const canUpload = computed(() => permissionsStore.can(Permission.UploadSounds))
const isUploadOpen = ref(false)

const query = ref("")
const sounds = computed(() => soundboardStore.search(query.value))

const editingId = ref<string | null>(null)
const confirmDeleteId = ref<string | null>(null)
const busyId = ref<string | null>(null)
const isPickerOpen = ref(false)
const error = ref<string | null>(null)
const audioEditSound = ref<SoundboardSound | null>(null)
const draft = reactive({ name: "", emoji: "" as EmojiRef, aliases: "" })

const uploaderName = (id?: string) =>
  usersStore.allUsers.find((u) => u.id === id)?.nickname ?? "unknown"

const formatSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(0)} KB`

function startEdit(sound: SoundboardSound) {
  editingId.value = sound.id
  confirmDeleteId.value = null
  isPickerOpen.value = false
  draft.name = sound.name
  draft.emoji = sound.emoji
  draft.aliases = sound.aliases.join(", ")
}

function cancelEdit() {
  editingId.value = null
  isPickerOpen.value = false
}

function pickEmoji(ref: EmojiRef) {
  draft.emoji = ref
  isPickerOpen.value = false
}

async function save(id: string) {
  if (busyId.value || !draft.name.trim()) return
  busyId.value = id
  error.value = null
  try {
    await soundboardStore.update(id, {
      name: draft.name.trim(),
      emoji: draft.emoji,
      aliases: draft.aliases
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean),
    })
    cancelEdit()
  } catch (err) {
    error.value = err instanceof Error && err.message ? err.message : "Failed to save sound"
  } finally {
    busyId.value = null
  }
}

async function remove(id: string) {
  busyId.value = id
  error.value = null
  try {
    await soundboardStore.remove(id)
    confirmDeleteId.value = null
  } catch (err) {
    error.value = err instanceof Error && err.message ? err.message : "Failed to delete sound"
  } finally {
    busyId.value = null
  }
}

onMounted(() => {
  void soundboardStore.fetchSounds()
  if (usersStore.allUsers.length === 0) void usersStore.fetchAllUsers()
})
</script>
