import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

vi.mock("@/services/theme/apply", () => ({ applyTheme: vi.fn() }))

// A test family (Box: Dark, Light, Auto) next to the real built-ins.
vi.mock("@/services/theme/builtins", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/services/theme/builtins")>()
  const member = (id: string, variant: string, base: "light" | "dark") => ({
    id,
    family: "box",
    variant,
    theme: { schema: 1 as const, name: `Box ${variant}`, base, tokens: {} },
  })
  const themes = [
    ...real.BUILTIN_THEMES,
    member("box-dark", "Dark", "dark"),
    member("box-light", "Light", "light"),
  ]
  const families = [
    {
      id: "box",
      name: "Box",
      description: "Boxes",
      variants: ["box-dark", "box-light"],
      auto: { light: "box-light", dark: "box-dark" },
    },
  ]
  return {
    ...real,
    BUILTIN_THEMES: themes,
    BUILTIN_FAMILIES: families,
    builtinById: (id: string) => themes.find((b) => b.id === id),
    resolveBuiltin: (id: string, dark: boolean) => real.resolveBuiltin(id, dark, themes, families),
    isBuiltinId: (id: string) => !!real.resolveBuiltin(id, false, themes, families),
    builtinCards: () => real.builtinCards(themes, families),
  }
})

import { applyTheme } from "@/services/theme/apply"
import { KEEP_THEME_SECONDS, useThemeStore } from "./theme"

const CSS_THEME = {
  schema: 1 as const,
  name: "Loud",
  base: "dark" as const,
  tokens: { accent: "#ff0000" },
  css: ".orb-app { outline: 1px solid red; }",
}

describe("theme store", () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(applyTheme).mockClear()
  })

  it("migrates the old built-in theme id", () => {
    localStorage.setItem("orbital_theme", "solarized")
    const store = useThemeStore()
    expect(store.activeKey).toBe("builtin:solarized")
    expect(vi.mocked(applyTheme).mock.calls[0][0].name).toBe("Solarized")
  })

  it("Auto follows the system light/dark setting and is saved as one id", () => {
    let listener: ((e: { matches: boolean }) => void) | undefined
    const w = window as unknown as { matchMedia?: unknown }
    w.matchMedia = () => ({
      matches: true,
      addEventListener: (_: string, fn: typeof listener) => (listener = fn),
    })
    try {
      const store = useThemeStore()
      expect(store.cards.some((c) => c.kind === "family" && c.family.id === "box")).toBe(true)
      store.setBuiltin("box-auto")
      expect(store.activeKey).toBe("builtin:box-auto")
      expect(store.activeTheme.name).toBe("Box Dark")
      listener!({ matches: false })
      expect(store.activeTheme.name).toBe("Box Light")
      const calls = vi.mocked(applyTheme).mock.calls
      expect(calls[calls.length - 1][0].name).toBe("Box Light")
      expect(JSON.parse(localStorage.getItem("orbital_theme_v2")!).active).toEqual({
        kind: "builtin",
        id: "box-auto",
      })
      // A reload keeps Auto.
      setActivePinia(createPinia())
      expect(useThemeStore().activeKey).toBe("builtin:box-auto")
    } finally {
      delete w.matchMedia
    }
  })

  it("ignores unknown built-in ids", () => {
    const store = useThemeStore()
    store.setBuiltin("nope-auto")
    expect(store.activeKey).toBe("builtin:default")
    localStorage.setItem(
      "orbital_theme_v2",
      JSON.stringify({ v: 2, active: { kind: "builtin", id: "gone" }, drafts: [] }),
    )
    setActivePinia(createPinia())
    expect(useThemeStore().activeKey).toBe("builtin:default")
  })

  it("falls back to Default for unknown or broken data", () => {
    localStorage.setItem(
      "orbital_theme_v2",
      JSON.stringify({ v: 2, active: { kind: "draft", id: "x" }, snapshot: { schema: 9 } }),
    )
    expect(useThemeStore().activeKey).toBe("builtin:default")
  })

  it("asks to keep a theme with custom CSS and reverts when not kept", () => {
    vi.useFakeTimers()
    try {
      const store = useThemeStore()
      const id = store.createDraft(CSS_THEME)
      store.applyDraft(id)
      expect(store.activeKey).toBe(`draft:${id}`)
      expect(store.pendingKeep).not.toBeNull()
      // Not saved until kept: a reload goes back too.
      expect(JSON.parse(localStorage.getItem("orbital_theme_v2")!).active.kind).toBe("builtin")
      vi.advanceTimersByTime(KEEP_THEME_SECONDS * 1000)
      expect(store.activeKey).toBe("builtin:default")
      expect(store.pendingKeep).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("saves a kept theme with its snapshot", () => {
    const store = useThemeStore()
    const id = store.createDraft(CSS_THEME)
    store.applyDraft(id)
    store.keepPending()
    const saved = JSON.parse(localStorage.getItem("orbital_theme_v2")!)
    expect(saved.active).toEqual({ kind: "draft", id })
    expect(saved.snapshot.css).toBe(CSS_THEME.css)
    setActivePinia(createPinia())
    expect(useThemeStore().activeKey).toBe(`draft:${id}`)
  })

  it("safe mode resets to Default and turns custom CSS off", () => {
    const store = useThemeStore()
    const id = store.createDraft(CSS_THEME)
    store.applyDraft(id)
    store.keepPending()
    store.resetToDefault()
    expect(store.activeKey).toBe("builtin:default")
    expect(store.customCssDisabled).toBe(true)
    const calls = vi.mocked(applyTheme).mock.calls
    const last = calls[calls.length - 1]
    expect(last[1]).toEqual({ customCss: false })
  })
})
