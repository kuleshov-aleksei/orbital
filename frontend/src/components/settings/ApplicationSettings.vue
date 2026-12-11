<template>
  <div class="space-y-4">
    <h3
      v-if="!hideHeader"
      class="text-lg font-medium text-theme-text-primary flex items-center gap-2">
      <PhMonitor class="w-5 h-5 text-theme-accent" />
      Application Settings
    </h3>

    <p v-if="!isElectron()" class="text-sm text-theme-text-muted">
      These settings apply to the Orbital desktop application.
    </p>

    <div v-if="!isElectron()" class="bg-theme-bg-tertiary rounded-lg p-4">
      <p class="text-sm text-theme-text-muted">
        Orbital is currently running in a browser. Some settings are only available in the desktop
        application.
      </p>
    </div>

    <template v-else>
      <!-- Close Behavior Setting -->
      <div class="flex items-center justify-between pt-2 border-t border-theme-border">
        <div>
          <label class="text-sm font-medium text-theme-text-primary block">
            Hide to tray on close
          </label>

          <p class="text-xs text-theme-text-muted mt-0.5">
            When closing the window, Orbital will continue running in the system tray. Uncheck to
            quit the application completely.
          </p>
        </div>

        <button
          type="button"
          class="relative inline-flex h-6 w-12 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-theme-accent focus:ring-offset-2 focus:ring-offset-theme-bg-primary"
          :class="closeToTray ? 'bg-theme-accent' : 'bg-theme-bg-hover'"
          @click="toggleCloseToTray">
          <span
            class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform"
            :class="closeToTray ? 'translate-x-7' : 'translate-x-1'" />
        </button>
      </div>

      <!-- Interface scale (shell API 4+) -->
      <div v-if="uiScale" class="pt-2 border-t border-theme-border">
        <label id="ui-scale-label" class="text-sm font-medium text-theme-text-primary block">
          Interface scale
        </label>
        <p class="text-xs text-theme-text-muted mt-0.5">
          Make everything bigger, for example on a Steam Deck or another touch screen. Larger sizes
          may make the sidebars cramped on small screens.
        </p>

        <div
          role="radiogroup"
          aria-labelledby="ui-scale-label"
          class="mt-3 flex flex-wrap gap-2"
          data-testid="ui-scale-options">
          <button
            v-for="option in uiScaleOptions"
            :key="String(option.value)"
            type="button"
            role="radio"
            :aria-checked="uiScale.setting === option.value"
            class="min-h-9 px-3 rounded-lg border text-sm transition-colors"
            :class="
              uiScale.setting === option.value
                ? 'border-theme-accent bg-theme-accent/10 text-theme-text-primary'
                : 'border-theme-border text-theme-text-secondary hover:bg-theme-bg-hover'
            "
            @click="chooseUiScale(option.value)">
            {{ option.label }}
          </button>
        </div>
      </div>

      <!-- Taskbar flash on mentions -->
      <div class="flex items-center justify-between pt-2 border-t border-theme-border">
        <div>
          <label id="mention-flash-label" class="text-sm font-medium text-theme-text-primary block">
            Flash taskbar on mentions
          </label>

          <p class="text-xs text-theme-text-muted mt-0.5">
            Flash the Orbital taskbar entry when someone mentions you in a text channel while the
            window is not focused.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          :aria-checked="mentionTaskbarFlash"
          aria-labelledby="mention-flash-label"
          data-testid="mention-flash-toggle"
          class="relative inline-flex h-6 w-12 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-theme-accent focus:ring-offset-2 focus:ring-offset-theme-bg-primary"
          :class="mentionTaskbarFlash ? 'bg-theme-accent' : 'bg-theme-bg-hover'"
          @click="appSettingsStore.setMentionTaskbarFlash(!mentionTaskbarFlash)">
          <span
            class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform"
            :class="mentionTaskbarFlash ? 'translate-x-7' : 'translate-x-1'" />
        </button>
      </div>

      <!-- Keyboard Shortcuts Section -->
      <div class="pt-2 border-t border-theme-border">
        <h4 class="text-sm font-medium text-theme-text-primary mb-3">Keyboard Shortcuts</h4>

        <!-- Wayland Notice -->
        <div
          v-if="showWaylandNotice"
          class="mb-3 p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-lg flex items-start gap-2">
          <PhWarning class="w-5 h-5 text-yellow-500 flex-shrink-0 mt-0.5" />
          <div class="text-sm text-yellow-200">
            <p class="font-medium">Wayland detected</p>
            <p class="text-xs mt-1 opacity-80">
              Hotkey changes require app restart. After setting a new hotkey, close and reopen the
              app for changes to take effect.
            </p>
          </div>
        </div>

        <div class="space-y-3">
          <!-- Mute Toggle -->
          <div class="flex items-center justify-between">
            <span class="text-sm text-theme-text-secondary">Mute / Unmute</span>
            <HotkeyInput
              :enabled="hotkeys.mute.enabled"
              :accelerator="hotkeys.mute.accelerator"
              :can-capture="true"
              :show-reset="hotkeys.mute.accelerator !== defaultHotkeys.mute.accelerator"
              @update:enabled="(val) => updateHotkey('mute', { ...hotkeys.mute, enabled: val })"
              @update:accelerator="
                (val) => updateHotkey('mute', { ...hotkeys.mute, accelerator: val })
              "
              @reset="resetHotkey('mute')" />
          </div>

          <!-- Deafen Toggle -->
          <div class="flex items-center justify-between">
            <span class="text-sm text-theme-text-secondary">Deafen / Undeafen</span>
            <HotkeyInput
              :enabled="hotkeys.deafen.enabled"
              :accelerator="hotkeys.deafen.accelerator"
              :can-capture="true"
              :show-reset="hotkeys.deafen.accelerator !== defaultHotkeys.deafen.accelerator"
              @update:enabled="(val) => updateHotkey('deafen', { ...hotkeys.deafen, enabled: val })"
              @update:accelerator="
                (val) => updateHotkey('deafen', { ...hotkeys.deafen, accelerator: val })
              "
              @reset="resetHotkey('deafen')" />
          </div>

          <!-- Push to Talk -->
          <div class="flex items-center justify-between">
            <span class="text-sm text-theme-text-secondary">Push to Talk</span>
            <HotkeyInput
              :enabled="hotkeys.ptt.enabled"
              :accelerator="hotkeys.ptt.accelerator"
              :can-capture="true"
              :show-reset="hotkeys.ptt.accelerator !== defaultHotkeys.ptt.accelerator"
              @update:enabled="(val) => updateHotkey('ptt', { ...hotkeys.ptt, enabled: val })"
              @update:accelerator="
                (val) => updateHotkey('ptt', { ...hotkeys.ptt, accelerator: val })
              "
              @reset="resetHotkey('ptt')" />
          </div>

          <!-- Reset All -->
          <div v-if="hasCustomHotkeys" class="flex justify-end pt-2">
            <button
              type="button"
              class="text-sm text-theme-accent hover:underline"
              @click="resetAllHotkeys">
              Reset all shortcuts
            </button>
          </div>
        </div>

        <SoundboardHotkeys v-if="customHotkeysSupported" :builtin-hotkeys="hotkeys" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"
import { useAppSettingsStore, type HotkeySetting } from "@/stores/appSettings"
import {
  isElectron,
  getCloseToTray,
  setCloseToTray,
  hasSelectedCloseBehavior,
  setHotkeys,
  resetHotkeys,
  getHotkeys,
  pauseHotkeys,
  resumeHotkeys,
  getIsWayland,
  getHotkeyBackend,
  getUiScale,
  setUiScale,
  supportsCustomHotkeys,
  type HotkeysConfig,
} from "@/services/electron"
import type { ElectronUiScaleInfo } from "@/types"
import { PhMonitor, PhWarning } from "@phosphor-icons/vue"
import HotkeyInput from "./HotkeyInput.vue"
import SoundboardHotkeys from "./SoundboardHotkeys.vue"

defineProps<{
  hideHeader?: boolean
}>()

const appSettingsStore = useAppSettingsStore()

const closeToTray = computed(() => appSettingsStore.closeToTray)
const mentionTaskbarFlash = computed(() => appSettingsStore.mentionTaskbarFlash)
const hotkeys = computed(() => appSettingsStore.hotkeys)
const hasCustomHotkeys = computed(() => appSettingsStore.hasCustomHotkeys)
const isWayland = ref(false)
const showWaylandNotice = ref(false)
const hotkeyBackend = ref("")
// Older desktop shells (shell API < 7) can't register user-defined hotkeys.
const customHotkeysSupported = supportsCustomHotkeys()

const uiScale = ref<ElectronUiScaleInfo | null>(null)
const percent = (factor: number) => `${Math.round(factor * 100)}%`
const uiScaleOptions = computed(() => [
  { value: "auto" as const, label: `Auto (${percent(uiScale.value?.auto ?? 1)})` },
  ...[1, 1.25, 1.5, 1.75, 2].map((value) => ({ value, label: percent(value) })),
])

async function chooseUiScale(value: "auto" | number) {
  const info = await setUiScale(value)
  if (info) uiScale.value = info
}

const defaultHotkeys: HotkeysConfig = {
  mute: { enabled: true, accelerator: "CommandOrControl+M" },
  deafen: { enabled: true, accelerator: "CommandOrControl+D" },
  ptt: { enabled: true, accelerator: "CommandOrControl+Space" },
}

onMounted(async () => {
  if (isElectron()) {
    uiScale.value = await getUiScale()
    isWayland.value = await getIsWayland()
    hotkeyBackend.value = await getHotkeyBackend()

    // The portal backend (e.g. GNOME Wayland) can't re-register hotkeys live,
    // so changes need an app restart there. KGlobalAccel (KDE) and native
    // backends re-register instantly — pause while capturing instead.
    if (hotkeyBackend.value !== "portal") {
      await pauseHotkeys()
    }

    showWaylandNotice.value = isWayland.value && hotkeyBackend.value === "portal"

    const mainCloseToTray = await getCloseToTray()
    const mainHasSelected = await hasSelectedCloseBehavior()

    if (mainHasSelected) {
      appSettingsStore.settings.closeToTray = mainCloseToTray ?? true
      appSettingsStore.settings.hasSelectedCloseBehavior = true
    }

    const mainHotkeys = await getHotkeys()
    if (mainHotkeys) {
      appSettingsStore.settings.hotkeys = mainHotkeys
    }
  }
})

onUnmounted(async () => {
  if (isElectron() && hotkeyBackend.value !== "portal") {
    await resumeHotkeys()
  }
})

async function toggleCloseToTray() {
  const newValue = !closeToTray.value
  appSettingsStore.setCloseToTray(newValue)

  if (isElectron()) {
    await setCloseToTray(newValue)
  }
}

async function updateHotkey(action: keyof HotkeysConfig, setting: HotkeySetting) {
  const newHotkeys: HotkeysConfig = JSON.parse(
    JSON.stringify({ ...hotkeys.value, [action]: setting }),
  )
  appSettingsStore.settings.hotkeys = newHotkeys
  appSettingsStore.saveSettings()

  if (isElectron()) {
    await setHotkeys(newHotkeys)
  }
}

async function resetHotkey(action: keyof HotkeysConfig) {
  const newHotkeys: HotkeysConfig = JSON.parse(
    JSON.stringify({ ...hotkeys.value, [action]: defaultHotkeys[action] }),
  )
  appSettingsStore.settings.hotkeys = newHotkeys
  appSettingsStore.saveSettings()

  if (isElectron()) {
    await setHotkeys(newHotkeys)
  }
}

async function resetAllHotkeys() {
  appSettingsStore.resetHotkeys()

  if (isElectron()) {
    await resetHotkeys()
  }
}
</script>
