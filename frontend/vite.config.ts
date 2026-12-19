import { defineConfig } from "vitest/config"
import vue from "@vitejs/plugin-vue"
import Icons from "unplugin-icons/vite"
import compression from "vite-plugin-compression"
import tailwindcss from "@tailwindcss/vite"
import { resolve } from "path"
import { readFileSync } from "fs"
import { createHash } from "crypto"
import type { Plugin } from "vite"
import { precacheFromBundle, renderServiceWorker, type BundleItem } from "./src/services/swBuild.ts"

const isHttps = process.env.VITE_HTTPS === "true"
const backendUrl = process.env.VITE_BACKEND_URL || "http://localhost:8080"
const backendWsUrl = backendUrl.replace("http://", "ws://").replace("https://", "wss://")
const appVersion = process.env.VITE_APP_VERSION || "dev-unknown"

/**
 * Writes the service worker (sw/sw.template.js) as /sw.js: in a build with
 * the precache list and a version that changes with every build, in dev as a
 * push-only worker (VITE_PWA_DEV=true registers it, see services/pwa.ts).
 * The Android build drops this plugin (vite.config.mobile.ts).
 */
function orbitalServiceWorker(): Plugin {
  const template = () => readFileSync(resolve(import.meta.dirname, "sw/sw.template.js"), "utf8")
  return {
    name: "orbital:service-worker",
    configureServer(server) {
      server.middlewares.use("/sw.js", (_req, res) => {
        res.setHeader("Content-Type", "text/javascript")
        res.setHeader("Cache-Control", "no-cache")
        res.end(renderServiceWorker(template(), "dev", []))
      })
    },
    generateBundle(_options, bundle) {
      const precache = precacheFromBundle(bundle as unknown as Record<string, BundleItem>)
      const hash = createHash("sha256").update(precache.join("\n")).digest("hex").slice(0, 10)
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: renderServiceWorker(template(), `${appVersion}-${hash}`, precache),
      })
    },
  }
}

const DEV_APP_NAME = "Orbital Lite Dev"

/**
 * The dev server (orb-dev.encamy.com) installs as "Orbital Lite Dev", so it
 * can sit next to the production "Orbital Lite" on the same phone. Builds keep
 * the names in public/manifest.webmanifest and index.html.
 */
function orbitalDevAppName(): Plugin {
  return {
    name: "orbital:dev-app-name",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/manifest.webmanifest", (_req, res) => {
        const manifest = JSON.parse(
          readFileSync(resolve(import.meta.dirname, "public/manifest.webmanifest"), "utf8"),
        )
        manifest.name = DEV_APP_NAME
        manifest.short_name = DEV_APP_NAME
        res.setHeader("Content-Type", "application/manifest+json")
        res.setHeader("Cache-Control", "no-cache")
        res.end(JSON.stringify(manifest))
      })
    },
    transformIndexHtml(html) {
      return html.replace(
        /(<meta name="apple-mobile-web-app-title" content=")[^"]*(")/,
        `$1${DEV_APP_NAME}$2`,
      )
    },
  }
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [
    tailwindcss(),
    vue(),
    Icons({
      compiler: "vue3",
      autoInstall: true,
    }),
    compression({
      algorithm: "gzip",
      ext: ".gz",
    }),
    compression({
      algorithm: "brotliCompress",
      ext: ".br",
    }),
    orbitalServiceWorker(),
    orbitalDevAppName(),
  ],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "src"),
    },
  },
  optimizeDeps: {
    exclude: ["vue-demi"],
  },
  // Unit tests only. Playwright specs in tests/e2e are intentionally excluded —
  // they need a running backend + LiveKit and are run via `make test`.
  test: {
    include: ["src/**/*.{test,spec}.{ts,tsx,js,jsx}"],
    environment: "node",
    setupFiles: ["src/test-setup.ts"],
    clearMocks: true,
    restoreMocks: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes("livekit-client")) {
            return "vendor-livekit"
          }
          if (id.includes("vue-advanced-cropper") || id.includes("vue-boring-avatars")) {
            return "vendor-avatar"
          }
        },
      },
    },
  },
  server: {
    port: 3000,
    host: "0.0.0.0",
    https: isHttps
      ? {
          key: readFileSync("../certs/key.pem"),
          cert: readFileSync("../certs/cert.pem"),
        }
      : undefined,
    proxy: {
      // Bot gateway (docs/specs/BOTS.md §3): a WebSocket under /api, so it
      // comes before the plain /api entry.
      "/api/bot/v1/gateway": {
        target: backendWsUrl,
        ws: true,
        secure: !isHttps,
      },
      "/api": {
        target: backendUrl,
        changeOrigin: true,
        secure: !isHttps, // Don't verify SSL when backend is HTTP
      },
      "/ws": {
        target: backendWsUrl,
        ws: true,
        secure: !isHttps,
      },
    },
    allowedHosts: [
      "orb-dev.encamy.com"
    ]
  },
})
