<template>
  <div>
    <SettingsSection id="window" title="Window">
      <SettingRow
        v-slot="{ labelId }"
        label="Hide to tray on close"
        description="Closing the window keeps Orbital running in the system tray. Turn off to quit instead."
        setting="close-to-tray">
        <ToggleSwitch
          :model-value="closeToTray"
          :labelledby="labelId"
          data-testid="close-to-tray-toggle"
          @update:model-value="toggleCloseToTray" />
      </SettingRow>
    </SettingsSection>

    <!-- Interface scale (shell API 4+) -->
    <SettingsSection
      v-if="uiScale"
      id="scale"
      title="Interface scale"
      description="Make everything bigger, for example on a Steam Deck or another touch screen. Larger sizes may make the sidebars cramped on small screens.">
      <div
        role="radiogroup"
        aria-label="Interface scale"
        class="flex flex-wrap gap-2 py-3"
        data-testid="ui-scale-options">
        <button
          v-for="option in uiScaleOptions"
          :key="String(option.value)"
          type="button"
          role="radio"
          :aria-checked="uiScale.setting === option.value"
          class="h-9 rounded-lg border px-3 text-sm transition-colors"
          :class="
            uiScale.setting === option.value
              ? 'border-theme-accent bg-theme-accent/10 text-theme-text-primary'
              : 'border-theme-border text-theme-text-secondary hover:bg-theme-bg-hover'
          "
          @click="chooseUiScale(option.value)">
          {{ option.label }}
        </button>
      </div>
    </SettingsSection>

    <SettingsSection id="notifications" title="Notifications">
      <SettingRow
        id="mention-flash-label"
        label="Flash taskbar on mentions"
        description="Flash the Orbital taskbar entry when someone mentions you in a text channel while the window is not focused."
        setting="mention-flash">
        <ToggleSwitch
          :model-value="mentionTaskbarFlash"
          labelledby="mention-flash-label"
          data-testid="mention-flash-toggle"
          @update:model-value="appSettingsStore.setMentionTaskbarFlash" />
      </SettingRow>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { useAppSettingsStore } from "@/stores/appSettings"
import {
  isElectron,
  getCloseToTray,
  setCloseToTray,
  hasSelectedCloseBehavior,
  getUiScale,
  setUiScale,
} from "@/services/electron"
import type { ElectronUiScaleInfo } from "@/types"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"

const appSettingsStore = useAppSettingsStore()

const closeToTray = computed(() => appSettingsStore.closeToTray)
const mentionTaskbarFlash = computed(() => appSettingsStore.mentionTaskbarFlash)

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

async function toggleCloseToTray(value: boolean) {
  appSettingsStore.setCloseToTray(value)
  if (isElectron()) await setCloseToTray(value)
}

onMounted(async () => {
  if (!isElectron()) return
  uiScale.value = await getUiScale()

  const mainCloseToTray = await getCloseToTray()
  const mainHasSelected = await hasSelectedCloseBehavior()
  if (mainHasSelected) {
    appSettingsStore.settings.closeToTray = mainCloseToTray ?? true
    appSettingsStore.settings.hasSelectedCloseBehavior = true
  }
})
</script>
