import type { Component } from "vue"
import {
  PhBug,
  PhCode,
  PhCellSignalHigh,
  PhDesktop,
  PhDeviceMobile,
  PhInfo,
  PhKeyboard,
  PhMicrophone,
  PhMusicNotes,
  PhPalette,
  PhShieldCheck,
  PhUser,
  PhUserCircle,
} from "@phosphor-icons/vue"
import type { SettingsPageId } from "./settingsIndex"
import ProfileSettings from "./ProfileSettings.vue"
import AccountSettings from "./AccountSettings.vue"
import SecuritySettings from "./SecuritySettings.vue"
import VoiceVideoSettings from "./VoiceVideoSettings.vue"
import SoundPackSettings from "./SoundPackSettings.vue"
import AppearanceSettings from "./AppearanceSettings.vue"
import DataUsageSettings from "./DataUsageSettings.vue"
import KeybindSettings from "./KeybindSettings.vue"
import DesktopAppSettings from "./DesktopAppSettings.vue"
import WebAppSettings from "./WebAppSettings.vue"
import DeveloperSettings from "./DeveloperSettings.vue"
import DebugSettings from "./DebugSettings.vue"
import AboutSettings from "./AboutSettings.vue"

/** Page body for each registry entry (settingsIndex.ts). */
export const PAGE_COMPONENTS: Record<SettingsPageId, Component> = {
  profile: ProfileSettings,
  account: AccountSettings,
  security: SecuritySettings,
  voice: VoiceVideoSettings,
  sounds: SoundPackSettings,
  appearance: AppearanceSettings,
  data: DataUsageSettings,
  keybinds: KeybindSettings,
  app: DesktopAppSettings,
  webapp: WebAppSettings,
  developer: DeveloperSettings,
  debug: DebugSettings,
  about: AboutSettings,
}

export const PAGE_ICONS: Record<SettingsPageId, Component> = {
  profile: PhUserCircle,
  account: PhUser,
  security: PhShieldCheck,
  voice: PhMicrophone,
  sounds: PhMusicNotes,
  appearance: PhPalette,
  data: PhCellSignalHigh,
  keybinds: PhKeyboard,
  app: PhDesktop,
  webapp: PhDeviceMobile,
  developer: PhCode,
  debug: PhBug,
  about: PhInfo,
}

/** Test ids kept from the old settings tabs (e2e). */
export const PAGE_TEST_IDS: Partial<Record<SettingsPageId, string>> = {
  webapp: "settings-tab-webapp",
}
