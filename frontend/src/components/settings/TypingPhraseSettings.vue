<template>
  <!-- Typing indicator: "{name} is smashing the keyboard" instead of "is typing…" -->
  <div class="space-y-3 pt-2" data-testid="typing-phrase-settings">
    <div>
      <span class="text-sm font-medium text-theme-text-primary block">Typing indicator</span>
      <p class="text-xs text-theme-text-muted mt-0.5">
        What others see while you type in a text channel. Put
        <code class="px-1 rounded bg-theme-bg-tertiary">{name}</code> where your name goes. With
        several phrases, a random one is shown each time you start typing.
      </p>
    </div>

    <div class="space-y-2">
      <div v-for="(_, i) in draft" :key="i" class="space-y-1">
        <div class="flex items-center gap-2">
          <input
            v-model="draft[i]"
            type="text"
            :maxlength="MAX_TYPING_PHRASE_LENGTH * 2"
            placeholder="{name} is smashing the keyboard"
            :aria-label="`Typing phrase ${i + 1}`"
            class="flex-1 min-w-0 px-3 py-1.5 bg-theme-bg-primary border rounded text-theme-text-primary text-sm focus:outline-none focus:border-theme-accent"
            :class="errors[i] ? 'border-red-400' : 'border-theme-border'"
            :data-testid="`typing-phrase-input-${i}`" />
          <button
            type="button"
            class="p-1 text-theme-text-muted hover:text-theme-text-primary transition-colors"
            :aria-label="`Remove typing phrase ${i + 1}`"
            title="Remove"
            @click="removePhrase(i)">
            <PhX class="w-4 h-4" />
          </button>
        </div>
        <div v-if="errors[i]" class="text-xs text-red-400">{{ errors[i] }}</div>
        <div v-else-if="draft[i]?.trim()" class="text-xs text-theme-text-muted truncate">
          <span class="typing-dots" aria-hidden="true"><span /><span /><span /></span>
          {{ preview(draft[i]!) }}
        </div>
      </div>

      <p
        v-if="!draft.length"
        class="text-xs text-theme-text-muted bg-theme-bg-tertiary rounded-lg p-3"
        data-testid="typing-phrase-default">
        Others see "{{ userStore.nickname }} is typing…".
      </p>
    </div>

    <div v-if="draft.length < MAX_TYPING_PHRASES" class="flex flex-wrap gap-1.5">
      <button
        type="button"
        class="px-2 py-1 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary text-xs rounded transition-colors inline-flex items-center gap-1"
        data-testid="typing-phrase-add"
        @click="addPhrase('')">
        <PhPlus class="w-3 h-3" />
        Add phrase
      </button>
      <button
        v-for="preset in unusedPresets"
        :key="preset"
        type="button"
        class="px-2 py-1 border border-theme-border hover:bg-theme-bg-hover text-theme-text-muted hover:text-theme-text-primary text-xs rounded transition-colors"
        @click="addPhrase(preset)">
        {{ preset }}
      </button>
    </div>

    <div v-if="isDirty" class="flex items-center gap-2">
      <button
        type="button"
        :disabled="isSaving || hasErrors || !connectionStore.isOnline"
        class="px-3 py-1 bg-theme-accent hover:bg-theme-accent/80 disabled:bg-theme-bg-tertiary disabled:cursor-not-allowed text-theme-text-on-accent text-xs rounded transition-colors"
        data-testid="typing-phrase-save"
        @click="save">
        {{ isSaving ? "Saving..." : "Save" }}
      </button>
      <button
        type="button"
        :disabled="isSaving"
        class="px-3 py-1 bg-theme-bg-tertiary hover:bg-theme-bg-secondary disabled:cursor-not-allowed text-theme-text-primary text-xs rounded transition-colors"
        @click="reset">
        Cancel
      </button>
      <span v-if="!connectionStore.isOnline" class="text-xs text-theme-text-muted">
        Offline: you can save once you're back online.
      </span>
    </div>

    <div v-if="saveError" class="text-xs text-red-400" data-testid="typing-phrase-error">
      {{ saveError }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { PhPlus, PhX } from "@phosphor-icons/vue"
import { useConnectionStore, useUserStore, useUsersStore } from "@/stores"
import {
  MAX_TYPING_PHRASES,
  MAX_TYPING_PHRASE_LENGTH,
  TYPING_PHRASE_PRESETS,
  cleanTypingPhrases,
  typingLabel,
  typingPhraseError,
} from "@/services/typingPhrases"

const userStore = useUserStore()
const usersStore = useUsersStore()
const connectionStore = useConnectionStore()

const saved = computed(
  () => usersStore.allUsers.find((u) => u.id === userStore.userId)?.typing_phrases ?? [],
)

const draft = ref<string[]>([...saved.value])
const isSaving = ref(false)
const saveError = ref("")

// Follow changes made elsewhere (another device) unless there are unsaved edits.
watch(saved, (next, prev) => {
  if (sameList(draft.value, prev ?? [])) draft.value = [...next]
})

const errors = computed(() => draft.value.map((p) => typingPhraseError(p)))
const hasErrors = computed(() => errors.value.some(Boolean))
const isDirty = computed(() => !sameList(cleanTypingPhrases(draft.value), saved.value))
const unusedPresets = computed(() =>
  TYPING_PHRASE_PRESETS.filter((p) => !cleanTypingPhrases(draft.value).includes(p)),
)

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

function preview(phrase: string): string {
  return typingLabel(userStore.nickname, [phrase.trim()])
}

function addPhrase(text: string) {
  if (draft.value.length >= MAX_TYPING_PHRASES) return
  draft.value.push(text)
}

function removePhrase(i: number) {
  draft.value.splice(i, 1)
}

function reset() {
  draft.value = [...saved.value]
  saveError.value = ""
}

async function save() {
  if (hasErrors.value || isSaving.value) return
  isSaving.value = true
  saveError.value = ""
  try {
    await usersStore.setMyTypingPhrases(userStore.userId, cleanTypingPhrases(draft.value))
    draft.value = [...saved.value]
  } catch (err) {
    console.error("Failed to save typing phrases:", err)
    saveError.value = "Failed to save typing phrases"
  } finally {
    isSaving.value = false
  }
}
</script>

<style scoped>
.typing-dots {
  display: inline-flex;
  gap: 2px;
  margin-right: 4px;
  vertical-align: middle;
}
.typing-dots span {
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background: currentColor;
  opacity: 0.6;
}
</style>
