// Christmas 2026 seasonal update: advent calendar + decorated trees.
// Removed at sunset together with components/ny2026 and backend service/ny2026.
import { defineStore } from "pinia"
import { computed, ref } from "vue"
import { ny2026Api } from "@/services/ny2026Api"
import { assetPath } from "@/utils/assetPath"
import type { NY2026Ornament, NY2026OrnamentDraft, NY2026State } from "@/types/ny2026"

/** UI preference only (not server data): the in-call tree is folded away. */
const COLLAPSED_KEY = "orbital_ny2026_tree_collapsed"
/** UI preference only: where the in-call tree was dragged (0..1, left to right). */
const POSITION_KEY = "orbital_ny2026_tree_x"

/** Tree image size, for the aspect ratio of the tree box. */
export const TREE_WIDTH = 700
export const TREE_HEIGHT = 853
/** Toy width at scale 1, as a fraction of the tree width. */
export const TOY_SIZE = 0.3
/** Size multiplier bounds; must match ny2026.MinScale / MaxScale (backend). */
export const MIN_SCALE = 0.5
export const MAX_SCALE = 1.5

/** Bundled images stay relative (never resolveUrl). */
export function toyImage(toyId: string): string {
  return assetPath(`/assets/ny2026/${toyId}.png`)
}

export function treeImage(): string {
  return assetPath("/assets/ny2026/tree.png")
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1"
  } catch {
    return false
  }
}

function clampTreeX(value: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 1
}

function readTreeX(): number {
  try {
    const raw = localStorage.getItem(POSITION_KEY)
    return raw === null ? 1 : clampTreeX(Number.parseFloat(raw))
  } catch {
    return 1
  }
}

export const useNY2026Store = defineStore("ny2026", () => {
  const state = ref<NY2026State | null>(null)
  const loadingState = ref(false)
  /** owner id -> toys on their tree */
  const trees = ref<Record<string, NY2026Ornament[]>>({})
  const treeLoading = new Map<string, Promise<void>>()

  /** Root modals (mounted by NY2026Root in App.vue). */
  const decorateTargetUserId = ref<string | null>(null)
  const calendarOpen = ref(false)
  /** The calendar popped up by itself once this launch. */
  const calendarAutoShown = ref(false)

  const collapsed = ref(readCollapsed())
  /** Horizontal spot of the in-call tree: 0 = left edge, 1 = right edge. */
  const treeX = ref(readTreeX())

  /**
   * The season has started (server-decided: from the first calendar day, in
   * the user's zone). Trees and "Decorate tree" stay hidden until then, so
   * nobody sees an empty tree before toys exist.
   */
  const active = computed(() => !!state.value?.calendar_active)
  const maxPerTree = computed(() => state.value?.max_per_tree ?? 3)
  const unlocked = computed(() => {
    const have = new Set(state.value?.unlocked ?? [])
    // Catalog order, so the tray doesn't reshuffle as toys arrive.
    return (state.value?.toys ?? []).map((t) => t.id).filter((id) => have.has(id))
  })
  const hasOpenableCell = computed(() => !!state.value?.cells.some((c) => c.openable))

  async function loadState(): Promise<void> {
    if (loadingState.value) return
    loadingState.value = true
    try {
      state.value = await ny2026Api.getState()
    } catch (error) {
      console.warn("[NY2026] Failed to load the advent calendar:", error)
    } finally {
      loadingState.value = false
    }
  }

  /** Opens a calendar cell; returns the granted toy. */
  async function openDay(date: string): Promise<string> {
    const res = await ny2026Api.openDay(date)
    const s = state.value
    if (s) {
      const cell = s.cells.find((c) => c.date === date)
      if (cell) {
        cell.opened = true
        cell.openable = false
        cell.toy_id = res.toy_id
      }
      if (!s.unlocked.includes(res.toy_id)) s.unlocked.push(res.toy_id)
    }
    return res.toy_id
  }

  function loadTree(ownerId: string, force = false): Promise<void> {
    if (!force && trees.value[ownerId]) return Promise.resolve()
    const pending = treeLoading.get(ownerId)
    if (pending) return pending
    const p = ny2026Api
      .getTree(ownerId)
      .then((tree) => {
        trees.value[ownerId] = tree.ornaments
      })
      .catch((error) => {
        console.warn("[NY2026] Failed to load tree:", error)
      })
      .finally(() => treeLoading.delete(ownerId))
    treeLoading.set(ownerId, p)
    return p
  }

  async function saveOrnaments(ownerId: string, drafts: NY2026OrnamentDraft[]): Promise<void> {
    const tree = await ny2026Api.saveOrnaments(ownerId, drafts)
    trees.value[ownerId] = tree.ornaments
  }

  /** Live update from ny2026_tree_updated. */
  function applyTreeUpdate(ownerId: string, ornaments: NY2026Ornament[]) {
    trees.value[ownerId] = ornaments
  }

  /** An account was deleted: its tree and every toy it placed are gone. */
  function forgetUser(userId: string) {
    delete trees.value[userId]
    for (const [owner, list] of Object.entries(trees.value)) {
      if (list.some((o) => o.placed_by === userId)) {
        trees.value[owner] = list.filter((o) => o.placed_by !== userId)
      }
    }
  }

  /** After a reconnect: refresh the calendar and every tree we know. */
  async function resync(): Promise<void> {
    await loadState()
    await Promise.all(Object.keys(trees.value).map((id) => loadTree(id, true)))
  }

  function setCollapsed(value: boolean) {
    collapsed.value = value
    try {
      localStorage.setItem(COLLAPSED_KEY, value ? "1" : "0")
    } catch {
      // storage unavailable; keep it for this session
    }
  }

  /**
   * Moves the in-call tree. Pass `persist = false` while dragging and save
   * once on release.
   */
  function setTreeX(value: number, persist = true) {
    treeX.value = clampTreeX(value)
    if (!persist) return
    try {
      localStorage.setItem(POSITION_KEY, String(treeX.value))
    } catch {
      // storage unavailable; keep it for this session
    }
  }

  function openDecorate(userId: string) {
    decorateTargetUserId.value = userId
  }

  function closeDecorate() {
    decorateTargetUserId.value = null
  }

  function openCalendar() {
    calendarOpen.value = true
    if (!state.value) void loadState()
  }

  function reset() {
    state.value = null
    trees.value = {}
    decorateTargetUserId.value = null
    calendarOpen.value = false
    calendarAutoShown.value = false
  }

  return {
    state,
    loadingState,
    trees,
    decorateTargetUserId,
    calendarOpen,
    calendarAutoShown,
    collapsed,
    active,
    maxPerTree,
    unlocked,
    hasOpenableCell,
    loadState,
    openDay,
    loadTree,
    saveOrnaments,
    applyTreeUpdate,
    forgetUser,
    resync,
    setCollapsed,
    treeX,
    setTreeX,
    openDecorate,
    closeDecorate,
    openCalendar,
    reset,
  }
})
