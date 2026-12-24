import { useAttachmentsStore } from "@/stores/attachments"
import { useModalStore } from "@/stores/modal"
import { useRoomStore } from "@/stores/room"
import { useThemeEditorStore } from "@/stores/themeEditor"

// What an automatic reload or restart would destroy (docs/LIFECYCLE.md). Every
// automatic path asks here, so new unsaved state needs adding in one place only.
// Unsent message text is not listed: services/composerDrafts.ts restores it.

/**
 * A reload would end a call or drop work that lives only in memory: never do it
 * automatically. Reads only store state, so it can be watched.
 */
export function wouldLoseWork(): boolean {
  return (
    useRoomStore().isInRoom ||
    useThemeEditorStore().hasUnsavedChanges ||
    useAttachmentsStore().hasUnsent
  )
}

// Every dialog has one of these two; not all of them set aria-modal.
const DIALOG_SELECTOR = '[aria-modal="true"], .orb-modal-backdrop'

// Inputs whose `value` isn't something the user typed.
const NON_TEXT_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "radio",
  "range",
  "reset",
  "submit",
])

function isTyping(): boolean {
  const el = document.activeElement as (HTMLElement & { value?: string; type?: string }) | null
  if (!el) return false
  if (el.isContentEditable) return !!el.textContent?.trim()
  if (el.tagName === "TEXTAREA") return !!el.value
  return el.tagName === "INPUT" && !NON_TEXT_INPUTS.has(el.type ?? "") && !!el.value
}

/**
 * The user is in the middle of something a reload would interrupt (a dialog, a
 * half-typed field). Reason to wait a little, not forever. Reads the DOM, so
 * poll it instead of watching it.
 */
export function isUserBusy(): boolean {
  return useModalStore().isModalOpen || !!document.querySelector(DIALOG_SELECTOR) || isTyping()
}
