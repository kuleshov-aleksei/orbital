<template>
  <div class="pt-3" data-testid="soundboard-hotkeys">
    <div class="flex items-center justify-between mb-2">
      <span class="text-sm font-medium text-theme-text-primary">Soundboard shortcuts</span>
    </div>
    <p class="text-xs text-theme-text-muted mb-3">
      Play a sound in your current call from anywhere. F-keys and numpad keys work without a
      modifier.
    </p>

    <div class="space-y-2">
      <div v-for="row in rows" :key="row.id" data-testid="soundboard-hotkey-row">
        <div class="flex items-center gap-2">
          <div class="relative w-40 shrink-0">
            <button
              type="button"
              class="w-full flex items-center gap-2 px-2 py-2 rounded-md border border-theme-border bg-theme-bg-secondary hover:border-theme-text-muted text-left text-sm"
              :title="soundFor(row) ? 'Change sound' : 'This sound was removed'"
              @pointerdown.stop
              @click="togglePicker(row.id)">
              <template v-if="soundFor(row)">
                <EmojiGlyph
                  v-if="soundFor(row)!.emoji"
                  :emoji-ref="soundFor(row)!.emoji"
                  :size="16" />
                <PhSpeakerHigh v-else class="w-4 h-4 text-theme-text-muted shrink-0" />
                <span class="truncate text-theme-text-primary">{{ soundFor(row)!.name }}</span>
              </template>
              <template v-else>
                <PhWarning class="w-4 h-4 text-yellow-500 shrink-0" />
                <span class="truncate text-theme-text-muted line-through">{{
                  labelName(row.label)
                }}</span>
              </template>
            </button>
            <SoundPickerDropdown
              v-if="pickerFor === row.id"
              @pick="(sound) => changeSound(row.id, sound)"
              @close="pickerFor = null" />
          </div>

          <div class="flex-1 min-w-0">
            <HotkeyInput
              :enabled="row.enabled"
              :accelerator="row.accelerator"
              :can-capture="true"
              :allow-bare-keys="true"
              :invalid="!!errors[row.id]"
              :hide-reset="true"
              @update:enabled="(val) => patchRow(row.id, { enabled: val })"
              @update:accelerator="(val) => changeAccelerator(row.id, val)" />
          </div>

          <button
            type="button"
            class="p-2 text-theme-text-muted hover:text-red-400 rounded-md hover:bg-theme-bg-hover transition-colors"
            title="Remove shortcut"
            data-testid="soundboard-hotkey-remove"
            @click="removeRow(row.id)">
            <PhTrash class="w-4 h-4" />
          </button>
        </div>
        <p v-if="errors[row.id]" class="text-xs text-red-400 mt-1 ml-[10.5rem]">
          {{ errors[row.id] }}
        </p>
        <p
          v-else-if="!soundFor(row) && soundboardStore.isLoaded"
          class="text-xs text-theme-text-muted mt-1">
          This sound was removed from the soundboard. Pick another one or remove the shortcut.
        </p>
      </div>
    </div>

    <div class="relative mt-3">
      <button
        v-if="rows.length < MAX_CUSTOM_HOTKEYS"
        type="button"
        class="flex items-center gap-1.5 text-sm text-theme-accent hover:underline"
        data-testid="soundboard-hotkey-add"
        @pointerdown.stop
        @click="togglePicker(NEW_ROW)">
        <PhPlus class="w-4 h-4" />
        Add sound shortcut
      </button>
      <SoundPickerDropdown v-if="pickerFor === NEW_ROW" @pick="addRow" @close="pickerFor = null" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue"
import { PhPlus, PhSpeakerHigh, PhTrash, PhWarning } from "@phosphor-icons/vue"
import EmojiGlyph from "@/components/EmojiGlyph.vue"
import HotkeyInput from "./HotkeyInput.vue"
import SoundPickerDropdown from "./SoundPickerDropdown.vue"
import { useSoundboardStore } from "@/stores"
import { getCustomHotkeys, setCustomHotkeys } from "@/services/electron"
import { SOUNDBOARD_ACTION_PREFIX } from "@/composables/useKeyboardShortcuts"
import type { CustomHotkey, HotkeysConfig, SoundboardSound } from "@/types"

const props = defineProps<{
  /** Mute/deafen/PTT keys, checked for clashes. */
  builtinHotkeys: HotkeysConfig
}>()
// Mirrors MAX_CUSTOM_HOTKEYS in electron/main/features/customHotkeysPlan.ts.
const MAX_CUSTOM_HOTKEYS = 100
const NEW_ROW = "__new__"
const LABEL_PREFIX = "Soundboard: "

const soundboardStore = useSoundboardStore()

const rows = ref<CustomHotkey[]>([])
const errors = ref<Record<string, string>>({})
const pickerFor = ref<string | null>(null)

onMounted(async () => {
  rows.value = await getCustomHotkeys()
  void soundboardStore.ensureLoaded()
})

function soundIdOf(row: CustomHotkey): string {
  return row.action.startsWith(SOUNDBOARD_ACTION_PREFIX)
    ? row.action.slice(SOUNDBOARD_ACTION_PREFIX.length)
    : ""
}

function soundFor(row: CustomHotkey): SoundboardSound | undefined {
  const id = soundIdOf(row)
  return soundboardStore.sounds.find((s) => s.id === id)
}

function labelName(label: string): string {
  return label.startsWith(LABEL_PREFIX) ? label.slice(LABEL_PREFIX.length) : label
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("")
}

/** Order-insensitive form of an accelerator, for clash checks. */
function canonical(accelerator: string): string {
  const parts = accelerator
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .map((p) => (p === "control" || p === "ctrl" || p === "cmdorctrl" ? "commandorcontrol" : p))
  const key = parts.pop() ?? ""
  return [...parts.sort(), key].join("+")
}

function clashFor(id: string, accelerator: string): string | null {
  const target = canonical(accelerator)
  const builtinNames: Record<keyof HotkeysConfig, string> = {
    mute: "Mute / Unmute",
    deafen: "Deafen / Undeafen",
    ptt: "Push to Talk",
  }
  for (const key of Object.keys(builtinNames) as (keyof HotkeysConfig)[]) {
    const setting = props.builtinHotkeys[key]
    if (setting.enabled && setting.accelerator && canonical(setting.accelerator) === target) {
      return `Already used by ${builtinNames[key]}`
    }
  }
  const other = rows.value.find(
    (r) => r.id !== id && r.accelerator && canonical(r.accelerator) === target,
  )
  if (other) {
    const sound = soundFor(other)
    return `Already used by ${sound ? sound.name : labelName(other.label)}`
  }
  return null
}

async function save(next: CustomHotkey[]): Promise<void> {
  rows.value = next
  await setCustomHotkeys(next)
}

function togglePicker(id: string): void {
  pickerFor.value = pickerFor.value === id ? null : id
}

function patchRow(id: string, patch: Partial<CustomHotkey>): Promise<void> {
  return save(rows.value.map((r) => (r.id === id ? { ...r, ...patch } : r)))
}

async function changeAccelerator(id: string, accelerator: string): Promise<void> {
  const clash = clashFor(id, accelerator)
  if (clash) {
    errors.value = { ...errors.value, [id]: clash }
    return
  }
  const next = { ...errors.value }
  delete next[id]
  errors.value = next
  await patchRow(id, { accelerator })
}

async function changeSound(id: string, sound: SoundboardSound): Promise<void> {
  pickerFor.value = null
  await patchRow(id, {
    action: `${SOUNDBOARD_ACTION_PREFIX}${sound.id}`,
    label: `${LABEL_PREFIX}${sound.name}`,
  })
}

async function addRow(sound: SoundboardSound): Promise<void> {
  pickerFor.value = null
  await save([
    ...rows.value,
    {
      id: newId(),
      action: `${SOUNDBOARD_ACTION_PREFIX}${sound.id}`,
      label: `${LABEL_PREFIX}${sound.name}`,
      enabled: true,
      accelerator: "",
    },
  ])
}

async function removeRow(id: string): Promise<void> {
  const next = { ...errors.value }
  delete next[id]
  errors.value = next
  await save(rows.value.filter((r) => r.id !== id))
}
</script>
