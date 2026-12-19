import { defineStore } from "pinia"
import { ref, computed } from "vue"
import { normalizeHost } from "@/services/linkTrust"

const APP_SETTINGS_STORAGE_KEY = "orbital_app_settings"

export interface HotkeySetting {
  enabled: boolean
  accelerator: string
}

export interface HotkeysConfig {
  mute: HotkeySetting
  deafen: HotkeySetting
  ptt: HotkeySetting
}

/** Chat media auto-load (composables/useDataSaver.ts): never hold, hold on mobile data, always hold. */
export type DataSaverMode = "off" | "cellular" | "always"

export const DATA_SAVER_MODES: readonly DataSaverMode[] = ["off", "cellular", "always"]

export interface AppSettings {
  closeToTray: boolean
  hasSelectedCloseBehavior: boolean
  hotkeys: HotkeysConfig
  // Pause animated custom emojis in room/user lists until hovered
  reduceEmojiMotion: boolean
  // Text channel mention ping sound (docs/specs/CHAT_SYSTEM.md §7.4)
  mentionSound: boolean
  mentionSoundVolume: number // 0..1
  // Desktop app: flash the taskbar entry on a text channel mention
  mentionTaskbarFlash: boolean
  // Winter 2026 seasonal overlay: falling snow over the app (components/ny2026/SnowOverlay.vue)
  seasonalSnow: boolean
  // Data saver: chat images, GIFs, link previews and videos wait for a tap
  dataSaver: DataSaverMode
  // Sites whose links open without the "Leaving Orbital" prompt (services/linkTrust.ts), on this device
  trustedDomains: string[]
}

/**
 * Must match DEFAULT_HOTKEYS in electron/main/features/config.ts: the main
 * process owns hotkeys and "Reset" there restores these values.
 */
export const DEFAULT_HOTKEYS: Readonly<HotkeysConfig> = Object.freeze({
  mute: Object.freeze({ enabled: false, accelerator: "CommandOrControl+M" }),
  deafen: Object.freeze({ enabled: false, accelerator: "CommandOrControl+D" }),
  ptt: Object.freeze({ enabled: false, accelerator: "CommandOrControl+Space" }),
})

export function defaultHotkeys(): HotkeysConfig {
  return {
    mute: { ...DEFAULT_HOTKEYS.mute },
    deafen: { ...DEFAULT_HOTKEYS.deafen },
    ptt: { ...DEFAULT_HOTKEYS.ptt },
  }
}

const defaultSettings: AppSettings = {
  closeToTray: true,
  hasSelectedCloseBehavior: false,
  hotkeys: defaultHotkeys(),
  reduceEmojiMotion: false,
  mentionSound: true,
  mentionSoundVolume: 0.6,
  mentionTaskbarFlash: true,
  seasonalSnow: true,
  dataSaver: "off",
  trustedDomains: [],
}

export const useAppSettingsStore = defineStore("appSettings", () => {
  const settings = ref<AppSettings>({ ...defaultSettings, hotkeys: defaultHotkeys() })
  const isLoaded = ref(false)

  const closeToTray = computed(() => settings.value.closeToTray)
  const hasSelectedCloseBehavior = computed(() => settings.value.hasSelectedCloseBehavior)

  const loadSettings = (): void => {
    if (typeof window === "undefined") return

    try {
      const stored = localStorage.getItem(APP_SETTINGS_STORAGE_KEY)
      if (stored !== null) {
        settings.value = { ...defaultSettings, hotkeys: defaultHotkeys(), ...JSON.parse(stored) }
      }
      isLoaded.value = true
    } catch (e) {
      console.warn("Failed to load app settings from localStorage:", e)
      isLoaded.value = true
    }
  }

  const saveSettings = (): void => {
    if (typeof window === "undefined") return

    try {
      localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings.value))
    } catch (e) {
      console.warn("Failed to save app settings to localStorage:", e)
    }
  }

  const setCloseToTray = (value: boolean): void => {
    settings.value.closeToTray = value
    settings.value.hasSelectedCloseBehavior = true
    saveSettings()
  }

  const markCloseBehaviorSelected = (): void => {
    settings.value.hasSelectedCloseBehavior = true
    saveSettings()
  }

  const hotkeys = computed(() => settings.value.hotkeys)
  const reduceEmojiMotion = computed(() => settings.value.reduceEmojiMotion)

  const setReduceEmojiMotion = (value: boolean): void => {
    settings.value.reduceEmojiMotion = value
    saveSettings()
  }

  const mentionSound = computed(() => settings.value.mentionSound)
  const mentionSoundVolume = computed(() => settings.value.mentionSoundVolume)

  const setMentionSound = (value: boolean): void => {
    settings.value.mentionSound = value
    saveSettings()
  }

  const mentionTaskbarFlash = computed(() => settings.value.mentionTaskbarFlash)

  const setMentionTaskbarFlash = (value: boolean): void => {
    settings.value.mentionTaskbarFlash = value
    saveSettings()
  }

  const seasonalSnow = computed(() => settings.value.seasonalSnow)

  const setSeasonalSnow = (value: boolean): void => {
    settings.value.seasonalSnow = value
    saveSettings()
  }

  const dataSaver = computed<DataSaverMode>(() =>
    DATA_SAVER_MODES.includes(settings.value.dataSaver) ? settings.value.dataSaver : "off",
  )

  const setDataSaver = (value: DataSaverMode): void => {
    settings.value.dataSaver = value
    saveSettings()
  }

  const trustedDomains = computed<string[]>(() => {
    const list: unknown = settings.value.trustedDomains
    return Array.isArray(list) ? list.filter((d): d is string => typeof d === "string") : []
  })

  const trustDomain = (domain: string): void => {
    const d = normalizeHost(domain)
    if (!d || trustedDomains.value.includes(d)) return
    settings.value.trustedDomains = [...trustedDomains.value, d]
    saveSettings()
  }

  const untrustDomain = (domain: string): void => {
    const d = normalizeHost(domain)
    settings.value.trustedDomains = trustedDomains.value.filter((x) => x !== d)
    saveSettings()
  }

  const setMentionSoundVolume = (value: number): void => {
    settings.value.mentionSoundVolume = Math.min(1, Math.max(0, value))
    saveSettings()
  }

  const setHotkey = (action: keyof HotkeysConfig, setting: HotkeySetting): void => {
    settings.value.hotkeys[action] = setting
    saveSettings()
  }

  const resetHotkeys = (): void => {
    settings.value.hotkeys = defaultHotkeys()
    saveSettings()
  }

  const hasCustomHotkeys = computed(() => {
    const current = settings.value.hotkeys
    const defaultKeys = DEFAULT_HOTKEYS
    return (
      current.mute.accelerator !== defaultKeys.mute.accelerator ||
      current.mute.enabled !== defaultKeys.mute.enabled ||
      current.deafen.accelerator !== defaultKeys.deafen.accelerator ||
      current.deafen.enabled !== defaultKeys.deafen.enabled ||
      current.ptt.accelerator !== defaultKeys.ptt.accelerator ||
      current.ptt.enabled !== defaultKeys.ptt.enabled
    )
  })

  loadSettings()

  return {
    settings,
    isLoaded,
    closeToTray,
    hasSelectedCloseBehavior,
    hotkeys,
    hasCustomHotkeys,
    reduceEmojiMotion,
    setReduceEmojiMotion,
    mentionSound,
    mentionSoundVolume,
    setMentionSound,
    setMentionSoundVolume,
    mentionTaskbarFlash,
    setMentionTaskbarFlash,
    seasonalSnow,
    setSeasonalSnow,
    dataSaver,
    setDataSaver,
    trustedDomains,
    trustDomain,
    untrustDomain,
    loadSettings,
    saveSettings,
    setCloseToTray,
    markCloseBehaviorSelected,
    setHotkey,
    resetHotkeys,
  }
})
