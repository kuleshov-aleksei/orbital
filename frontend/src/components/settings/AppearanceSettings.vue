<template>
  <div>
    <SettingsSection
      id="theme"
      title="Theme"
      description="Saved on this device. Every theme is dark, tuned for long evenings in voice.">
      <div
        class="grid grid-cols-2 gap-3 py-3 sm:grid-cols-3"
        role="radiogroup"
        aria-label="Color theme">
        <button
          v-for="theme in themes"
          :key="theme.id"
          type="button"
          role="radio"
          :aria-checked="currentTheme === theme.id"
          :data-testid="`theme-option-${theme.id}`"
          class="group overflow-hidden rounded-xl border-2 text-left transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent"
          :class="
            currentTheme === theme.id
              ? 'border-theme-accent'
              : 'border-theme-border hover:border-theme-text-muted'
          "
          @click="themeStore.setTheme(theme.id)">
          <!-- Mini app preview in the theme's own colors -->
          <div class="relative flex h-20" :style="{ background: theme.bg }" aria-hidden="true">
            <div class="w-1/4" :style="{ background: theme.sidebar }">
              <div class="m-1.5 h-1.5 rounded-full" :style="{ background: theme.muted }" />
              <div class="mx-1.5 h-1.5 w-2/3 rounded-full" :style="{ background: theme.muted }" />
            </div>
            <div class="flex-1 space-y-1.5 p-2">
              <div class="h-2 w-3/4 rounded-full" :style="{ background: theme.muted }" />
              <div class="h-2 w-1/2 rounded-full" :style="{ background: theme.muted }" />
              <div class="h-3 w-10 rounded" :style="{ background: theme.accent }" />
            </div>
            <span
              v-if="currentTheme === theme.id"
              class="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-theme-accent">
              <PhCheck class="h-3 w-3 text-theme-text-on-accent" weight="bold" />
            </span>
          </div>
          <div class="bg-theme-bg-secondary px-3 py-2">
            <div class="text-sm font-medium text-theme-text-primary">{{ theme.name }}</div>
            <div class="truncate text-xs text-theme-text-muted">{{ theme.description }}</div>
          </div>
        </button>
      </div>
    </SettingsSection>

    <SettingsSection id="motion" title="Motion">
      <SettingRow
        id="reduce-emoji-motion-label"
        label="Reduce emoji motion"
        description="Pause animated emojis in room names and user statuses until you hover over them, and show GIFs as stills until you press play."
        setting="reduce-emoji-motion">
        <ToggleSwitch
          :model-value="appSettingsStore.reduceEmojiMotion"
          labelledby="reduce-emoji-motion-label"
          data-testid="reduce-emoji-motion-toggle"
          @update:model-value="appSettingsStore.setReduceEmojiMotion" />
      </SettingRow>
    </SettingsSection>

    <!-- Winter 2026 seasonal overlay (components/ny2026/SnowOverlay.vue); never shown on mobile -->
    <SettingsSection v-if="!appStore.isMobile" id="seasonal" title="Seasonal">
      <SettingRow
        id="seasonal-snow-label"
        label="Falling snow"
        description="Winter seasonal effect: snowflakes drifting over the app."
        setting="snow">
        <ToggleSwitch
          :model-value="appSettingsStore.seasonalSnow"
          labelledby="seasonal-snow-label"
          data-testid="seasonal-snow-toggle"
          @update:model-value="appSettingsStore.setSeasonalSnow" />
      </SettingRow>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhCheck } from "@phosphor-icons/vue"
import { useThemeStore, type Theme } from "@/stores/theme"
import { useAppSettingsStore } from "@/stores/appSettings"
import { useAppStore } from "@/stores/app"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"

const themeStore = useThemeStore()
const currentTheme = computed(() => themeStore.currentTheme)
const appSettingsStore = useAppSettingsStore()
const appStore = useAppStore()

/** Preview swatches mirror the theme blocks in style.css. */
const themes: {
  id: Theme
  name: string
  description: string
  bg: string
  sidebar: string
  muted: string
  accent: string
}[] = [
  {
    id: "default",
    name: "Default",
    description: "Classic dark gray",
    bg: "#111827",
    sidebar: "#1f2937",
    muted: "#4b5563",
    accent: "#4f46e5",
  },
  {
    id: "true-black",
    name: "True Black",
    description: "Pure black for OLED",
    bg: "#000000",
    sidebar: "#0a0a0a",
    muted: "#262626",
    accent: "#4f46e5",
  },
  {
    id: "retrowave",
    name: "Retrowave",
    description: "Sunset orange",
    bg: "#0d0221",
    sidebar: "#190a33",
    muted: "#3a1d5e",
    accent: "#ff6b35",
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    description: "Soft pastel pink",
    bg: "#181926",
    sidebar: "#1e2030",
    muted: "#45475a",
    accent: "#f5bde6",
  },
  {
    id: "solarized",
    name: "Solarized",
    description: "Warm earth tones",
    bg: "#001a21",
    sidebar: "#002b36",
    muted: "#094050",
    accent: "#cb4b16",
  },
]
</script>
