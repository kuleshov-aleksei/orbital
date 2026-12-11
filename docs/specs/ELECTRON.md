# Electron desktop app: developer notes

The desktop app lives in `electron/` and shares the frontend with the web version. Any change under `electron/main/`, `electron/preload/`, `electron/electron-builder.json` or `electron/package.json` needs a `shell-api.json` bump (see `AGENTS.md`).

## Basics

- Release/update changes must follow `docs/notes/MIGRATION_TO_S3.md` and the `orbital-release-ops` skill.
- Release desktop builds assume a prewarmed Docker cache; see `docs/notes/build-cache-prewarm.md` before reordering `docker/Dockerfile.electron`.
- Uses Vite for bundling with `vite-plugin-electron`.
- Features include: system tray, window controls, auto-updates, deep linking (`orbital://`), desktop capture for screen sharing.
- The frontend talks to Electron via `window.electronAPI` (see `frontend/src/services/electron.ts`).
- Windows per-app screen share audio: [WINDOWS_APP_AUDIO.md](WINDOWS_APP_AUDIO.md).

## Global hotkeys

- Builtins (mute/deafen/PTT) plus user-defined `customHotkeys` in the main-process `config.json` (`electron/main/features/customHotkeysPlan.ts`).
- A custom hotkey carries an opaque `action` string that the shell sends verbatim on `hotkey-triggered`; the renderer gives it meaning (`soundboard:<soundId>` in `useKeyboardShortcuts.ts`). New hotkey-driven features should add an action prefix, not a shell change.
- Both backends (Electron `globalShortcut`, KDE kglobalaccel in `hotkeysLinux.ts`) register the custom list.
- While Settings is open hotkeys are paused, and config changes only apply on resume.

## UI scale (handhelds)

- Page zoom is owned by the main process (`electron/main/features/uiScale.ts`, pure logic in `uiScalePlan.ts`).
- It auto-scales on Steam Deck / Legion Go (DMI or SteamOS env) to keep ≥1024 CSS px, honours the `uiScale` config setting (Settings → Application), and is reapplied on every `did-finish-load` because Chromium zoom is per origin.
- Don't add CSS `zoom` or root font-size scaling on top, and don't drop the Electron desktop-layout pin in `stores/app.ts`.

## Build traps (venmic worker / utilityProcess)

1. **Main process builds as ESM, utilityProcess cannot load ESM from asar.** `frontend/package.json` has `"type": "module"` and the vite config `root` points at the frontend dir, so `vite-plugin-electron` detects the root package as ESM and builds the main process output as ESM. The Electron main process can load ESM bundles (even from inside `app.asar`), but **`utilityProcess.fork` CANNOT**: ESM relative imports (`import ... from "./chunk.js"`) fail with `ERR_MODULE_NOT_FOUND` when the module lives in an asar. Anything forked via `utilityProcess` (e.g. `electron/main/venmicWorker.ts`) must be built as a **self-contained CJS bundle with no ESM runtime chunks**: see the separate `coreElectron(...)` plugin instance in `electron/vite.config.ts` (`lib.formats: ["cjs"]` + `rolldownOptions.output.format: "cjs"` + `codeSplitting: false`).
2. **`process.argv` layout inside a utility process** is `[electronBinary, modulePath, ...args]`, NOT Node's `[node, script, ...]`. The first custom arg passed to `utilityProcess.fork(modulePath, args)` lands at `process.argv[2]`, not `argv[1]`.
3. **venmic addon calls block their caller thread.** The `@vencord/venmic` addon's `list()` blocks the calling thread with no timeout until the PipeWire worker replies; a vanished node mid-bind can wedge that worker forever. Never call it on the Electron main thread: all venmic calls go through the utilityProcess bridge in `electron/main/venmic.ts` (timeouts + kill/respawn recovery), and the watchdog debounces re-links (stability window + min gap) to avoid rebuild storms during node churn.
