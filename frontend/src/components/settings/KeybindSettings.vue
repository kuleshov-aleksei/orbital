<template>
  <div>
    <SettingsSection
      id="voice-shortcuts"
      title="Voice shortcuts"
      description="Work everywhere, even when Orbital is in the background.">
      <template v-if="hasCustomHotkeys" #actions>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
          @click="resetAllHotkeys">
          <PhArrowCounterClockwise class="h-3.5 w-3.5" />
          Reset all shortcuts
        </button>
      </template>

      <div v-if="showWaylandNotice" class="py-3">
        <SettingsCallout tone="warning" title="Wayland detected">
          Hotkey changes need an app restart. After setting a new hotkey, close and reopen Orbital.
        </SettingsCallout>
      </div>

      <SettingRow
        v-for="action in actions"
        :key="action.id"
        :label="action.label"
        :description="action.description"
        :setting="`hotkey-${action.id}`">
        <HotkeyInput
          class="w-72"
          :label="action.label"
          :enabled="hotkeys[action.id].enabled"
          :accelerator="hotkeys[action.id].accelerator"
          :can-capture="true"
          :show-reset="hotkeys[action.id].accelerator !== DEFAULT_HOTKEYS[action.id].accelerator"
          @update:enabled="
            (val) => updateHotkey(action.id, { ...hotkeys[action.id], enabled: val })
          "
          @update:accelerator="
            (val) => updateHotkey(action.id, { ...hotkeys[action.id], accelerator: val })
          "
          @reset="resetHotkey(action.id)" />
      </SettingRow>
    </SettingsSection>

    <SettingsSection
      v-if="customHotkeysSupported"
      id="soundboard-shortcuts"
      title="Soundboard shortcuts"
      description="Play a sound in your current call from anywhere. F-keys and numpad keys work without a modifier.">
      <SoundboardHotkeys :builtin-hotkeys="hotkeys" />
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"
import { PhArrowCounterClockwise } from "@phosphor-icons/vue"
import { DEFAULT_HOTKEYS, useAppSettingsStore, type HotkeySetting } from "@/stores/appSettings"
import {
  isElectron,
  setHotkeys,
  resetHotkeys,
  getHotkeys,
  pauseHotkeys,
  resumeHotkeys,
  getIsWayland,
  getHotkeyBackend,
  supportsCustomHotkeys,
  type HotkeysConfig,
} from "@/services/electron"
import HotkeyInput from "./HotkeyInput.vue"
import SoundboardHotkeys from "./SoundboardHotkeys.vue"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingsCallout from "./ui/SettingsCallout.vue"

const appSettingsStore = useAppSettingsStore()

const hotkeys = computed(() => appSettingsStore.hotkeys)
const hasCustomHotkeys = computed(() => appSettingsStore.hasCustomHotkeys)
const showWaylandNotice = ref(false)
const hotkeyBackend = ref("")
// Older desktop shells (shell API < 7) can't register user-defined hotkeys.
const customHotkeysSupported = supportsCustomHotkeys()

const actions: { id: keyof HotkeysConfig; label: string; description: string }[] = [
  { id: "mute", label: "Mute / Unmute", description: "Toggle your microphone." },
  { id: "deafen", label: "Deafen / Undeafen", description: "Stop hearing the call, and mute." },
  { id: "ptt", label: "Push to talk", description: "Hold to talk while muted." },
]

/** Reads the hotkeys the main process actually registered. */
async function syncFromMain() {
  const mainHotkeys = await getHotkeys()
  if (mainHotkeys) {
    appSettingsStore.settings.hotkeys = mainHotkeys
    appSettingsStore.saveSettings()
  }
}

onMounted(async () => {
  if (!isElectron()) return
  const isWayland = await getIsWayland()
  hotkeyBackend.value = await getHotkeyBackend()

  // The portal backend (e.g. GNOME Wayland) can't re-register hotkeys live,
  // so changes need an app restart there. KGlobalAccel (KDE) and native
  // backends re-register instantly — pause while capturing instead.
  if (hotkeyBackend.value !== "portal") {
    await pauseHotkeys()
  }
  showWaylandNotice.value = isWayland && hotkeyBackend.value === "portal"

  await syncFromMain()
})

onUnmounted(async () => {
  if (isElectron() && hotkeyBackend.value !== "portal") {
    await resumeHotkeys()
  }
})

async function applyHotkeys(value: HotkeysConfig) {
  // Plain copy: reactive proxies can't be structured-cloned over Electron IPC.
  const next: HotkeysConfig = JSON.parse(JSON.stringify(value))
  appSettingsStore.settings.hotkeys = next
  appSettingsStore.saveSettings()
  if (isElectron()) await setHotkeys(next)
}

async function updateHotkey(action: keyof HotkeysConfig, setting: HotkeySetting) {
  await applyHotkeys({ ...hotkeys.value, [action]: { ...setting } })
}

async function resetHotkey(action: keyof HotkeysConfig) {
  await updateHotkey(action, {
    ...hotkeys.value[action],
    accelerator: DEFAULT_HOTKEYS[action].accelerator,
  })
}

async function resetAllHotkeys() {
  appSettingsStore.resetHotkeys()
  if (isElectron()) {
    await resetHotkeys()
    await syncFromMain()
  }
}
</script>
