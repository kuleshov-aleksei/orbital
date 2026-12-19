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

## Picture-in-picture

- The desktop app doesn't use Chromium's video PiP: on Wayland no protocol lets a window keep its aspect ratio, so users could squash it into black bars. `services/pipWindow.ts` opens a blank same-origin popup named `orbital-pip` and builds the video in it; `features/pipWindow.ts` keeps that window on top and calls `setAspectRatio` (honoured on Windows, macOS and X11). The window itself is not resizable: the page puts 56 px resize handles in the video's corners and the main process sets each size (`resizeDrag*`), so there is no edge dragging and nothing for the compositor to fight over. Wayland doesn't let an app move its window, so there only the bottom-right handle is offered. Browsers, Android and shells without `setPipAspectRatio` keep native PiP (`usePictureInPicture`).
- "Always on top": `setAlwaysOnTop` works on Windows, macOS and X11 but does nothing on Wayland. On KDE Plasma Wayland, `features/kwinKeepAbove.ts` loads a KWin script over D-Bus (`dbus-send`) that sets `keepAbove` on this process's window titled `Orbital — Picture-in-picture` (the title is fixed in `adoptPipWindow`), and unloads it when the window closes. Other Wayland compositors (GNOME, Sway, Hyprland) give apps no way to do this; users need a window rule there.
- The popup video is not `track.attach()`ed: LiveKit's IntersectionObserver can't see another document and would mark the track hidden, so the server stops sending it. It registers its own element info with `observeElementInfo` instead.
- Electron stops drawing frames for a minimized/hidden window while `backgroundThrottling` is on, which froze native PiP. The page turns it off only while PiP is open (`set-picture-in-picture-active`), because the app relies on `document.hidden` for idle and push state.
- While PiP is open, every 10 s the debug log gets a `[PiP] … stats` line (stream state, received/decoded/shown frames) to diagnose freezes from user logs.

## Build traps (venmic worker / utilityProcess)

1. **Main process builds as ESM, utilityProcess cannot load ESM from asar.** `frontend/package.json` has `"type": "module"` and the vite config `root` points at the frontend dir, so `vite-plugin-electron` detects the root package as ESM and builds the main process output as ESM. The Electron main process can load ESM bundles (even from inside `app.asar`), but **`utilityProcess.fork` CANNOT**: ESM relative imports (`import ... from "./chunk.js"`) fail with `ERR_MODULE_NOT_FOUND` when the module lives in an asar. Anything forked via `utilityProcess` (e.g. `electron/main/venmicWorker.ts`) must be built as a **self-contained CJS bundle with no ESM runtime chunks**: see the separate `coreElectron(...)` plugin instance in `electron/vite.config.ts` (`lib.formats: ["cjs"]` + `rolldownOptions.output.format: "cjs"` + `codeSplitting: false`).
2. **`process.argv` layout inside a utility process** is `[electronBinary, modulePath, ...args]`, NOT Node's `[node, script, ...]`. The first custom arg passed to `utilityProcess.fork(modulePath, args)` lands at `process.argv[2]`, not `argv[1]`.
3. **venmic addon calls block their caller thread.** The `@vencord/venmic` addon's `list()` blocks the calling thread with no timeout until the PipeWire worker replies; a vanished node mid-bind can wedge that worker forever. Never call it on the Electron main thread: all venmic calls go through the utilityProcess bridge in `electron/main/venmic.ts` (timeouts + kill/respawn recovery), and the watchdog debounces re-links (stability window + min gap) to avoid rebuild storms during node churn.
