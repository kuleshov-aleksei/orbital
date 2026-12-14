import { describe, expect, it } from "vitest"
import {
  SETTINGS_ITEMS,
  SETTINGS_PAGES,
  findPage,
  searchSettings,
  visiblePages,
  type SettingsPlatformContext,
} from "./settingsIndex"

const web: SettingsPlatformContext = { isElectron: false, isWeb: true }
const desktop: SettingsPlatformContext = { isElectron: true, isWeb: false }
const android: SettingsPlatformContext = { isElectron: false, isWeb: false }

describe("settings registry", () => {
  it("every search item points to an existing page and section", () => {
    for (const item of SETTINGS_ITEMS) {
      const page = findPage(item.page)
      expect(page, `${item.label} → ${item.page}`).toBeDefined()
      expect(
        page!.sections.some((s) => s.id === item.section),
        `${item.label} → ${item.page}#${item.section}`,
      ).toBe(true)
    }
  })

  it("has unique page ids and unique section ids per page", () => {
    const ids = SETTINGS_PAGES.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const page of SETTINGS_PAGES) {
      const sections = page.sections.map((s) => s.id)
      expect(new Set(sections).size, page.id).toBe(sections.length)
    }
  })

  it("shows platform pages only where they work", () => {
    const ids = (ctx: SettingsPlatformContext) => visiblePages(ctx).map((p) => p.id)
    expect(ids(desktop)).toEqual(expect.arrayContaining(["keybinds", "app"]))
    expect(ids(desktop)).not.toContain("webapp")
    expect(ids(web)).toContain("webapp")
    expect(ids(web)).not.toContain("keybinds")
    expect(ids(android)).not.toContain("webapp")
    expect(ids(android)).not.toContain("app")
  })

  // e2e specs click these by exact text: qr-login*.spec.ts, avatar-crop-mobile.spec.ts
  it("keeps the labels the e2e tests rely on", () => {
    expect(findPage("security")?.label).toBe("Security")
    expect(findPage("profile")?.label).toBe("Profile")
    const sectionLabels = SETTINGS_PAGES.flatMap((p) => p.sections.map((s) => s.label))
    expect(sectionLabels).not.toContain("Security")
    expect(sectionLabels).not.toContain("Link a new device")
  })
})

describe("searchSettings", () => {
  it("returns nothing for an empty query", () => {
    expect(searchSettings("   ", web)).toEqual([])
  })

  it("finds a setting by keyword and points at its section", () => {
    const [first] = searchSettings("rnnoise", web)
    expect(first?.label).toBe("Noise suppression")
    expect(first?.page.id).toBe("voice")
    expect(first?.section?.id).toBe("processing")
  })

  it("ranks label prefix matches above keyword matches", () => {
    const results = searchSettings("mic", web)
    expect(results[0]?.label).toBe("Mic test")
    expect(results.map((r) => r.label)).toContain("Input device")
  })

  it("requires every word to match", () => {
    const labels = searchSettings("output volume", web).map((r) => r.label)
    expect(labels[0]).toBe("Output volume")
    expect(labels).not.toContain("Soundboard")
  })

  it("ignores case and diacritics", () => {
    expect(searchSettings("THÉME", web)[0]?.label).toBe("Theme")
  })

  it("hides results from pages that don't exist on this platform", () => {
    expect(searchSettings("tray", web)).toEqual([])
    expect(searchSettings("tray", desktop)[0]?.label).toBe("Hide to tray on close")
    expect(searchSettings("push", desktop).some((r) => r.page.id === "webapp")).toBe(false)
  })
})
