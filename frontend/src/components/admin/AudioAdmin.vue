<template>
  <div>
    <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
      <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between">
        <h2 class="text-lg font-semibold text-theme-text-primary">Audio Files</h2>

        <div class="flex items-center gap-4">
          <span class="text-sm text-theme-text-muted">{{ audioFiles.length }} files</span>

          <button
            type="button"
            class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
            :disabled="loadingAudio"
            @click="loadAudio">
            <span v-if="loadingAudio">Loading...</span>
            <span v-else>Refresh</span>
          </button>
        </div>
      </div>

      <div class="divide-y divide-theme-border-subtle">
        <div
          v-for="file in audioFiles"
          :key="file.id"
          class="p-4 flex items-center justify-between hover:bg-theme-bg-tertiary/50 transition-colors">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2">
              <!-- Inline rename -->
              <template v-if="renamingAudioId === file.id">
                <input
                  v-model="renameValue"
                  type="text"
                  class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none w-48"
                  @keyup.enter="doRenameAudio(file.id)"
                  @keyup.escape="renamingAudioId = null"
                  @blur="doRenameAudio(file.id)" />
              </template>
              <span v-else class="font-medium text-theme-text-primary truncate">{{
                file.display_name
              }}</span>

              <span
                v-if="file.is_system"
                class="text-xs px-2 py-0.5 bg-theme-accent/20 text-theme-text-link rounded">
                System
              </span>
            </div>

            <div class="text-sm text-theme-text-muted flex items-center gap-2 mt-0.5">
              <span>{{ formatFileSize(file.file_size) }}</span>

              <span class="text-theme-text-faint">•</span>

              <span>{{ formatDate(file.created_at) }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2 ml-4 flex-shrink-0">
            <button
              v-if="!file.is_system && !renamingAudioId && deletingAudioId !== file.id"
              type="button"
              class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
              @click="startRename(file)">
              Rename
            </button>

            <button
              type="button"
              class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors disabled:opacity-50"
              :disabled="deletingAudioId === file.id"
              @click="confirmDeleteAudio(file.id)">
              <span v-if="deletingAudioId === file.id">Deleting...</span>
              <span v-else>Delete</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-if="audioFiles.length === 0 && !loadingAudio" class="p-8 text-center">
        <PhMusicNote class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />

        <p class="text-theme-text-muted">No audio files found</p>
      </div>
    </div>

    <!-- Delete Audio Confirmation Modal -->
    <div
      v-if="showDeleteAudioModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      @click.self="showDeleteAudioModal = false">
      <div
        class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-6 max-w-md w-full mx-4">
        <h3 class="text-lg font-semibold text-theme-text-primary mb-4">Delete Audio File</h3>

        <p class="text-theme-text-secondary mb-6">
          Are you sure you want to delete this audio file? This action cannot be undone.
        </p>

        <div class="flex justify-end gap-3">
          <button
            type="button"
            class="orb-button orb-button-secondary px-4 py-2 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
            @click="showDeleteAudioModal = false">
            Cancel
          </button>

          <button
            type="button"
            class="orb-button orb-button-danger px-4 py-2 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
            @click="deleteAudioFile">
            Delete
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue"
import { PhMusicNote } from "@phosphor-icons/vue"
import { apiService } from "@/services/api"
import { formatDate } from "@/components/admin/format"
import type { AudioFile } from "@/types"

/** Admin Panel → Audio: shared boombox files (manage_audio). */
const audioFiles = ref<AudioFile[]>([])
const loadingAudio = ref(false)
const renamingAudioId = ref<string | null>(null)
const renameValue = ref("")
const deletingAudioId = ref<string | null>(null)
const showDeleteAudioModal = ref(false)
const audioToDelete = ref<string | null>(null)

const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return "0 B"
  const units = ["B", "KB", "MB"]
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

const loadAudio = async () => {
  loadingAudio.value = true
  try {
    audioFiles.value = await apiService.getAudioFiles()
  } catch (error) {
    console.error("Failed to load audio files:", error)
  } finally {
    loadingAudio.value = false
  }
}

const startRename = (file: AudioFile) => {
  renamingAudioId.value = file.id
  renameValue.value = file.display_name
}

const doRenameAudio = async (id: string) => {
  const name = renameValue.value.trim()
  if (!name || renamingAudioId.value !== id) {
    renamingAudioId.value = null
    return
  }

  renamingAudioId.value = null
  try {
    await apiService.renameAudio(id, name)
    await loadAudio()
  } catch (error) {
    console.error("Failed to rename audio:", error)
  }
}

const confirmDeleteAudio = (id: string) => {
  audioToDelete.value = id
  showDeleteAudioModal.value = true
}

const deleteAudioFile = async () => {
  if (!audioToDelete.value) return

  deletingAudioId.value = audioToDelete.value
  showDeleteAudioModal.value = false

  try {
    await apiService.deleteAudio(audioToDelete.value)
    await loadAudio()
  } catch (error) {
    console.error("Failed to delete audio:", error)
  } finally {
    deletingAudioId.value = null
    audioToDelete.value = null
  }
}

onMounted(loadAudio)
</script>
