# App lifecycle: updates and reloads

Orbital has several independent ways a new version reaches a running client.
Each one decides on its own whether reloading is safe right now. Any code
that may drop the page (an automatic `location.reload()`, applying a bundle,
installing) must respect the same rules:

- **Never during a call.** A reload disconnects from LiveKit
  (`roomStore.isInRoom`).
- **Never over unsaved user work**: unsaved theme edits and composer
  attachments that aren't sent yet. Unsent message text is safe
  (`services/composerDrafts.ts` restores it).
- Both rules live in `wouldLoseWork()` (`frontend/src/services/reloadSafety.ts`).
  Every automatic path calls it; don't check the stores one by one.
- A path that may not reload shows a prompt instead, and leaves the decision
  to the user.

## Update paths

| # | Where it runs | What detects the update | Interval | Reload / apply | Blocks automatic reload when |
|---|---|---|---|---|---|
| 1 | Web (browser, installed PWA) | `VersionChecker` (`frontend/src/services/version.ts`) compares `GET /api/version` with the build's `__APP_VERSION__` | First check after 30 s, then every 60 s while the tab is visible; also on becoming visible | `AppLayout.vue` `handleUpdateAvailable`: **reloads at once**, or shows `UpdateNotification` (Reload button) | `wouldLoseWork()` |
| 2 | Web with a service worker (production, or dev with `VITE_PWA_DEV=true`) | `watchForUpdates` (`services/pwa.ts`) sees a waiting worker | `reg.update()` hourly and on becoming visible | Only on request: `WebUpdateToast` → `applyUpdate()` (`SKIP_WAITING`, then reload on `controllerchange`). Otherwise the next start, once every tab is closed | Never automatic; the toast is hidden during a call |
| 3 | Electron and Android OTA frontend bundle | Shell downloads the bundle: Electron main `electron/main/features/ota.ts` (at startup, then every 30 min); Android via `services/ota.ts` `stage()`. The renderer learns via `ota.onReady` / `pendingVersion` (`stores/ota.ts`) | — | **Automatically**, no prompt (`stores/ota.ts`, checked every 2 s). Desktop: after 5 s without pointer/key input unless `isUserBusy()` (open dialog, half-typed field), and at once when the bundle was already waiting at page load, so Ctrl+R switches to it. Desktop and Android: as soon as the app is hidden, or after 2 min without input. Otherwise at next launch | `wouldLoseWork()` |
| 4 | Electron installer (new shell) | `checkForUpdates` (`electron/main/features/update.ts`): only when the OTA check returns `native` (the release needs a newer shell) or `unreachable`. Uses `electron-updater` | At startup only; native updates otherwise wait for the next launch | `UpdateOverlay` (`components/appupdate/DesktopUpdate.vue`, mounted in `App.vue`) shows progress, then the app installs and restarts by itself (`services/autoInstall.ts`). Each version is tried once (`orbital_auto_install_version` in `localStorage`); if it is offered again, the install failed and the user gets the "Install & Restart" button, so a broken install can't loop | `wouldLoseWork()`; it installs when that ends |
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
- Lost: in-memory state. That covers the call (left via the `pagehide` handler
  in `App.vue`), the theme editor's working copy and live preview, open
  dialogs, and a custom-CSS theme still waiting for "Keep" (it reverts by
  design, `stores/theme.ts` `activate()`).

## Adding something that must not be interrupted

1. Expose a synchronous flag from a store, as `themeEditorStore.hasUnsavedChanges`
   does (set while dirty, cleared on unmount).
2. Add it to `wouldLoseWork()` in `services/reloadSafety.ts`. If it is only an
   interruption and not lost work, add it to `isUserBusy()` instead.
3. Add a case to `services/reloadSafety.test.ts`.
