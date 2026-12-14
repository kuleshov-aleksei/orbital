import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type Ref,
} from "vue"
import { useModalStore } from "@/stores/modal"
import { isElectron } from "@/services/electron"
import { isNative } from "@/services/platform"
import {
  SETTINGS_GROUPS,
  findPage,
  isPageVisible,
  searchSettings,
  visiblePages,
  type SettingsPageId,
  type SettingsPageMeta,
  type SettingsSearchResult,
} from "../settingsIndex"

export interface RenderedSection {
  id: string
  title: string
}

const FLASH_CLASS = "settings-flash"

/**
 * A page with unsaved work (the theme editor) registers this while it is
 * open. Closing settings or switching page waits for it; false stays put.
 */
export type SettingsLeaveGuard = () => Promise<boolean>

let leaveGuard: SettingsLeaveGuard | null = null

/** Registers the guard; the returned function removes it (if still current). */
export function setSettingsLeaveGuard(guard: SettingsLeaveGuard): () => void {
  leaveGuard = guard
  return () => {
    if (leaveGuard === guard) leaveGuard = null
  }
}

export function settingsMayLeave(): Promise<boolean> {
  return leaveGuard ? leaveGuard() : Promise.resolve(true)
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
}

/**
 * Navigation state shared by the desktop overlay and the mobile settings:
 * current page, search, sidebar sub-items (read from the rendered
 * <SettingsSection>s), scroll-spy and jump-to-setting.
 *
 * `scroller` is the element that scrolls the page content.
 */
export function useSettingsNav(options: {
  scroller: Ref<HTMLElement | null>
  /** Page to show when nothing else asks for one (null = mobile list). */
  fallbackPage: SettingsPageId | null
  /** Reopen on the page used last this session (desktop); phones start on the list. */
  rememberLastPage?: boolean
}) {
  const modalStore = useModalStore()
  const ctx = { isElectron: isElectron(), isWeb: !isNative() }

  const pages = visiblePages(ctx)
  const groups = SETTINGS_GROUPS.map((g) => ({
    ...g,
    pages: pages.filter((p) => p.group === g.id),
  })).filter((g) => g.pages.length > 0)

  const canShow = (id: SettingsPageId | null | undefined): id is SettingsPageId => {
    const page = findPage(id)
    return !!page && isPageVisible(page, ctx)
  }

  const target = modalStore.settingsTarget
  const initialPage: SettingsPageId | null = canShow(target?.page)
    ? target!.page
    : options.rememberLastPage && canShow(modalStore.lastSettingsPage)
      ? modalStore.lastSettingsPage
      : options.fallbackPage
  modalStore.settingsTarget = null

  const currentPageId = ref<SettingsPageId | null>(initialPage)
  const currentPage = computed<SettingsPageMeta | undefined>(() => findPage(currentPageId.value))

  watch(
    currentPageId,
    (id) => {
      if (id) modalStore.setLastSettingsPage(id)
    },
    { immediate: true },
  )

  // ---- Search ---------------------------------------------------------------

  const query = ref("")
  const isSearching = computed(() => query.value.trim().length > 0)
  const results = computed<SettingsSearchResult[]>(() => searchSettings(query.value, ctx))
  const resultPageIds = computed(() => new Set(results.value.map((r) => r.page.id)))

  // ---- Sections + scroll-spy -------------------------------------------------

  const sections = shallowRef<RenderedSection[]>([])
  const activeSection = ref<string | null>(null)

  function readSections() {
    const root = options.scroller.value
    if (!root) {
      sections.value = []
      return
    }
    const found = Array.from(root.querySelectorAll<HTMLElement>("[data-settings-section]")).map(
      (el) => ({
        id: el.dataset.settingsSection!,
        title: el.dataset.settingsTitle ?? el.dataset.settingsSection!,
      }),
    )
    const prev = sections.value
    const same =
      prev.length === found.length &&
      prev.every((s, i) => s.id === found[i]!.id && s.title === found[i]!.title)
    if (!same) sections.value = found
    updateActiveSection()
  }

  function updateActiveSection() {
    const root = options.scroller.value
    if (!root || !sections.value.length) {
      activeSection.value = null
      return
    }
    const rootTop = root.getBoundingClientRect().top
    // At the very bottom the last section can't scroll to the top; treat it as active.
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) {
      activeSection.value = sections.value[sections.value.length - 1]!.id
      return
    }
    let active = sections.value[0]!.id
    for (const s of sections.value) {
      const el = root.querySelector<HTMLElement>(`[data-settings-section="${s.id}"]`)
      if (el && el.getBoundingClientRect().top - rootTop <= 96) active = s.id
    }
    activeSection.value = active
  }

  let rafId = 0
  function onScroll() {
    if (rafId) return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      updateActiveSection()
    })
  }

  let observer: MutationObserver | null = null
  let observed: HTMLElement | null = null
  function observe(root: HTMLElement | null) {
    if (observed === root) return
    observer?.disconnect()
    observed?.removeEventListener("scroll", onScroll)
    observed = root
    if (!root) return
    // Sections appear late (permissions, account type load async): re-read on DOM changes.
    observer = new MutationObserver(() => readSections())
    observer.observe(root, { childList: true, subtree: true })
    root.addEventListener("scroll", onScroll, { passive: true })
    readSections()
  }

  watch(options.scroller, (root) => observe(root), { flush: "post" })
  onMounted(() => observe(options.scroller.value))
  onBeforeUnmount(() => {
    observer?.disconnect()
    observed?.removeEventListener("scroll", onScroll)
    if (rafId) cancelAnimationFrame(rafId)
  })

  // ---- Navigation -------------------------------------------------------------

  function flash(el: HTMLElement) {
    el.classList.remove(FLASH_CLASS)
    // Restart the animation if the same row is flashed twice.
    void el.offsetWidth
    el.classList.add(FLASH_CLASS)
    window.setTimeout(() => el.classList.remove(FLASH_CLASS), 1800)
  }

  function scrollToSection(sectionId: string, highlightLabel?: string) {
    const root = options.scroller.value
    const el = root?.querySelector<HTMLElement>(`[data-settings-section="${sectionId}"]`)
    if (!root || !el) return
    el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" })
    activeSection.value = sectionId
    if (!highlightLabel) return
    const wanted = highlightLabel.trim().toLowerCase()
    const row = Array.from(el.querySelectorAll<HTMLElement>(".settings-row")).find(
      (r) => r.querySelector(".settings-row-label")?.textContent?.trim().toLowerCase() === wanted,
    )
    flash(row ?? el)
  }

  /** Opens a page, optionally scrolling to a section and flashing a setting's row. */
  async function goTo(pageId: SettingsPageId, sectionId?: string, highlightLabel?: string) {
    if (!canShow(pageId)) return
    const changed = currentPageId.value !== pageId
    if (changed && !(await settingsMayLeave())) return
    currentPageId.value = pageId
    query.value = ""
    await nextTick()
    if (changed) options.scroller.value?.scrollTo({ top: 0 })
    readSections()
    if (sectionId) {
      // Give async sections (sessions, badges…) a frame to render.
      requestAnimationFrame(() => scrollToSection(sectionId, highlightLabel))
    }
  }

  function openResult(result: SettingsSearchResult) {
    const isSectionHit = result.section && result.label === result.section.label
    void goTo(result.page.id, result.section?.id, isSectionHit ? undefined : result.label)
  }

  // Deep link while settings are already open.
  watch(
    () => modalStore.settingsTarget,
    (t) => {
      if (!t) return
      modalStore.settingsTarget = null
      void goTo(t.page, t.section)
    },
  )

  if (initialPage && target?.section) {
    const section = target.section
    onMounted(() => void goTo(initialPage, section))
  }

  async function close() {
    if (await settingsMayLeave()) modalStore.closeModal()
  }

  return {
    groups,
    pages,
    currentPageId,
    currentPage,
    query,
    isSearching,
    results,
    resultPageIds,
    sections,
    activeSection,
    goTo,
    openResult,
    scrollToSection,
    close,
  }
}
