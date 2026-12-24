import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { isUserBusy, wouldLoseWork } from "./reloadSafety"
import { useAttachmentsStore, type ComposerUpload } from "@/stores/attachments"
import { useModalStore } from "@/stores/modal"
import { useRoomStore } from "@/stores/room"
import { useThemeEditorStore } from "@/stores/themeEditor"

const doc = document as unknown as { activeElement: unknown }

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  doc.activeElement = null
  vi.restoreAllMocks()
})

describe("wouldLoseWork", () => {
  it("is false when nothing is going on", () => {
    expect(wouldLoseWork()).toBe(false)
  })

  it("covers calls, theme edits and unsent attachments", () => {
    useRoomStore().setActiveRoom("20261110145113MiTbtB")
    expect(wouldLoseWork()).toBe(true)
    useRoomStore().setActiveRoom(null)

    useThemeEditorStore().setUnsaved("editor-1", true)
    expect(wouldLoseWork()).toBe(true)
    useThemeEditorStore().setUnsaved("editor-1", false)

    // A finished upload counts too: it isn't in a message yet.
    useAttachmentsStore().uploads.push({ status: "done" } as ComposerUpload)
    expect(wouldLoseWork()).toBe(true)
  })
})

describe("isUserBusy", () => {
  it("is false on an idle page", () => {
    expect(isUserBusy()).toBe(false)
  })

  it("sees dialogs from the modal store and in the page", () => {
    useModalStore().activeModal = "createRoom"
    expect(isUserBusy()).toBe(true)
    useModalStore().activeModal = null
    vi.spyOn(document, "querySelector").mockReturnValue({} as Element)
    expect(isUserBusy()).toBe(true)
  })

  it.each([
    [{ tagName: "TEXTAREA", value: "hey" }, true],
    [{ tagName: "TEXTAREA", value: "" }, false],
    [{ tagName: "INPUT", type: "text", value: "Lobby" }, true],
    [{ tagName: "INPUT", type: "checkbox", value: "on" }, false],
    [{ tagName: "DIV", isContentEditable: true, textContent: "hey" }, true],
    [{ tagName: "BUTTON", value: "x" }, false],
  ])("focus on %o: %s", (el, busy) => {
    doc.activeElement = el
    expect(isUserBusy()).toBe(busy)
  })
})
