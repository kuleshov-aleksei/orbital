import { ref } from "vue"
import { apiService } from "@/services/api"
import {
  devWorkerOff,
  getRegistration,
  isIOS,
  isStandalone,
  webPushSupported,
} from "@/services/pwa"
import { debugLog, debugWarn } from "@/utils/debug"

/**
 * Text channel push notifications in the browser and the installed PWA (Web
 * Push). The server decides when to push, as for the Android app
 * (backend websocket/textchat_push.go, format "webpush"); the service worker
 * shows the notification (sw/sw.template.js).
 *
 * Subscribing is opt-in from Settings: enableWebPush() must run from a click
 * (iOS refuses the permission prompt otherwise, and only in a Home Screen
 * app). After that, syncWebPush() re-registers the subscription on every
 * sign-in. Logout unsubscribes this browser.
 */

export type WebPushStatus =
  /** No service worker or Push API here (Electron, Android app, old browser). */
  | "unsupported"
  /** Dev server without VITE_PWA_DEV=true: no service worker, so no push. */
  | "dev-off"
  /** iOS Safari tab: push only works after Add to Home Screen. */
  | "install"
  /** The server has no Web Push key configured. */
  | "unavailable"
  /** The user blocked notifications for the site. */
  | "denied"
  | "off"
  | "on"

export const webPushStatus = ref<WebPushStatus>("unsupported")

/** Logout must never wait long on the push service or the network. */
const UNREGISTER_TIMEOUT_MS = 3000

/** base64url (VAPID public key) to bytes for applicationServerKey. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/")
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4)
  const raw = atob(padded)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false
  const view = new Uint8Array(a)
  return view.every((byte, i) => byte === b[i])
}

function baseStatus(serverKey: string): WebPushStatus | null {
  if (isIOS() && !isStandalone()) return "install"
  if (devWorkerOff()) return "dev-off"
  if (!webPushSupported()) return "unsupported"
  if (!serverKey) return "unavailable"
  if (Notification.permission === "denied") return "denied"
  return null
}

/** Updates webPushStatus from the browser state. */
export async function refreshWebPushStatus(serverKey: string): Promise<WebPushStatus> {
  const base = baseStatus(serverKey)
  if (base) {
    webPushStatus.value = base
    return base
  }
  const reg = await getRegistration()
  const sub = reg ? await reg.pushManager.getSubscription() : null
  webPushStatus.value = sub && Notification.permission === "granted" ? "on" : "off"
  return webPushStatus.value
}

/** This browser's push subscription endpoint, or null. */
export async function currentWebPushEndpoint(): Promise<string | null> {
  if (!webPushSupported()) return null
  const reg = await getRegistration()
  const sub = reg ? await reg.pushManager.getSubscription() : null
  return sub?.endpoint ?? null
}

async function register(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON()
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!json.endpoint || !p256dh || !auth) throw new Error("subscription without keys")
  await apiService.registerPushDevice(json.endpoint, "web", "webpush", { p256dh, auth })
}

/**
 * The browser's subscription for serverKey: the existing one, or a new one
 * when there is none or it was made with another key (the server's key
 * changed). create=false only reuses.
 */
async function subscription(
  reg: ServiceWorkerRegistration,
  serverKey: string,
  create: boolean,
): Promise<PushSubscription | null> {
  const key = base64UrlToBytes(serverKey)
  const existing = await reg.pushManager.getSubscription()
  if (existing && sameKey(existing.options.applicationServerKey, key)) return existing
  if (!existing && !create) return null
  if (existing) await existing.unsubscribe().catch(() => undefined)
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
}

/**
 * Asks for permission and subscribes this browser. Call it from a click.
 * Returns the resulting status.
 */
export async function enableWebPush(serverKey: string): Promise<WebPushStatus> {
  const base = baseStatus(serverKey)
  if (base) {
    webPushStatus.value = base
    return base
  }
  try {
    const permission = await Notification.requestPermission()
    if (permission !== "granted") {
      webPushStatus.value = permission === "denied" ? "denied" : "off"
      return webPushStatus.value
    }
    const reg = await getRegistration()
    if (!reg) throw new Error("no service worker")
    const sub = await subscription(reg, serverKey, true)
    if (!sub) throw new Error("subscribe failed")
    await register(sub)
    debugLog("[WebPush] Subscribed")
    webPushStatus.value = "on"
  } catch (err) {
    debugWarn("[WebPush] enable failed", err)
    await refreshWebPushStatus(serverKey)
  }
  return webPushStatus.value
}

/**
 * Sign-in / app start: registers an existing subscription with the server
 * again (for this user and session). Never prompts.
 */
export async function syncWebPush(serverKey: string): Promise<void> {
  if (baseStatus(serverKey) || Notification.permission !== "granted") {
    await refreshWebPushStatus(serverKey)
    return
  }
  try {
    const reg = await getRegistration()
    const sub = reg ? await subscription(reg, serverKey, false) : null
    if (sub) await register(sub)
  } catch (err) {
    debugWarn("[WebPush] sync failed", err)
  }
  await refreshWebPushStatus(serverKey)
}

async function unsubscribe(): Promise<void> {
  const reg = await getRegistration()
  const sub = reg ? await reg.pushManager.getSubscription() : null
  if (!sub) return
  try {
    await apiService.unregisterPushDevice(sub.endpoint)
  } catch (err) {
    debugWarn("[WebPush] Failed to unregister", err)
  }
  await sub.unsubscribe().catch(() => undefined)
}

/** Settings: stop pushes to this browser. */
export async function disableWebPush(serverKey: string): Promise<void> {
  if (!webPushSupported()) return
  try {
    await unsubscribe()
  } catch (err) {
    debugWarn("[WebPush] disable failed", err)
  }
  await refreshWebPushStatus(serverKey)
}

/**
 * Logout: stop pushes to this browser for the user who is leaving. Resolves
 * within UNREGISTER_TIMEOUT_MS whatever the network does.
 */
export async function unregisterWebPush(): Promise<void> {
  if (!webPushSupported()) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      debugWarn("[WebPush] unregister timed out")
      resolve()
    }, UNREGISTER_TIMEOUT_MS)
  })
  await Promise.race([unsubscribe().catch(() => undefined), timeout])
  clearTimeout(timer)
  webPushStatus.value = "off"
}
