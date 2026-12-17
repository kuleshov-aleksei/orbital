# App lifecycle: updates and reloads

Orbital has several independent ways a new version reaches a running client.
Each one decides on its own whether reloading is safe right now. Any code
that may drop the page (an automatic `location.reload()`, applying a bundle,
installing) must respect the same rules:

- **Never during a call.** A reload disconnects from LiveKit
  (`roomStore.isInRoom`).
- **Never over unsaved user work.** Right now that means unsaved theme edits
  (`useThemeEditorStore().hasUnsavedChanges`). A new editor with unsaved
  state should register through the same store, or a similar flag that the
  paths below check.
- A path that may not reload shows a prompt instead, and leaves the decision
  to the user.

## Update paths

| # | Where it runs | What detects the update | Interval | Reload / apply | Blocks automatic reload when |
|---|---|---|---|---|---|
| 1 | Web (browser, installed PWA) | `VersionChecker` (`frontend/src/services/version.ts`) compares `GET /api/version` with the build's `__APP_VERSION__` | First check after 30 s, then every 60 s while the tab is visible; also on becoming visible | `AppLayout.vue` `handleUpdateAvailable`: **reloads at once**, or shows `UpdateNotification` (Reload button) | In a call, or unsaved theme edits |
| 2 | Web with a service worker (production, or dev with `VITE_PWA_DEV=true`) | `watchForUpdates` (`services/pwa.ts`) sees a waiting worker | `reg.update()` hourly and on becoming visible | Only on request: `WebUpdateToast` → `applyUpdate()` (`SKIP_WAITING`, then reload on `controllerchange`). Otherwise the next start, once every tab is closed | Never automatic; the toast is hidden during a call |
| 3 | Electron and Android OTA frontend bundle | Shell downloads the bundle: Electron main `electron/main/features/ota.ts` (at startup, then every 30 min); Android via `services/ota.ts` `stage()`. The renderer learns via `ota.onReady` / `pendingVersion` (`stores/ota.ts`) | — | `OtaReadyToast` → `otaStore.apply()`, or **automatically** after 10 min hidden / 30 min without pointer/key input, or at next launch | In a call, or unsaved theme edits (idle apply skipped; manual apply refused in a call) |
| 4 | Electron installer (new shell) | `checkForUpdates` (`electron/main/features/update.ts`): only when the OTA check returns `native` (the release needs a newer shell) or `unreachable`. Uses `electron-updater` | At startup only; native updates otherwise wait for the next launch | `UpdateOverlay` (`components/layout/AppOverlays.vue`) shows progress; install (`quitAndInstall`) only when the user clicks | Never automatic |
| 5 | Android APK (new shell) | `appUpdateStore.check()` (`stores/appUpdate.ts`), see `docs/notes/ANDROID_UPDATES.md` | At startup, then every 6 h (`App.vue`) | `AppUpdatePrompt` opens the APK link; the user installs | Never automatic; the prompt is hidden during a call |
| 6 | Any client below the admin-set minimum | Backend answers 426 / WS close 4426 → `appUpdateStore.markRefused` | On every request | `AppOutdatedScreen` blocks the app until updated | — (the app is unusable anyway) |

Paths 1 and 2 overlap in a production browser. Path 1 usually wins: when
nothing blocks it, it reloads within a minute of a deploy, and the reload also
picks up the new service worker.

Paths 3–5 decide between OTA and a full update by `shell-api.json`. See the
"Shell changes" rule in `AGENTS.md` and `docs/notes/MIGRATION_TO_S3.md` ("OTA
frontend").

## What survives a reload

- Kept: everything in `localStorage` / IndexedDB, including saved theme drafts
  and the active theme (`orbital_theme_v2`). The Electron OTA keeps the
  `orbital://app` origin, so storage carries over between bundles.
- Lost: in-memory state. That covers the call (left via the `unload` cleanup
  in `App.vue`), the theme editor's working copy and live preview, open
  dialogs, and a custom-CSS theme still waiting for "Keep" (it reverts by
  design, `stores/theme.ts` `activate()`).

## Adding something that must not be interrupted

1. Expose a synchronous flag from a store, as `themeEditorStore.hasUnsavedChanges`
   does (set while dirty, cleared on unmount).
2. Check it in the automatic paths: `handleUpdateAvailable` in
   `components/AppLayout.vue` and `tick()` in `stores/ota.ts`.
3. Add a test next to the "while theme edits are unsaved" case in
   `stores/ota.test.ts`.
