<template>
  <div
    class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle"
    data-testid="emoji-admin">
    <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between gap-4">
      <h2 class="text-lg font-semibold text-theme-text-primary">Custom Emojis</h2>
      <div class="flex items-center gap-3">
        <input
          v-model="query"
          type="text"
          placeholder="Search"
          class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none w-40" />
        <span class="text-sm text-theme-text-muted whitespace-nowrap">
          {{ total }}<template v-if="max"> / {{ max }}</template> emojis
        </span>
        <button
          v-if="canUpload"
          type="button"
          class="orb-button orb-button-primary px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded transition-colors flex items-center gap-1.5"
          @click="isUploadOpen = true">
          <PhPlus class="w-4 h-4" />
          Upload
        </button>
        <button
          type="button"
          class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
          :disabled="isLoading"
          @click="reload">
          {{ isLoading ? "Loading..." : "Refresh" }}
        </button>
      </div>
    </div>

    <p v-if="error" class="px-4 pt-3 text-sm text-theme-danger">{{ error }}</p>

    <div class="divide-y divide-theme-border-subtle">
      <div
        v-for="emoji in emojis"
        :key="emoji.id"
        class="p-4 hover:bg-theme-bg-tertiary/50 transition-colors">
        <!-- Edit mode -->
        <div v-if="editingId === emoji.id" class="space-y-2">
          <div class="flex items-center gap-2">
            <img
              :src="imageUrl(emoji)"
              :alt="emoji.name"
              loading="lazy"
              decoding="async"
              class="w-8 h-8 object-contain shrink-0" />
            <input
              v-model="draft.name"
              type="text"
              maxlength="32"
              placeholder="Name"
              class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none flex-1"
              @keyup.enter="save(emoji.id)"
              @keyup.escape="cancelEdit" />
          </div>
          <input
            v-model="draft.aliases"
            type="text"
            placeholder="Aliases, comma separated"
            class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none w-full"
            @keyup.enter="save(emoji.id)"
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
              :disabled="busyId === emoji.id || !draft.name.trim()"
              @click="save(emoji.id)">
              {{ busyId === emoji.id ? "Saving..." : "Save" }}
            </button>
          </div>
        </div>

        <!-- View mode -->
        <div v-else class="flex items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <img
              :src="imageUrl(emoji)"
              :alt="emoji.name"
              loading="lazy"
              decoding="async"
              class="w-8 h-8 object-contain shrink-0" />
            <div class="min-w-0">
              <div class="font-medium text-theme-text-primary truncate">{{ emoji.name }}</div>
              <div class="text-sm text-theme-text-muted truncate">
                <span v-if="emoji.aliases.length">{{ emoji.aliases.join(", ") }} · </span>
                {{ formatSize(emoji.file_size) }} · {{ uploaderName(emoji.uploaded_by) }} ·
                {{ new Date(emoji.created_at).toLocaleDateString() }}
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <template v-if="confirmDeleteId === emoji.id">
              <span class="text-sm text-theme-text-secondary">Delete?</span>
              <button
                type="button"
                class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded disabled:opacity-50"
                :disabled="busyId === emoji.id"
                @click="remove(emoji.id)">
                {{ busyId === emoji.id ? "Deleting..." : "Yes" }}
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
                @click="startEdit(emoji)">
                Edit
              </button>
              <button
                type="button"
                class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded"
                @click="confirmDeleteId = emoji.id">
                Delete
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- Loads the next page when scrolled into view -->
    <div v-if="hasMore" ref="sentinel" class="p-4 text-center text-sm text-theme-text-faint">
      {{ isLoading ? "Loading..." : "" }}
    </div>

    <div v-if="emojis.length === 0 && !isLoading && !hasMore" class="p-8 text-center">
      <PhSmiley class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />
      <p class="text-theme-text-muted">
        {{ query ? "No emojis match your search" : "No custom emojis yet" }}
      </p>
    </div>

    <CustomEmojiUploadModal v-if="isUploadOpen" @close="onUploadClosed" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, useTemplateRef, watch } from "vue"
import { PhPlus, PhSmiley } from "@phosphor-icons/vue"
import CustomEmojiUploadModal from "@/components/emoji/CustomEmojiUploadModal.vue"
import { useCustomEmojisStore, usePermissionsStore, useUsersStore } from "@/stores"
import { apiService } from "@/services/api"
import { Permission } from "@/types/permissions"
import type { CustomEmojiDto } from "@/types"

const customEmojisStore = useCustomEmojisStore()
const permissionsStore = usePermissionsStore()
const usersStore = useUsersStore()

const canUpload = computed(() => permissionsStore.can(Permission.UploadEmojis))

// The library is paged from the server; search runs there too (debounced).
const PAGE_SIZE = 100
const SEARCH_DEBOUNCE_MS = 250

const query = ref("")
const emojis = ref<CustomEmojiDto[]>([])
const total = ref(0)
const max = ref(0)
const isLoading = ref(false)
// null: nothing loaded yet; "": no more pages.
const cursor = ref<string | null>(null)
const hasMore = computed(() => cursor.value !== "")
// Bumped on reload so responses for an older query/list are dropped.
let listGeneration = 0

async function loadMore() {
  if (isLoading.value || !hasMore.value) return
  const gen = listGeneration
  isLoading.value = true
  error.value = null
  try {
    const page = await apiService.getCustomEmojiPage({
      limit: PAGE_SIZE,
      cursor: cursor.value || undefined,
      q: query.value.trim() || undefined,
    })
    if (gen !== listGeneration) return
    emojis.value = [...emojis.value, ...page.emojis]
    cursor.value = page.next_cursor
    total.value = page.total
    max.value = page.max
  } catch (err) {
    if (gen === listGeneration) {
      error.value = err instanceof Error && err.message ? err.message : "Failed to load emojis"
      cursor.value = ""
    }
  } finally {
    if (gen === listGeneration) isLoading.value = false
  }
  // The sentinel may still be visible (short page, tall screen): keep going.
  if (gen === listGeneration && sentinelVisible) void loadMore()
}

function reload() {
  listGeneration++
  isLoading.value = false
  emojis.value = []
  cursor.value = null
  void loadMore()
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(query, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(reload, SEARCH_DEBOUNCE_MS)
})

const sentinel = useTemplateRef<HTMLElement>("sentinel")
let sentinelVisible = false
const observer = new IntersectionObserver(([entry]) => {
  sentinelVisible = entry.isIntersecting
  if (sentinelVisible) void loadMore()
})
watch(sentinel, (el, old) => {
  if (old) observer.unobserve(old)
  if (el) observer.observe(el)
})

const editingId = ref<string | null>(null)
const confirmDeleteId = ref<string | null>(null)
const busyId = ref<string | null>(null)
const isUploadOpen = ref(false)
const error = ref<string | null>(null)
const draft = reactive({ name: "", aliases: "" })

const imageUrl = (emoji: CustomEmojiDto) => apiService.getCustomEmojiImageUrl(emoji)

const uploaderName = (id?: string) =>
  usersStore.allUsers.find((u) => u.id === id)?.nickname ?? "unknown"

const formatSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(0)} KB`

function startEdit(emoji: CustomEmojiDto) {
  editingId.value = emoji.id
  confirmDeleteId.value = null
  draft.name = emoji.name
  draft.aliases = emoji.aliases.join(", ")
}

function cancelEdit() {
  editingId.value = null
}

async function save(id: string) {
  if (busyId.value || !draft.name.trim()) return
  busyId.value = id
  error.value = null
  try {
    const updated = await customEmojisStore.update(id, {
      name: draft.name.trim(),
      aliases: draft.aliases
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean),
    })
    emojis.value = emojis.value.map((e) => (e.id === id ? updated : e))
    cancelEdit()
  } catch (err) {
    error.value = err instanceof Error && err.message ? err.message : "Failed to save emoji"
  } finally {
    busyId.value = null
  }
}

async function remove(id: string) {
  busyId.value = id
  error.value = null
  try {
    await customEmojisStore.remove(id)
    emojis.value = emojis.value.filter((e) => e.id !== id)
    total.value = Math.max(0, total.value - 1)
    confirmDeleteId.value = null
  } catch (err) {
    error.value = err instanceof Error && err.message ? err.message : "Failed to delete emoji"
  } finally {
    busyId.value = null
  }
}

function onUploadClosed() {
  isUploadOpen.value = false
  reload()
}

onMounted(() => {
  reload()
  if (usersStore.allUsers.length === 0) void usersStore.fetchAllUsers()
})

onUnmounted(() => {
  clearTimeout(searchTimer)
  observer.disconnect()
})
</script>
