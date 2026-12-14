<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50 p-4 safe-area-pad"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      data-testid="ny2026-decorate-modal"
      @click.self="close">
      <div
        class="bg-theme-bg-secondary rounded-lg shadow-xl w-full max-w-3xl max-h-full flex flex-col overflow-hidden">
        <div class="flex items-center gap-3 px-4 py-3 border-b border-theme-border">
          <UserAvatar :user-id="ownerId" :size="28" :show-status="false" />
          <h2 class="flex-1 min-w-0 truncate text-base font-semibold text-theme-text-primary">
            {{ title }}
          </h2>
          <button
            type="button"
            class="p-1.5 rounded text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover"
            aria-label="Close"
            @click="close">
            <PhX class="w-5 h-5" />
          </button>
        </div>

        <div class="flex-1 min-h-0 flex flex-col md:flex-row gap-4 p-4 overflow-y-auto">
          <!-- The tree -->
          <div class="flex-1 min-w-0 flex items-center justify-center">
            <TreeCanvas
              v-model:drafts="drafts"
              v-model:selected="selected"
              class="w-full max-w-[min(24rem,calc(60vh*0.82))] mx-auto"
              :ornaments="ornaments"
              :editor-id="isOwn ? undefined : userStore.userId" />
          </div>

          <!-- Own tree: view only -->
          <div v-if="isOwn" class="md:w-64 flex flex-col gap-3 text-sm text-theme-text-secondary">
            <p>Your tree is decorated by your friends.</p>
            <p v-if="!ornaments.length" class="text-theme-text-muted">No toys yet.</p>
          </div>

          <!-- Someone else's tree: my toys -->
          <div v-else class="md:w-64 flex flex-col gap-3">
            <div class="flex items-baseline justify-between">
              <span class="text-sm font-semibold text-theme-text-primary">Your toys</span>
              <span class="text-xs text-theme-text-muted" data-testid="ny2026-toy-count">
                {{ drafts.length }} / {{ ny.maxPerTree }} on this tree
              </span>
            </div>

            <div
              v-if="ny.unlocked.length"
              class="grid grid-cols-5 md:grid-cols-4 gap-1.5"
              data-testid="ny2026-tray">
              <button
                v-for="toy in ny.unlocked"
                :key="toy"
                type="button"
                class="orb-button orb-button-secondary aspect-square rounded-md bg-theme-bg-tertiary hover:bg-theme-bg-hover p-1 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                :disabled="drafts.length >= ny.maxPerTree"
                :title="
                  drafts.length >= ny.maxPerTree ? 'Remove a toy to add another' : 'Add to the tree'
                "
                @click="addToy(toy)">
                <img :src="toyImage(toy)" alt="" class="w-full h-full object-contain" />
              </button>
            </div>
            <div v-else class="text-sm text-theme-text-muted space-y-2">
              <p>You have no toys yet. Each advent calendar day gives you one.</p>
              <button
                v-if="ny.state?.calendar_active"
                type="button"
                class="orb-button orb-button-primary px-3 py-1.5 rounded bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent text-sm"
                @click="ny.openCalendar()">
                Open the advent calendar
              </button>
            </div>

            <!-- Selected toy -->
            <div v-if="selectedDraft" class="rounded-md bg-theme-bg-tertiary p-3 space-y-2">
              <label class="flex items-center justify-between text-xs text-theme-text-muted">
                <span>Rotation</span>
                <span>{{ selectedDraft.rotation }}°</span>
              </label>
              <input
                type="range"
                min="-180"
                max="180"
                step="1"
                class="w-full accent-theme-accent"
                :value="selectedDraft.rotation"
                aria-label="Rotation"
                @input="setRotation(($event.target as HTMLInputElement).valueAsNumber)" />
              <label class="flex items-center justify-between text-xs text-theme-text-muted">
                <span>Size</span>
                <span>{{ selectedDraft.scale.toFixed(1) }}×</span>
              </label>
              <input
                type="range"
                :min="MIN_SCALE"
                :max="MAX_SCALE"
                step="0.1"
                class="w-full accent-theme-accent"
                :value="selectedDraft.scale"
                aria-label="Size"
                @input="setScale(($event.target as HTMLInputElement).valueAsNumber)" />
              <button
                type="button"
                class="w-full flex items-center justify-center gap-1.5 px-2 py-1 rounded text-sm text-theme-danger hover:bg-theme-bg-hover"
                @click="removeSelected">
                <PhTrash class="w-4 h-4" />
                Remove
              </button>
            </div>
            <p v-else-if="drafts.length" class="text-xs text-theme-text-muted">
              Drag a toy to move it. Pick it to rotate, resize or remove it.
            </p>

            <p v-if="error" class="text-sm text-theme-danger" role="alert">{{ error }}</p>

            <div class="mt-auto flex gap-2 pt-2">
              <button
                type="button"
                class="flex-1 px-3 py-2 rounded text-sm text-theme-text-secondary hover:bg-theme-bg-hover"
                @click="close">
                Cancel
              </button>
              <button
                type="button"
                class="orb-button orb-button-primary flex-1 px-3 py-2 rounded text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent disabled:opacity-50"
                :disabled="saving || !dirty || !connection.isOnline"
                data-testid="ny2026-save"
                @click="save">
                {{ saving ? "Saving..." : "Save" }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { PhTrash, PhX } from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import TreeCanvas from "./TreeCanvas.vue"
import { useConnectionStore, useNY2026Store, useUserStore, useUsersStore } from "@/stores"
import { MAX_SCALE, MIN_SCALE, toyImage } from "@/stores/ny2026"
import { ny2026ErrorMessage } from "@/services/ny2026Api"
import type { NY2026OrnamentDraft } from "@/types/ny2026"

const props = defineProps<{ ownerId: string }>()
const emit = defineEmits<{ close: [] }>()

const ny = useNY2026Store()
const userStore = useUserStore()
const usersStore = useUsersStore()
const connection = useConnectionStore()

const isOwn = computed(() => props.ownerId === userStore.userId)
const title = computed(() =>
  isOwn.value ? "Your Christmas tree" : `${usersStore.displayName(props.ownerId)}'s Christmas tree`,
)
const ornaments = computed(() => ny.trees[props.ownerId] ?? [])

const drafts = ref<NY2026OrnamentDraft[]>([])
const selected = ref<string | null>(null)
const saving = ref(false)
const error = ref("")
let keySeq = 0
let savedSnapshot = "[]"

const snapshot = (list: NY2026OrnamentDraft[]) =>
  JSON.stringify(list.map((d) => [d.toyId, d.x, d.y, d.rotation, d.scale]))
const dirty = computed(() => snapshot(drafts.value) !== savedSnapshot)

/** Start editing from what is saved (my toys on this tree). */
function resetDrafts() {
  if (isOwn.value) return
  drafts.value = ornaments.value
    .filter((o) => o.placed_by === userStore.userId)
    .map((o) => ({
      key: `k${keySeq++}`,
      toyId: o.toy_id,
      x: o.x,
      y: o.y,
      rotation: o.rotation,
      scale: o.scale || 1,
    }))
  savedSnapshot = snapshot(drafts.value)
  selected.value = null
}

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === "Escape") close()
}
onUnmounted(() => window.removeEventListener("keydown", onKeydown))

onMounted(async () => {
  window.addEventListener("keydown", onKeydown)
  if (!ny.state) void ny.loadState()
  await ny.loadTree(props.ownerId)
  resetDrafts()
})

// Someone else changed the tree while it is open: keep my unsaved edits.
watch(ornaments, () => {
  if (!dirty.value) resetDrafts()
})

const selectedDraft = computed(() => drafts.value.find((d) => d.key === selected.value) ?? null)

function addToy(toyId: string) {
  if (drafts.value.length >= ny.maxPerTree) return
  // A small spread so several new toys don't stack exactly.
  const n = drafts.value.length
  const draft: NY2026OrnamentDraft = {
    key: `k${keySeq++}`,
    toyId,
    x: 0.5 + (n - 1) * 0.2,
    y: 0.55,
    rotation: 0,
    scale: 1,
  }
  drafts.value = [...drafts.value, draft]
  selected.value = draft.key
}

function setRotation(value: number) {
  const key = selected.value
  if (!key || Number.isNaN(value)) return
  drafts.value = drafts.value.map((d) => (d.key === key ? { ...d, rotation: value } : d))
}

function setScale(value: number) {
  const key = selected.value
  if (!key || Number.isNaN(value)) return
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, value))
  drafts.value = drafts.value.map((d) => (d.key === key ? { ...d, scale } : d))
}

function removeSelected() {
  drafts.value = drafts.value.filter((d) => d.key !== selected.value)
  selected.value = null
}

async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ""
  try {
    await ny.saveOrnaments(props.ownerId, drafts.value)
    savedSnapshot = snapshot(drafts.value)
    close()
  } catch (e) {
    error.value = ny2026ErrorMessage(e, "Couldn't save your toys.")
  } finally {
    saving.value = false
  }
}

function close() {
  emit("close")
}
</script>
