// Theme gallery, the user's submissions and the super admin's review queue
// (docs/specs/THEMES.md "Sharing"). Server data: kept in memory only.
import { defineStore } from "pinia"
import { computed, ref } from "vue"
import { apiService, type ServerTheme } from "@/services/api"
import { parseTheme } from "@/services/theme/parse"
import { useThemeStore } from "./theme"

/** Turns an API error into readable text (422 lists the images that failed). */
export function themeErrorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  try {
    const body = JSON.parse(raw) as { error?: string; failed_urls?: Record<string, string> }
    if (body.failed_urls) {
      const list = Object.entries(body.failed_urls)
        .map(([u, why]) => `${u} (${why})`)
        .join(", ")
      return `${body.error ?? "Some images could not be copied"}: ${list}`
    }
    if (body.error) return body.error
  } catch {
    // plain text error
  }
  return raw.trim() || "Something went wrong"
}

export const useThemeGalleryStore = defineStore("themeGallery", () => {
  const gallery = ref<ServerTheme[]>([])
  const galleryLoading = ref(false)
  const galleryError = ref("")
  const mine = ref<ServerTheme[]>([])
  const pending = ref<ServerTheme[]>([])

  const mineById = computed(() => new Map(mine.value.map((t) => [t.id, t])))

  async function loadGallery(params: { q?: string; sort?: "popular" | "new" } = {}) {
    galleryLoading.value = true
    galleryError.value = ""
    try {
      gallery.value = await apiService.getThemeGallery(params)
    } catch (e) {
      galleryError.value = themeErrorMessage(e)
    } finally {
      galleryLoading.value = false
    }
  }

  async function loadMine() {
    try {
      mine.value = await apiService.getMyThemes()
    } catch (e) {
      console.warn("[Themes] Failed to load my themes:", e)
    }
  }

  function upsertMine(t: ServerTheme) {
    const i = mine.value.findIndex((m) => m.id === t.id)
    if (i >= 0) mine.value.splice(i, 1, t)
    else mine.value.unshift(t)
  }

  /**
   * Sends a local draft (a new version when it was sent before). With custom
   * CSS it waits for review; without, the server publishes it at once. The
   * server copies external images; the draft takes the stored version.
   */
  async function submitDraft(draftId: string): Promise<ServerTheme> {
    const themeStore = useThemeStore()
    const draft = themeStore.draftById(draftId)
    if (!draft) throw new Error("Theme not found")
    const sent = await apiService.submitTheme(parseTheme(draft.theme), draft.serverId)
    upsertMine(sent)
    themeStore.linkDraft(draftId, sent.id)
    const stored = sent.pending_definition ?? (sent.review === "" ? sent.definition : undefined)
    if (stored) themeStore.saveDraft(draftId, parseTheme(stored))
    return sent
  }

  /** Applies a published theme (full definition, CSS included). */
  async function apply(id: string) {
    const full = await apiService.getTheme(id)
    if (!full.definition) throw new Error("This theme is not published")
    useThemeStore().applyGallery(id, full.version, parseTheme(full.definition))
    void apiService.installTheme(id).catch(() => {})
  }

  async function removeMine(id: string) {
    await apiService.deleteTheme(id)
    mine.value = mine.value.filter((t) => t.id !== id)
    useThemeStore().unlinkServerTheme(id)
  }

  // Review (super admin)

  async function loadPending() {
    pending.value = await apiService.getPendingThemes()
  }

  async function review(id: string, action: "approve" | "deny" | "takedown", note = "") {
    await apiService.reviewTheme(id, action, note)
    pending.value = pending.value.filter((t) => t.id !== id)
    if (action === "takedown") gallery.value = gallery.value.filter((t) => t.id !== id)
  }

  /** WS theme_review_updated: one of my submissions was reviewed. */
  function onReviewUpdated(t: ServerTheme) {
    upsertMine(t)
  }

  return {
    gallery,
    galleryLoading,
    galleryError,
    mine,
    mineById,
    pending,
    loadGallery,
    loadMine,
    submitDraft,
    apply,
    removeMine,
    loadPending,
    review,
    onReviewUpdated,
  }
})
