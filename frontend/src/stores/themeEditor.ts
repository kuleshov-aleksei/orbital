import { defineStore } from "pinia"
import { computed, reactive, ref } from "vue"

/** Asked before the open editor goes away; false keeps it open. */
export type ThemeEditorGuard = () => Promise<boolean>

export interface PanelPosition {
  x: number
  y: number
}

/**
 * The floating theme editor (desktop): which draft it edits and where the
 * panel sits. Mounted at the app root (FloatingThemeEditor.vue) so the live
 * preview shows on the real app instead of under settings. Position and
 * collapsed state last for the session only.
 */
export const useThemeEditorStore = defineStore("themeEditor", () => {
  const draftId = ref<string | null>(null)
  const position = ref<PanelPosition | null>(null)
  const collapsed = ref(false)
  /**
   * The draft's own --orb-* values while the editor flashes a token on the
   * app (ThemeEditor "where is this used"): set on the panel so the editor
   * itself stays readable.
   */
  const pinnedVars = ref<Record<string, string> | null>(null)

  let guard: ThemeEditorGuard | null = null

  /**
   * Mounted editors (settings page or floating panel) holding unsaved edits.
   * An update waits while any is listed: a reload would drop them.
   */
  const unsavedEditors = reactive(new Set<string>())
  const hasUnsavedChanges = computed(() => unsavedEditors.size > 0)

  function setUnsaved(editorId: string, unsaved: boolean) {
    if (unsaved) unsavedEditors.add(editorId)
    else unsavedEditors.delete(editorId)
  }

  /** The open editor registers its unsaved-changes check here. */
  function setGuard(fn: ThemeEditorGuard): () => void {
    guard = fn
    return () => {
      if (guard === fn) guard = null
    }
  }

  /** True when the open editor (if any) may go away. */
  function mayLeave(): Promise<boolean> {
    return draftId.value && guard ? guard() : Promise.resolve(true)
  }

  /**
   * Opens a draft; another open draft is asked about unsaved changes first.
   * Pass a function to create the draft only once that is settled.
   */
  async function open(target: string | (() => string)): Promise<boolean> {
    if (draftId.value !== null && draftId.value === target) {
      collapsed.value = false
      return true
    }
    if (!(await mayLeave())) return false
    draftId.value = typeof target === "function" ? target() : target
    collapsed.value = false
    return true
  }

  /** Closes without asking (the editor asks before calling this). */
  function close() {
    draftId.value = null
    pinnedVars.value = null
  }

  return {
    draftId,
    position,
    collapsed,
    pinnedVars,
    hasUnsavedChanges,
    setUnsaved,
    setGuard,
    mayLeave,
    open,
    close,
  }
})
