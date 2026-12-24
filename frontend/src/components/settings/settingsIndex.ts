/**
 * User settings registry (docs/specs/SETTINGS.md).
 *
 * One list drives the desktop sidebar, the mobile list, search and deep links
 * (`modalStore.openUserSettingsModal(page, section)`). Components and icons live
 * in pages.ts so this file stays plain data and can be unit tested.
 *
 * Section ids must match a `<SettingsSection id>` on the page; sidebar sub-items
 * are read from the rendered sections, so a section hidden for this user
 * (admin-only, guest-only…) simply doesn't show up.
 */

export type SettingsPageId =
  | "profile"
  | "account"
  | "security"
  | "voice"
  | "sounds"
  | "appearance"
  | "data"
  | "keybinds"
  | "app"
  | "webapp"
  | "developer"
  | "debug"
  | "about"

export type SettingsGroupId = "user" | "app" | "advanced"

/** Where a page exists: every shell, the desktop app only, or a browser tab/PWA only. */
export type SettingsPlatform = "all" | "electron" | "web"

export interface SettingsPageMeta {
  id: SettingsPageId
  label: string
  group: SettingsGroupId
  platform: SettingsPlatform
  sections: { id: string; label: string }[]
  /** Extra search words for the page itself. */
  keywords?: string[]
}

export interface SettingsSearchItem {
  page: SettingsPageId
  section: string
  label: string
  description?: string
  keywords?: string[]
}

export const SETTINGS_GROUPS: { id: SettingsGroupId; label: string }[] = [
  { id: "user", label: "User settings" },
  { id: "app", label: "App settings" },
  { id: "advanced", label: "Advanced" },
]

export const SETTINGS_PAGES: SettingsPageMeta[] = [
  {
    id: "profile",
    label: "Profile",
    group: "user",
    platform: "all",
    sections: [
      { id: "avatar", label: "Avatar & name" },
      { id: "name-color", label: "Name color" },
      { id: "badge", label: "Displayed badge" },
      { id: "typing-phrases", label: "Typing phrases" },
    ],
  },
  {
    id: "account",
    label: "Account",
    group: "user",
    platform: "all",
    sections: [
      { id: "identity", label: "Signed in as" },
      { id: "sign-in", label: "Connect an account" },
      { id: "files", label: "Files" },
      { id: "admin", label: "Administration" },
    ],
  },
  {
    id: "security",
    label: "Security",
    group: "user",
    platform: "all",
    sections: [
      { id: "link-device", label: "Sign in another device" },
      { id: "password", label: "Password" },
      { id: "email", label: "Email" },
      { id: "sessions", label: "Active sessions" },
      { id: "trusted-sites", label: "Trusted sites" },
      { id: "delete-account", label: "Delete account" },
    ],
  },
  {
    id: "voice",
    label: "Voice & Video",
    group: "app",
    platform: "all",
    keywords: ["audio", "video", "microphone", "speaker"],
    sections: [
      { id: "devices", label: "Devices" },
      { id: "volume", label: "Volume" },
      { id: "mic-test", label: "Mic test" },
      { id: "processing", label: "Voice processing" },
      { id: "camera", label: "Camera" },
    ],
  },
  {
    id: "sounds",
    label: "Sounds",
    group: "app",
    platform: "all",
    sections: [
      { id: "sound-pack", label: "Sound pack" },
      { id: "incoming", label: "Other people's sounds" },
      { id: "soundboard", label: "Soundboard" },
      { id: "mentions", label: "Mentions" },
    ],
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "app",
    platform: "all",
    keywords: ["look", "style"],
    sections: [
      { id: "theme", label: "Theme" },
      { id: "my-themes", label: "My themes" },
      { id: "gallery", label: "Gallery" },
      { id: "motion", label: "Motion" },
      { id: "seasonal", label: "Seasonal" },
    ],
  },
  {
    id: "data",
    label: "Data usage",
    group: "app",
    platform: "all",
    keywords: ["traffic", "bandwidth", "mobile data"],
    sections: [{ id: "media", label: "Chat media" }],
  },
  {
    id: "keybinds",
    label: "Keybinds",
    group: "app",
    platform: "electron",
    keywords: ["hotkeys", "shortcuts", "keyboard"],
    sections: [
      { id: "voice-shortcuts", label: "Voice shortcuts" },
      { id: "soundboard-shortcuts", label: "Soundboard shortcuts" },
    ],
  },
  {
    id: "app",
    label: "Desktop app",
    group: "app",
    platform: "electron",
    keywords: ["application", "window"],
    sections: [
      { id: "window", label: "Window" },
      { id: "scale", label: "Interface scale" },
      { id: "notifications", label: "Notifications" },
    ],
  },
  {
    id: "webapp",
    label: "App & notifications",
    group: "app",
    platform: "web",
    keywords: ["pwa", "browser"],
    sections: [
      { id: "install", label: "Install" },
      { id: "push", label: "Notifications" },
      { id: "updates", label: "Updates" },
    ],
  },
  {
    id: "developer",
    label: "Developer",
    group: "advanced",
    platform: "all",
    keywords: ["bots", "bot", "api", "token", "integration"],
    sections: [
      { id: "bots", label: "Your bots" },
      { id: "transfers", label: "Bots offered to you" },
    ],
  },
  {
    id: "debug",
    label: "Debug",
    group: "advanced",
    platform: "all",
    keywords: ["troubleshooting", "logs"],
    sections: [{ id: "logs", label: "Logs" }],
  },
  {
    id: "about",
    label: "About",
    group: "advanced",
    platform: "all",
    keywords: ["version", "licenses"],
    sections: [
      { id: "version", label: "Version" },
      { id: "licenses", label: "Open source licenses" },
    ],
  },
]

/** Individual settings people search for. Keep labels identical to the on-page labels. */
export const SETTINGS_ITEMS: SettingsSearchItem[] = [
  // Developer
  {
    page: "developer",
    section: "bots",
    label: "Create a bot",
    description: "Make a bot account and get its token",
    keywords: ["bot", "api", "token", "integration", "automation"],
  },
  {
    page: "developer",
    section: "bots",
    label: "Build a bot with an AI agent",
    description: "Copy a prompt for your coding agent and open the bot API docs",
    keywords: ["ai", "agent", "prompt", "docs", "documentation", "llm", "claude", "codex"],
  },
  // Profile
  {
    page: "profile",
    section: "avatar",
    label: "Avatar",
    description: "Upload a profile picture",
    keywords: ["picture", "photo", "image", "pfp"],
  },
  {
    page: "profile",
    section: "avatar",
    label: "Nickname",
    description: "The name others see",
    keywords: ["name", "username", "display name", "rename"],
  },
  {
    page: "profile",
    section: "name-color",
    label: "Name color",
    description: "Which of your roles colors your name",
    keywords: ["colour", "role"],
  },
  {
    page: "profile",
    section: "badge",
    label: "Displayed badge",
    description: "The achievement shown next to your name",
    keywords: ["achievement", "medal"],
  },
  {
    page: "profile",
    section: "typing-phrases",
    label: "Typing phrases",
    description: "What others see while you type",
    keywords: ["typing indicator", "is typing"],
  },
  // Account
  {
    page: "account",
    section: "sign-in",
    label: "Connect Discord or Google",
    description: "Turn a guest account into a full account",
    keywords: ["login", "guest", "discord", "google", "oauth"],
  },
  {
    page: "account",
    section: "files",
    label: "My files",
    description: "Files you attached in text channels",
    keywords: ["attachments", "uploads", "storage"],
  },
  {
    page: "account",
    section: "admin",
    label: "Admin panel",
    description: "Server settings, roles, emojis, soundboard",
    keywords: ["server", "roles", "manage", "administration"],
  },
  // Security
  {
    page: "security",
    section: "link-device",
    label: "Link a new device",
    description: "Sign in another device with a QR code",
    keywords: ["qr", "scan", "phone", "login"],
  },
  {
    page: "security",
    section: "password",
    label: "Change password",
    keywords: ["password", "credentials"],
  },
  { page: "security", section: "email", label: "Change email", keywords: ["email", "mail"] },
  {
    page: "security",
    section: "sessions",
    label: "Active sessions",
    description: "Sign out other devices",
    keywords: ["devices", "sign out", "logout", "revoke"],
  },
  {
    page: "security",
    section: "trusted-sites",
    label: "Trusted sites",
    description: "Sites whose links open without asking",
    keywords: ["links", "urls", "external", "domains", "allowlist", "leaving"],
  },
  {
    page: "security",
    section: "delete-account",
    label: "Delete account",
    keywords: ["remove", "erase", "gdpr", "close account"],
  },
  // Voice & Video
  {
    page: "voice",
    section: "devices",
    label: "Input device",
    description: "The microphone Orbital uses",
    keywords: ["microphone", "mic", "headset", "input"],
  },
  {
    page: "voice",
    section: "devices",
    label: "Output device",
    description: "Where you hear voice and app sounds",
    keywords: ["speaker", "headphones", "output", "sink"],
  },
  {
    page: "voice",
    section: "volume",
    label: "Output volume",
    description: "How loud everyone sounds",
    keywords: ["volume", "loud", "quiet", "master"],
  },
  {
    page: "voice",
    section: "mic-test",
    label: "Mic test",
    description: "Check that your microphone picks you up",
    keywords: ["test", "level", "meter", "microphone"],
  },
  {
    page: "voice",
    section: "processing",
    label: "Noise suppression",
    description: "Filter out background noise",
    keywords: ["noise", "rnnoise", "deepfilternet", "speex", "background", "krisp", "denoise"],
  },
  {
    page: "voice",
    section: "processing",
    label: "Echo cancellation",
    keywords: ["echo", "feedback"],
  },
  {
    page: "voice",
    section: "processing",
    label: "Automatic gain control",
    keywords: ["agc", "gain", "loudness"],
  },
  {
    page: "voice",
    section: "camera",
    label: "Camera",
    description: "Webcam and preview",
    keywords: ["webcam", "video", "preview"],
  },
  {
    page: "voice",
    section: "camera",
    label: "Mirror my video",
    keywords: ["mirror", "flip", "selfie"],
  },
  // Sounds
  {
    page: "sounds",
    section: "sound-pack",
    label: "Sound pack",
    description: "Sounds for joining, muting and more",
    keywords: ["sounds", "pack", "sfx", "ui sounds"],
  },
  {
    page: "sounds",
    section: "sound-pack",
    label: "UI sound volume",
    keywords: ["volume", "sounds"],
  },
  {
    page: "sounds",
    section: "incoming",
    label: "Other people's sound packs",
    description: "Hear default sounds instead of theirs",
    keywords: ["override", "default sounds"],
  },
  {
    page: "sounds",
    section: "soundboard",
    label: "Soundboard",
    description: "Hear clips others play, and their volume",
    keywords: ["clips", "soundboard volume"],
  },
  {
    page: "sounds",
    section: "mentions",
    label: "Mention sound",
    keywords: ["ping", "notification sound", "@"],
  },
  // Appearance
  {
    page: "appearance",
    section: "theme",
    label: "Theme",
    keywords: [
      "color",
      "dark",
      "light",
      "black",
      "oled",
      "catppuccin",
      "solarized",
      "retrowave",
      "retro",
      "classic",
      "variant",
      "auto",
      "system theme",
      "terminal",
      "tui",
      "mono",
      "nord",
      "everforest",
      "rose pine",
      "tokyo night",
      "mocha",
      "macchiato",
    ],
  },
  {
    page: "appearance",
    section: "my-themes",
    label: "Create a theme",
    keywords: ["custom theme", "my themes", "css", "gradient", "font", "colors", "editor"],
  },
  {
    page: "appearance",
    section: "gallery",
    label: "Gallery",
    keywords: [
      "theme gallery",
      "shared themes",
      "download theme",
      "community themes",
      "share theme",
    ],
  },
  {
    page: "appearance",
    section: "motion",
    label: "Reduce emoji motion",
    keywords: ["animation", "gif", "animated"],
  },
  { page: "appearance", section: "seasonal", label: "Falling snow", keywords: ["snow", "winter"] },
  // Data usage
  {
    page: "data",
    section: "media",
    label: "Data saver",
    keywords: [
      "traffic",
      "bandwidth",
      "cellular",
      "mobile data",
      "images",
      "auto-load",
      "gif",
      "video",
      "link preview",
    ],
  },
  // Keybinds
  {
    page: "keybinds",
    section: "voice-shortcuts",
    label: "Mute shortcut",
    keywords: ["mute", "hotkey", "keybind"],
  },
  {
    page: "keybinds",
    section: "voice-shortcuts",
    label: "Deafen shortcut",
    keywords: ["deafen", "hotkey"],
  },
  {
    page: "keybinds",
    section: "voice-shortcuts",
    label: "Push to talk",
    keywords: ["ptt", "hotkey", "push"],
  },
  {
    page: "keybinds",
    section: "soundboard-shortcuts",
    label: "Soundboard shortcuts",
    keywords: ["hotkey", "clip"],
  },
  // Desktop app
  {
    page: "app",
    section: "window",
    label: "Hide to tray on close",
    keywords: ["tray", "minimize", "close", "quit"],
  },
  {
    page: "app",
    section: "scale",
    label: "Interface scale",
    keywords: ["zoom", "size", "bigger", "steam deck"],
  },
  {
    page: "app",
    section: "notifications",
    label: "Flash taskbar on mentions",
    keywords: ["taskbar", "flash", "attention"],
  },
  // Web app
  {
    page: "webapp",
    section: "install",
    label: "Install app",
    keywords: ["pwa", "home screen", "install"],
  },
  {
    page: "webapp",
    section: "push",
    label: "Message notifications",
    description: "Notifications while Orbital is closed",
    keywords: ["push", "notifications", "alerts"],
  },
  // Debug / About
  {
    page: "debug",
    section: "logs",
    label: "Debug logs",
    keywords: ["console", "verbose", "logging"],
  },
  {
    page: "debug",
    section: "logs",
    label: "Send logs",
    description: "Upload logs to help troubleshoot",
    keywords: ["report", "bug", "support"],
  },
  { page: "about", section: "version", label: "Version", keywords: ["build", "github"] },
  { page: "about", section: "licenses", label: "Open source licenses", keywords: ["license"] },
]

export interface SettingsPlatformContext {
  isElectron: boolean
  /** Browser tab or installed PWA (not Electron, not Android). */
  isWeb: boolean
}

export function isPageVisible(page: SettingsPageMeta, ctx: SettingsPlatformContext): boolean {
  if (page.platform === "electron") return ctx.isElectron
  if (page.platform === "web") return ctx.isWeb
  return true
}

export function visiblePages(ctx: SettingsPlatformContext): SettingsPageMeta[] {
  return SETTINGS_PAGES.filter((p) => isPageVisible(p, ctx))
}

export function findPage(id: string | null | undefined): SettingsPageMeta | undefined {
  return SETTINGS_PAGES.find((p) => p.id === id)
}

export interface SettingsSearchResult {
  page: SettingsPageMeta
  section: { id: string; label: string } | undefined
  label: string
  description?: string
  score: number
}

function normalize(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim()
}

/** Higher is better; 0 means no match. Every query word must match somewhere. */
function scoreText(words: string[], label: string, keywords: string[], extra: string[]): number {
  const l = normalize(label)
  const kw = keywords.map(normalize)
  const ex = extra.map(normalize)
  let total = 0
  for (const w of words) {
    let best = 0
    if (l.startsWith(w)) best = 100
    else if (l.split(/[\s&/,-]+/).some((part) => part.startsWith(w))) best = 80
    else if (l.includes(w)) best = 60
    else if (kw.some((k) => k.startsWith(w))) best = 40
    else if (kw.some((k) => k.includes(w))) best = 30
    else if (ex.some((e) => e.includes(w))) best = 10
    if (best === 0) return 0
    total += best
  }
  return total
}

/**
 * Ranked search over pages, sections and items. Prefix matches on the label
 * beat substring matches, which beat keywords, which beat descriptions.
 */
export function searchSettings(
  query: string,
  ctx: SettingsPlatformContext,
  limit = 30,
): SettingsSearchResult[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []

  const pages = visiblePages(ctx)
  const byId = new Map(pages.map((p) => [p.id, p]))
  const results: SettingsSearchResult[] = []
  const seen = new Set<string>()

  const push = (r: SettingsSearchResult) => {
    const key = `${r.page.id}|${r.section?.id ?? ""}|${r.label}`
    if (seen.has(key)) return
    seen.add(key)
    results.push(r)
  }

  for (const item of SETTINGS_ITEMS) {
    const page = byId.get(item.page)
    if (!page) continue
    const section = page.sections.find((s) => s.id === item.section)
    const score = scoreText(words, item.label, item.keywords ?? [], [
      item.description ?? "",
      section?.label ?? "",
      page.label,
    ])
    if (score > 0) {
      push({ page, section, label: item.label, description: item.description, score: score + 2 })
    }
  }

  for (const page of pages) {
    for (const section of page.sections) {
      const score = scoreText(words, section.label, [], [page.label])
      if (score > 0) push({ page, section, label: section.label, score: score + 1 })
    }
    const score = scoreText(words, page.label, page.keywords ?? [], [])
    if (score > 0) push({ page, section: undefined, label: page.label, score })
  }

  return results.sort((a, b) => b.score - a.score).slice(0, limit)
}
