import { computed, nextTick, onBeforeUnmount, watch } from "vue"
import { useRouter, type Router } from "vue-router"
import { useAppBack } from "@/composables/useAppBack"
import { backHandlerCount } from "@/services/backButton"
import { useAppStore } from "@/stores/app"

/** history.state marker of the entry the back trap pushes. */
const SENTINEL_KEY = "orbitalBack"

export interface WebBackOptions {
  router: Router
  /** Whether a back press has an in-app step to take (read reactively). */
  canStepBack: () => boolean
  /** Takes one in-app step (useAppBack). */
  back: () => unknown
  target?: Window
}

/**
 * Back trap for the browser / installed web app. Browsers have no back
 * button API, so while there is an in-app step to take (an overlay, a
 * drawer, the room view) one extra history entry for the same URL is kept on
 * top: a back press pops it, and the popstate runs the step instead of
 * leaving (or, in the installed app on Android, closing) the app.
 *
 * The entry is pushed through vue-router (`force` + `state`), so the router's
 * own history bookkeeping stays consistent. When the steps run out through
 * the UI (the header back arrow) the entry is popped again; when another
 * route was pushed on top of it, it is left alone (a same-URL entry).
 *
 * Returns the cleanup function.
 */
export function installWebBack(opts: WebBackOptions): () => void {
  const { router, canStepBack, back } = opts
  const target = opts.target ?? window

  const onSentinel = () =>
    (target.history.state as Record<string, unknown> | null)?.[SENTINEL_KEY] === true

  // A sentinel entry exists at or below the current entry.
  let armed = onSentinel()
  let arming = false
  // We popped the sentinel ourselves: the next pop must not take a step.
  let ignoreNextPop = false

  const sync = () => {
    const want = canStepBack()
    if (want && !armed && !arming) {
      arming = true
      router
        .push({
          path: router.currentRoute.value.fullPath,
          force: true,
          state: { [SENTINEL_KEY]: true },
        })
        .then(() => {
          armed = onSentinel()
        })
        .catch(() => {})
        .finally(() => {
          arming = false
          // The state may have changed while the push was in flight.
          if (canStepBack() !== armed) sync()
        })
    } else if (!want && armed && onSentinel() && !ignoreNextPop) {
      ignoreNextPop = true
      router.back()
    }
  }

  const onPopState = () => {
    const wasArmed = armed
    armed = onSentinel()
    if (wasArmed && !armed) {
      if (ignoreNextPop) {
        ignoreNextPop = false
      } else {
        back()
      }
    }
    void nextTick(sync)
  }

  target.addEventListener("popstate", onPopState)
  const stopWatch = watch(canStepBack, sync, { immediate: true })

  return () => {
    stopWatch()
    target.removeEventListener("popstate", onPopState)
  }
}

/**
 * The back trap for the app (mobile layout only; desktop browsers keep their
 * normal history). Call once from useWebShell.
 */
export function useWebBack(): void {
  const router = useRouter()
  const appStore = useAppStore()
  const back = useAppBack()

  const canStepBack = computed(() => {
    if (!appStore.isMobile) return false
    if (backHandlerCount.value > 0) return true
    // Drawers and the room view only exist on the main page.
    if (router.currentRoute.value.name !== "home") return false
    return (
      appStore.mobileSidebarOpen || appStore.mobileUserSidebarOpen || appStore.mobileView === "room"
    )
  })

  const cleanup = installWebBack({ router, canStepBack: () => canStepBack.value, back })
  onBeforeUnmount(cleanup)
}
