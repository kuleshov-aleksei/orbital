import { ref } from "vue"
import { isNative } from "@/services/platform"
import { debugLog, debugWarn } from "@/utils/debug"

/**
 * Installable web app (PWA): service worker registration and updates, the
 * install prompt, standalone-mode tweaks, the app badge and notification
 * cleanup. Browser only: Electron and the Android app have their own shells,
 * so every function is a no-op there (isNative()).
 *
 * The worker itself is sw/sw.template.js (built as /sw.js by vite.config.ts).
 */

/** Chrome/Edge/Samsung's install prompt event (not in the DOM typings). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

/** A new version of the app is installed and waits for a reload. */
export const updateAvailable = ref(false)
/** The browser offers an install prompt (Android/desktop Chrome, Edge). */
export const canInstall = ref(false)
/** Running as an installed app (home screen / app window). */
export const standalone = ref(false)

let deferredPrompt: BeforeInstallPromptEvent | null = null
let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null

/** How often a long-running tab checks for a new version. */
const UPDATE_CHECK_MS = 60 * 60 * 1000

/** True when the app runs as an installed PWA rather than in a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return iosStandalone || window.matchMedia?.("(display-mode: standalone)").matches === true
}

/** iPhone, iPod or iPad (iPadOS reports itself as a Mac with touch). */
export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

/** A phone or tablet browser (iOS, iPadOS or Android). */
export function isMobileBrowser(): boolean {
  if (isNative() || typeof navigator === "undefined") return false
  return isIOS() || /Android/i.test(navigator.userAgent)
}

const INSTALL_DISMISSED_KEY = "orbital_pwa_install_dismissed_at"
/** "Not now" on the install suggestion hides it for this long. */
const INSTALL_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000

/**
 * Whether to suggest installing the web app: a mobile browser tab (not the
 * installed app, not Electron or the Android app) that hasn't said "Not now"
 * recently.
 */
export function shouldSuggestInstall(now = Date.now()): boolean {
  if (!isMobileBrowser() || isStandalone()) return false
  try {
    const dismissedAt = Number(localStorage.getItem(INSTALL_DISMISSED_KEY))
    return !(dismissedAt > 0 && now - dismissedAt < INSTALL_SNOOZE_MS)
  } catch {
    return true
  }
}

/** Remembers "Not now" on the install suggestion. */
export function snoozeInstallSuggestion(now = Date.now()): void {
  try {
    localStorage.setItem(INSTALL_DISMISSED_KEY, String(now))
  } catch {
    // Private mode without storage: it shows again on the next start.
  }
}

/** Whether this build registers the service worker here. */
export function serviceWorkerEnabled(): boolean {
  if (isNative() || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return false
  }
  return import.meta.env.PROD || import.meta.env.VITE_PWA_DEV === "true"
}

/**
 * A dev server started without VITE_PWA_DEV=true, in a browser that could do
 * Web Push: push is off only because the dev worker isn't served.
 */
export function devWorkerOff(): boolean {
  return (
    import.meta.env.DEV &&
    import.meta.env.VITE_PWA_DEV !== "true" &&
    !isNative() &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    typeof window !== "undefined" &&
    "PushManager" in window
  )
}

/** Web Push can work here (it still needs the server key and permission). */
export function webPushSupported(): boolean {
  return (
    serviceWorkerEnabled() &&
    typeof window !== "undefined" &&
    "PushManager" in window &&
    "Notification" in window
  )
}

function watchForUpdates(reg: ServiceWorkerRegistration) {
  const markIfWaiting = () => {
    // A waiting worker with an active one in charge is a new version; the
    // very first install activates on its own.
    if (reg.waiting && navigator.serviceWorker.controller) updateAvailable.value = true
  }
  markIfWaiting()
  reg.addEventListener("updatefound", () => {
    const worker = reg.installing
    worker?.addEventListener("statechange", () => {
      if (worker.state === "installed") markIfWaiting()
    })
  })
  const check = () => void reg.update().catch(() => undefined)
  setInterval(check, UPDATE_CHECK_MS)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check()
  })
}

/** Registers /sw.js once; resolves to null where there is no worker. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!serviceWorkerEnabled()) return Promise.resolve(null)
  if (registrationPromise) return registrationPromise
  registrationPromise = navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .then((reg) => {
      debugLog("[PWA] Service worker registered")
      watchForUpdates(reg)
      return reg
    })
    .catch((err) => {
      debugWarn("[PWA] Service worker registration failed", err)
      return null
    })
  return registrationPromise
}

/** The active registration, or null (no worker, or not ready within 10 s). */
export async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!(await registerServiceWorker())) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), 10_000)
  })
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Switches to the waiting version and reloads. Only on the user's request:
 * the reload ends a call in progress.
 */
export async function applyUpdate(): Promise<void> {
  const reg = await registerServiceWorker()
  const waiting = reg?.waiting
  if (!waiting) {
    window.location.reload()
    return
  }
  navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), {
    once: true,
  })
  waiting.postMessage({ type: "SKIP_WAITING" })
}

/** Shows the browser's install dialog; true when the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = deferredPrompt
  if (!event) return false
  deferredPrompt = null
  canInstall.value = false
  await event.prompt()
  const { outcome } = await event.userChoice
  return outcome === "accepted"
}

/** Sets the number on the app icon (installed app; ignored where unsupported). */
export function setAppBadge(count: number): void {
  if (isNative() || typeof navigator === "undefined") return
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>
    clearAppBadge?: () => Promise<void>
  }
  const done = count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.()
  done?.catch(() => undefined)
}

/** Closes shown push notifications with these tags (a channel was read). */
export async function closeNotifications(tags: string[]): Promise<void> {
  if (!webPushSupported()) return
  const reg = await registerServiceWorker()
  if (!reg) return
  try {
    for (const tag of tags) {
      const shown = await reg.getNotifications({ tag })
      shown.forEach((n) => n.close())
    }
  } catch {
    // Not supported everywhere; the notification just stays.
  }
}

/**
 * Standalone-mode setup, called once at startup: install prompt capture, the
 * `pwa` class on <html> for standalone-only styles, and on iOS a viewport
 * that stops the zoom-in when a small input is focused.
 */
export function initPwa(): void {
  if (isNative() || typeof window === "undefined") return
  standalone.value = isStandalone()
  document.documentElement.classList.toggle("pwa", standalone.value)
  window.matchMedia?.("(display-mode: standalone)").addEventListener?.("change", () => {
    standalone.value = isStandalone()
    document.documentElement.classList.toggle("pwa", standalone.value)
  })
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault()
    deferredPrompt = event as BeforeInstallPromptEvent
    canInstall.value = true
  })
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null
    canInstall.value = false
  })
  if (isIOS()) {
    // iOS zooms the page into any focused input under 16px and never zooms
    // back out. maximum-scale stops that; iOS still allows pinch-zoom.
    const viewport = document.querySelector('meta[name="viewport"]')
    const content = viewport?.getAttribute("content") ?? ""
    if (viewport && !content.includes("maximum-scale")) {
      viewport.setAttribute("content", `${content}, maximum-scale=1`)
    }
  }
}
