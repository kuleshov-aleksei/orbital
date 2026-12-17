import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useThemeEditorStore } from "./themeEditor"

// Draft ids come from theme.ts newId(): crypto.randomUUID().
const DRAFT_A = "3f2c9a1e-7b4d-4e8a-9c1f-2d6b8e0a4c71"
const DRAFT_B = "a8e1d0c4-52f3-4b9e-8d7a-6c3e1f9b2a05"

describe("theme editor store", () => {
  beforeEach(() => setActivePinia(createPinia()))

  it("opens and closes a draft", async () => {
    const store = useThemeEditorStore()
    expect(await store.open(DRAFT_A)).toBe(true)
    expect(store.draftId).toBe(DRAFT_A)
    store.close()
    expect(store.draftId).toBeNull()
  })

  it("asks the open editor before switching drafts", async () => {
    const store = useThemeEditorStore()
    await store.open(DRAFT_A)
    const guard = vi.fn().mockResolvedValue(false)
    store.setGuard(guard)

    expect(await store.open(DRAFT_B)).toBe(false)
    expect(guard).toHaveBeenCalledOnce()
    expect(store.draftId).toBe(DRAFT_A)

    guard.mockResolvedValue(true)
    expect(await store.open(DRAFT_B)).toBe(true)
    expect(store.draftId).toBe(DRAFT_B)
  })

  it("reopening the same draft expands it without asking", async () => {
    const store = useThemeEditorStore()
    await store.open(DRAFT_A)
    const guard = vi.fn().mockResolvedValue(false)
    store.setGuard(guard)
    store.collapsed = true

    expect(await store.open(DRAFT_A)).toBe(true)
    expect(guard).not.toHaveBeenCalled()
    expect(store.collapsed).toBe(false)
  })

  it("creates a new draft only after the open one may go", async () => {
    const store = useThemeEditorStore()
    await store.open(DRAFT_A)
    store.setGuard(() => Promise.resolve(false))
    const create = vi.fn(() => DRAFT_B)

    expect(await store.open(create)).toBe(false)
    expect(create).not.toHaveBeenCalled()

    store.setGuard(() => Promise.resolve(true))
    expect(await store.open(create)).toBe(true)
    expect(create).toHaveBeenCalledOnce()
    expect(store.draftId).toBe(DRAFT_B)
  })

  it("an unregistered guard no longer blocks", async () => {
    const store = useThemeEditorStore()
    await store.open(DRAFT_A)
    const stop = store.setGuard(() => Promise.resolve(false))
    stop()
    expect(await store.open(DRAFT_B)).toBe(true)
  })

  it("has unsaved changes while any editor holds some", () => {
    const store = useThemeEditorStore()
    expect(store.hasUnsavedChanges).toBe(false)
    store.setUnsaved("settings-editor", true)
    store.setUnsaved("floating-editor", true)
    store.setUnsaved("settings-editor", false)
    expect(store.hasUnsavedChanges).toBe(true)
    store.setUnsaved("floating-editor", false)
    expect(store.hasUnsavedChanges).toBe(false)
  })
})
