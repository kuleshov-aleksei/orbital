import { createApp, type Component } from "vue"
import { createPinia } from "pinia"
import App from "./App.vue"
import router from "./router"
import { useConfigStore, useConnectionStore, useSoundPackStore, useThemeStore } from "./stores"
import { initPwa, registerServiceWorker } from "./services/pwa"
import "./style.css"

// Log frontend version at startup

console.log(`[Orbital] Frontend version: ${__APP_VERSION__}`)

// Installed web app: standalone styles and the install prompt (browser only).
initPwa()

const app = createApp(App as Component)

const pinia = createPinia()
app.use(pinia)
app.use(router)

// Starts tracking server reachability before the first request.
useConnectionStore(pinia)

// Load configuration before mounting the app. With a cached config the app
// mounts right away (an unreachable server must not keep the screen blank)
// and the fresh config replaces it when it arrives.
const configStore = useConfigStore(pinia)
const soundPackStore = useSoundPackStore(pinia)
soundPackStore.loadFromStorage()
console.log("[Orbital] Loading config...")
const configLoad = configStore.loadConfig()
const hasCachedConfig = configStore.hydrateFromCache()
// Theme before the first render (no flash). The cached config above has
// already narrowed the CSP, so a theme's background and CSS can go in too.
useThemeStore(pinia)
;(hasCachedConfig ? Promise.resolve() : configLoad)
  .then(() => {
    console.log("[Orbital] Config loaded, mounting app...")
    app.mount("#app")
    console.log("[Orbital] App mounted successfully")
  })
  .catch((error) => {
    console.error("[Orbital] Failed to load configuration:", error)
    console.log("[Orbital] Mounting app anyway...")
    app.mount("#app")
    console.log("[Orbital] App mounted with defaults")
  })

// Offline app shell and Web Push (browser only; production builds, or
// VITE_PWA_DEV=true in dev). Registered after the page has loaded so it
// doesn't compete with the first render.
window.addEventListener("load", () => void registerServiceWorker(), { once: true })

// Global error handler
app.config.errorHandler = (err, _instance, info) => {
  console.error("[Orbital] Vue error:", err)
  console.error("[Orbital] Vue error info:", info)
}
