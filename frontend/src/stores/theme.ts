// Active theme, local drafts and the safety net (docs/specs/THEMES.md).
//
// Saved on this device under orbital_theme_v2: which theme is active, a
// snapshot of it (so a draft or gallery theme renders before login and
// offline, without a flash), and the user's drafts. Built-in themes are
// referenced by id only.
import { defineStore } from "pinia"
import { computed, ref, shallowRef } from "vue"
import { applyTheme } from "@/services/theme/apply"
import {
  BUILTIN_THEMES,
  DEFAULT_BUILTIN,
  builtinById,
  builtinCards,
  isBuiltinId,
  resolveBuiltin,
} from "@/services/theme/builtins"
import { parseTheme } from "@/services/theme/parse"
import { DERIVED_TOKEN_NAMES } from "@/services/theme/resolve"
import type { ThemeDefinition } from "@/services/theme/types"

const STORAGE_KEY = "orbital_theme_v2"
const LEGACY_STORAGE_KEY = "orbital_theme"
/** Seconds to confirm a theme with custom CSS before it is undone. */
export const KEEP_THEME_SECONDS = 15

export type ActiveTheme =
  | { kind: "builtin"; id: string }
  | { kind: "draft"; id: string }
  | { kind: "gallery"; id: string; version: number }

export interface ThemeDraft {
  id: string
  theme: ThemeDefinition
  updatedAt: number
  /** The server theme this draft was submitted as (new versions update it). */
  serverId?: string
}

interface Stored {
  v: 2
  active: ActiveTheme
  /** The applied definition for drafts and gallery themes. */
  snapshot?: ThemeDefinition
  drafts: ThemeDraft[]
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function readStored(): Stored {
  const fallback: Stored = { v: 2, active: { kind: "builtin", id: DEFAULT_BUILTIN.id }, drafts: [] }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Stored>
      const drafts: ThemeDraft[] = []
      for (const d of parsed.drafts ?? []) {
        try {
          drafts.push({
            id: String(d.id),
            theme: parseTheme(d.theme),
            updatedAt: Number(d.updatedAt) || 0,
            ...(typeof d.serverId === "string" ? { serverId: d.serverId } : {}),
          })
        } catch (e) {
          console.warn("[Theme] Dropping an invalid draft:", e)
        }
      }
      const active = parsed.active
      let snapshot: ThemeDefinition | undefined
      if (parsed.snapshot) {
        try {
          snapshot = parseTheme(parsed.snapshot)
        } catch (e) {
          console.warn("[Theme] Stored theme is invalid, using Default:", e)
          return { ...fallback, drafts }
        }
      }
      if (active?.kind === "builtin" && isBuiltinId(active.id)) return { v: 2, active, drafts }
      if ((active?.kind === "draft" || active?.kind === "gallery") && snapshot) {
        return { v: 2, active, snapshot, drafts }
      }
      return { ...fallback, drafts }
    }
    // Before custom themes: the id of a built-in theme.
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY)
    if (legacy && builtinById(legacy))
      return { ...fallback, active: { kind: "builtin", id: legacy } }
  } catch (e) {
    console.warn("[Theme] Failed to load the theme:", e)
  }
  return fallback
}

function writeStored(s: Stored): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
    localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch (e) {
    console.warn("[Theme] Failed to save the theme:", e)
  }
}

/** Safe mode from the URL (?safe-theme=1): the escape hatch when a theme hides the UI. */
function safeModeRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).has("safe-theme")
  } catch {
    return false
  }
}

export function sameActive(a: ActiveTheme, b: ActiveTheme): boolean {
  return a.kind === b.kind && a.id === b.id
}

export const useThemeStore = defineStore("theme", () => {
  const initial = readStored()
  const active = ref<ActiveTheme>(initial.active)
  const snapshot = shallowRef<ThemeDefinition | undefined>(initial.snapshot)
  const drafts = ref<ThemeDraft[]>(initial.drafts)
  /** Custom CSS is off for this session (safe mode). */
  const customCssDisabled = ref(false)
  /** A theme with custom CSS waiting for "Keep" (the previous one comes back otherwise). */
  const pendingKeep = ref<{
    previous: ActiveTheme
    previousSnapshot?: ThemeDefinition
    deadline: number
  } | null>(null)
  /** Theme shown by the editor or a gallery preview; not saved. */
  const previewTheme = shallowRef<ThemeDefinition | null>(null)
  let keepTimer: ReturnType<typeof setTimeout> | null = null
  /** The system is in dark mode (picks the member of an Auto variant). */
  const prefersDark = ref(false)

  const activeTheme = computed<ThemeDefinition>(() => {
    if (active.value.kind === "builtin")
      return (resolveBuiltin(active.value.id, prefersDark.value) ?? DEFAULT_BUILTIN).theme
    return snapshot.value ?? DEFAULT_BUILTIN.theme
  })

  /** "builtin:default", "draft:<id>", "gallery:<id>" (radio values, tests). */
  const activeKey = computed(() => `${active.value.kind}:${active.value.id}`)

  function render() {
    applyTheme(previewTheme.value ?? activeTheme.value, { customCss: !customCssDisabled.value })
  }

  function persist() {
    writeStored({
      v: 2,
      active: active.value,
      snapshot: active.value.kind === "builtin" ? undefined : snapshot.value,
      drafts: drafts.value,
    })
  }

  function clearKeepTimer() {
    if (keepTimer) clearTimeout(keepTimer)
    keepTimer = null
  }

  /**
   * Switches theme. Built-in themes are trusted; anything else with custom
   * CSS must be confirmed within KEEP_THEME_SECONDS, and is only saved once
   * confirmed, so a reload also undoes it.
   */
  function activate(next: ActiveTheme, theme?: ThemeDefinition) {
    clearKeepTimer()
    const previous = pendingKeep.value?.previous ?? active.value
    const previousSnapshot = pendingKeep.value ? pendingKeep.value.previousSnapshot : snapshot.value
    pendingKeep.value = null
    previewTheme.value = null
    active.value = next
    snapshot.value = next.kind === "builtin" ? undefined : theme
    render()
    const needsKeep = next.kind !== "builtin" && !!theme?.css && !customCssDisabled.value
    if (needsKeep && !sameActive(previous, next)) {
      pendingKeep.value = {
        previous,
        previousSnapshot,
        deadline: Date.now() + KEEP_THEME_SECONDS * 1000,
      }
      keepTimer = setTimeout(revertPending, KEEP_THEME_SECONDS * 1000)
      return
    }
    persist()
  }

  function keepPending() {
    clearKeepTimer()
    if (!pendingKeep.value) return
    pendingKeep.value = null
    persist()
  }

  function revertPending() {
    clearKeepTimer()
    const pending = pendingKeep.value
    if (!pending) return
    pendingKeep.value = null
    active.value = pending.previous
    snapshot.value = pending.previousSnapshot
    render()
  }

  /** A built-in theme, a family variant, or a family's Auto id. */
  function setBuiltin(id: string) {
    if (isBuiltinId(id)) activate({ kind: "builtin", id })
  }

  function applyDraft(id: string) {
    const draft = drafts.value.find((d) => d.id === id)
    if (draft) activate({ kind: "draft", id }, draft.theme)
  }

  function applyGallery(id: string, version: number, theme: ThemeDefinition) {
    activate({ kind: "gallery", id, version }, theme)
  }

  /** Safe mode: Default theme, saved, and no custom CSS until the next start. */
  function resetToDefault() {
    clearKeepTimer()
    pendingKeep.value = null
    previewTheme.value = null
    customCssDisabled.value = true
    active.value = { kind: "builtin", id: DEFAULT_BUILTIN.id }
    snapshot.value = undefined
    render()
    persist()
  }

  function preview(theme: ThemeDefinition | null) {
    previewTheme.value = theme
    render()
  }

  // Drafts

  function createDraft(from?: ThemeDefinition): string {
    const base = from ?? activeTheme.value
    // JSON copy: drafts are reactive proxies, which structuredClone rejects.
    const theme: ThemeDefinition = {
      ...(JSON.parse(JSON.stringify(base)) as ThemeDefinition),
      name: from ? base.name : `${base.name} copy`,
    }
    if (!from && active.value.kind === "builtin" && active.value.id === DEFAULT_BUILTIN.id) {
      // Default spells out every token to match the classic look; a copy
      // should stay coherent when edited, so tokens that can follow others
      // (focus follows the accent…) start empty instead of frozen.
      for (const name of DERIVED_TOKEN_NAMES) delete theme.tokens[name]
    }
    // A copy is a new theme: the built-in's description and credit don't apply.
    if (!from) {
      delete theme.description
      delete theme.author
    }
    const id = newId()
    drafts.value = [...drafts.value, { id, theme, updatedAt: Date.now() }]
    persist()
    return id
  }

  function saveDraft(id: string, theme: ThemeDefinition) {
    const valid = parseTheme(theme)
    drafts.value = drafts.value.map((d) =>
      d.id === id ? { ...d, theme: valid, updatedAt: Date.now() } : d,
    )
    if (active.value.kind === "draft" && active.value.id === id) {
      // Already confirmed when it was activated; edits apply without asking again.
      snapshot.value = valid
      render()
    }
    persist()
  }

  function deleteDraft(id: string) {
    drafts.value = drafts.value.filter((d) => d.id !== id)
    if (active.value.kind === "draft" && active.value.id === id) {
      active.value = { kind: "builtin", id: DEFAULT_BUILTIN.id }
      snapshot.value = undefined
      render()
    }
    persist()
  }

  function linkDraft(id: string, serverId: string) {
    drafts.value = drafts.value.map((d) => (d.id === id ? { ...d, serverId } : d))
    persist()
  }

  function unlinkServerTheme(serverId: string) {
    drafts.value = drafts.value.map((d) =>
      d.serverId === serverId ? { id: d.id, theme: d.theme, updatedAt: d.updatedAt } : d,
    )
    persist()
  }

  function draftById(id: string): ThemeDraft | undefined {
    return drafts.value.find((d) => d.id === id)
  }

  /** Ctrl+Shift+Alt+X anywhere: safe mode. */
  function onSafeModeKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.shiftKey && e.altKey && (e.code === "KeyX" || e.key.toLowerCase() === "x")) {
      e.preventDefault()
      resetToDefault()
    }
  }

  if (typeof window !== "undefined") {
    window.addEventListener("keydown", onSafeModeKey, true)
    const dark = window.matchMedia?.("(prefers-color-scheme: dark)")
    if (dark) {
      prefersDark.value = dark.matches
      dark.addEventListener?.("change", (e) => {
        prefersDark.value = e.matches
        // Only an Auto id changes with the system setting.
        if (active.value.kind === "builtin" && !builtinById(active.value.id)) render()
      })
    }
    if (safeModeRequested()) resetToDefault()
  }
  render()

  return {
    builtins: BUILTIN_THEMES,
    cards: builtinCards(),
    prefersDark,
    active,
    activeKey,
    activeTheme,
    drafts,
    customCssDisabled,
    pendingKeep,
    previewTheme,
    setBuiltin,
    applyDraft,
    applyGallery,
    keepPending,
    revertPending,
    resetToDefault,
    preview,
    createDraft,
    saveDraft,
    deleteDraft,
    draftById,
    linkDraft,
    unlinkServerTheme,
  }
})
