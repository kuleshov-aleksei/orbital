# Development Agents

This file lists the rules and common traps for agents working on The Orbital. Keep it short: rules every task needs live here; detail for one area lives in the doc linked from "Area guides". If something in the project surprises you, tell the developer and suggest updating this file (or the area doc) so the next agent doesn't hit it.

## Restrictions

THIS PART IS VERY IMPORTANT! NEVER SKIP IT

- Agents are not allowed to make git commits.
- Agents are not allowed to install npm/go packages. When a task needs a new package, say so while planning (before implementation) and give the user the exact `go get` / `pnpm add` command, so it is installed before coding starts instead of worked around (build tags, stubs).
- **Build with `make build`. DO NOT build the frontend and backend manually** with `go build` / `npm build`.
- Signal.io usage is PROHIBITED.

## Subagents

Follow sub-agents instructions. If sub-agent instruction says save patch notes to file, that means SAVE PATCH NOTES TO THE FILE

## Skills

Project skills live in `.claude/skills/<name>/SKILL.md`, the one copy both tools read: Claude Code natively, OpenCode through its `.claude/skills` compatibility source. Don't add a `.opencode/skills/` copy: a skill with the same name there overrides this one. Load the matching skill before starting work in its area:

| Skill | Use when |
|---|---|
| `orbital-log-triage` | Diagnosing attached/pasted logs and runtime bugs |
| `orbital-dependency-audit` | Reviewing Renovate/Dependabot PRs and package/lockfile/runtime-image updates |
| `orbital-livekit-connection` | Join/reconnect, audio, mute/deafen, screen share, presence |
| `orbital-release-ops` | Electron build/publish, updater, S3/Garage, release/download endpoints |
| `orbital-verify` | Choosing and running lint/test/build checks |
| `orbital-visual-check` | Seeing a UI/CSS change in the real app (seeded demo server + screenshots) |
| `orbital-retro` | Reviewing the session after verification passes |

For implementation tasks, after verification passes and before the final response, load and run `orbital-retro`. It should suggest documentation, skill, or infrastructure improvements; it must not edit files unless the user asks.

## Project overview

A simple, blazingly fast voice chat app for 5–10 people (LiveKit SFU), with Discord-like UX. Keep it simple: single Go binary, no microservices, browser-native WebRTC. Design guidelines: [`.impeccable.md`](./.impeccable.md).

- **Frontend** (`frontend/`): Vue 3 Composition API + TypeScript + Tailwind CSS, Pinia stores, LiveKit Client SDK. `src/components`, `src/composables` (`useLiveKit`, …), `src/services` (API, WebSocket, LiveKit, Electron), `src/stores`.
- **Backend** (`backend/`): Go, standard layout (`cmd/`, `internal/`, `pkg/`), gorilla/mux + gorilla/websocket, SQLite.
- **Shells**: Electron (`electron/`), Android via Capacitor (`mobile/android`), installable web app (PWA).
- **Official bots** (`official-bots/`): bots we ship, each its own module and container, using only the public Bot API.
- Other: `docker/`, `livekit/`, `scripts/`, `Makefile`. Docs: `docs/` (specs in `docs/specs/`, ops notes in `docs/notes/`).

## Development guidelines

- **External dependencies**: read third-party docs through context7 first; don't explore library source or write scripts to test it unless the docs fail.
- **Icons**: use `@phosphor-icons/vue` (`import { PhCheck } from "@phosphor-icons/vue"`, sized with classes, `weight="bold"` on small accent chips), never hand-written inline SVG.
- **Shell**: the shell safety check rejects commands it can't parse (long chains mixing heredocs, `$(...)` and pipes). Make file edits with the Edit tool and keep Bash calls to one simple command or pipeline. The shell is **zsh**: an unquoted glob that matches nothing is an error, so quote patterns (`--include='*.go'`).
- **Lint**: run `make lint` before finishing. It covers changed and untracked files (`make lint-full` lints all frontend sources) and runs ESLint with `--fix`, so it can rewrite files: re-read a file after linting before editing it again. It also typechecks the whole frontend and Electron projects (`vue-tsc` / `tsc`).
- **Tests**:
  - Use realistic IDs. User IDs are padded URL-safe base64 (`qkUrdzLDoqslx8EEy2cM7Q==`, `generateUserID` in `backend/internal/service/authservice.go`); room IDs look like `20261110145113MiTbtB`. Fixtures like `"alice"` hide parsing bugs: any pattern or validator that accepts IDs must allow `=` (and `+`/`/` for standard base64).
  - Never commit raw debug logs, credentials, or secrets from user reports.
- `apiRequest` builds the final headers from `options.headers` plus auth/JSON/client headers. Pass extra headers through `options.headers`; they are merged, not replaced.
- **Docker sandbox (sbx)**: if `/etc/sandbox-persistent.sh` exists you are in an sbx micro VM. Run `bash scripts/sandbox-setup.sh` first (installs the toolchain, idempotent; host-side `sbx` commands are in the doc below). Never point containers or the backend at the repo's `data/` or `backend/data/`: the first is unreadable inside the VM, and both hold the host's live dev data. Quirks (PATH resets, the `docker-compose` shim, the 15GB+ Docker disk, firewall approvals): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#docker-sandbox-sbx).
- **Dev tunnel**: `https://orb-dev.encamy.com` tunnels to the local Vite dev server (port 3000, proxies `/api` and `/ws`). Use it whenever a test needs TLS or a public HTTPS URL (OAuth redirects, the Android dev app, secure-context APIs on another device). Works only while `make dev` runs.

## ⚠️ CRITICAL rules

### API naming convention

The backend (Go) uses **snake_case** JSON fields (`max_users`); the frontend uses camelCase. Types coming FROM the backend keep **snake_case**: don't apply the frontend convention to them. When sending data to the backend, convert camelCase to snake_case in the API layer (`frontend/src/services/api.ts`, e.g. `updateRoom`). Otherwise fields are silently ignored (zero values) or rejected.

### Empty lists are `[]`, never `null`

A nil Go slice encodes as `null`, which crashes frontend code that reads `.length` or iterates. `handlers.writeJSON` fixes a response that is itself a list; a list **inside** a struct or map must be initialized (`out := []T{}`, not `var out []T`).

### The superadmin is a key, not a user

Whoever holds the superadmin key runs the instance (`/superadmin`, `/api/superadmin/*`, `handlers.RequireSuperadmin`; [ADR 0002](docs/adr/0002-superadmin-is-a-key-not-a-user.md)). No account is special, the first one included, and no permission may stand in for the key.

- What concerns the whole installation goes behind `superadminRouter`; what concerns the community gets a role permission. Handlers behind the key have no user id: use `service.SuperadminActor` where an author is stored.
- `Subject.IsSuperadmin` counts only for managing roles. It must never give access to a room.
- Never log the key (except once when it is generated), store it in plain text or put it in a URL. The console calls `services/superadminApi.ts`, never `apiRequest` (a refused key would sign the user out).

### Permissions (RBAC) must be enforced on the backend

Every feature that can be locked behind a role permission MUST be validated on the backend, not only hidden in the UI. Frontend checks (`usePermissionsStore().can(...)`) are UX hints only.

- Bits live in `backend/internal/permissions/permissions.go`, mirrored in `frontend/src/types/permissions.ts`; add a new bit when a feature needs its own gate. **Checklist of every place a new bit touches: [docs/PERMISSIONS.md](docs/PERMISSIONS.md#adding-a-permission--checklist)** (incl. the migration for existing roles).
- **REST**: `requireRoomPerm` / `requireCategoryPerm` / `RequirePermission` (`backend/internal/handlers/permissions.go`).
- **WebSocket**: `canInRoom` in `backend/internal/websocket/hub.go`, reply with `sendPermissionDenied`; use `BroadcastRoomScoped` for room events.
- **LiveKit media**: any new published track needs a source mapped to a permission in `PublishSourcesFor` (`backend/internal/service/livekitservice.go`), or the SFU rejects it with "insufficient permissions" (the boombox uses source `UNKNOWN` ↔ `use_boombox`).
- Changes must apply live: hook into `PermissionService` change notifications (see `Hub.OnPermissionsChanged`).
- Add backend tests for the denied path (403/404, rejected WS message, missing LiveKit source).

### Shell changes require a `shell-api.json` bump

The desktop and Android apps update their **frontend over the air** (OTA); the **shell** (native code) only changes through a full installer/APK update. Every OTA bundle records the shell API it was built for and is applied only on that shell (`docs/notes/MIGRATION_TO_S3.md` "OTA frontend"). Bump the matching number in `shell-api.json` when you change:

- **`"electron"`**: anything under `electron/main/` or `electron/preload/`; `electron/electron-builder.json`; `electron/package.json` dependencies or the Electron version.
- **`"android"`**: anything under `mobile/android/`; `frontend/capacitor.config.ts`; adding, removing or upgrading any `@capacitor/*` package.

Rules:

- Frontend-only changes (`frontend/src`, assets, styles) must **not** bump it: a bump forces every user through a full reinstall.
- **Never drop or degrade a feature to avoid a bump.** If the feature needs the shell (protocol handler, IPC channel, plugin, new on-device cache key variant), make the shell change and bump.
- Before calling a bump expensive, check whether the pending release already forces one: `git describe --tags --abbrev=0`, then `git diff <tag> -- shell-api.json` and `git diff --name-only <tag> -- electron/main electron/preload electron/package.json electron/electron-builder.json mobile/android frontend/capacitor.config.ts`. If either shows changes, another shell change in this release is free.
- Frontend code that calls a new shell API must still work on older shells: feature-detect it (`window.electronAPI?.newThing`, catch "not implemented" from a Capacitor plugin), as `services/platform.ts` does.
- `make lint` and the pre-commit hook run `scripts/check-shell-api.sh`, which fails when shell paths changed without a bump. `SKIP_SHELL_API_CHECK=1` only for changes that can't affect the bundle (comments, logging). OTA tests: `make test-ota`.

### Never unmount the call view

`useLiveKit` disconnects from LiveKit in `onUnmounted`, so never unmount `VoiceCallView` / `SpatialWorldView` to show something else. `MainContent.vue` keeps it mounted and hides it with `v-show` (e.g. while a text channel is open); overlays such as `TermsAcceptanceGate` cover it instead.

### One way in and out of a call

On the client, everything that starts or ends the local user's call goes through `frontend/src/services/callMembership.ts` (the counterpart of `Hub.LeaveCall`). Never call `roomStore.setActiveRoom` or `wsService.connect`/`disconnect` elsewhere: a skipped step leaves a room socket that quietly rejoins the call. Mute and deafen are the user's choice for the whole app and survive the end of a call; a room that forbids speaking uses `callStore.muteForRoom()`, never `setMuted`.

### Call history must stay truthful

`user_sessions` (one row per call) feeds both Analytics (superadmin console) and Orbital Wrapped. Only extend a call that was active within `sessionDedupeWindow`: pass `since` to `SessionRepository.UpdateLastSeen`. Pings and leaves can arrive without a recorded join, and once stretched finished calls by weeks. Before building stats on this table, check real data for impossible values (calls lasting days, the same time in every hour of the day).

### Keep the Privacy Policy true

A change that collects new personal data, stores it longer, or sends it to a new outside service (OAuth provider, third-party API, analytics, a new kind of log) must update `frontend/src/components/legal/PrivacyPolicy.vue` (and `lastUpdated` in `legalInfo.ts`) in the same change. What it currently promises, and the consent rules: [docs/specs/ACCOUNTS.md](docs/specs/ACCOUNTS.md#legal-documents-terms-of-service-privacy-policy). Data the user creates that stays on their device and is never sent anywhere (composer drafts, local preferences) needs no policy change, as long as anything tied to the account is cleared on sign out.

## Frontend traps

### Modals opened from popovers

Popovers such as `UserProfilePopover` close on any `pointerdown` outside themselves, and a modal teleported to `<body>` counts as outside, so it is torn down on the first click. Mount such modals at the app root (`frontend/src/App.vue`) and open them through store state (see `customEmojisStore.isUploadOpen` / `CustomEmojiUploadModal`).

### New public user fields

A field added to `models.PublicUser` must also be copied in `frontend/src/composables/useWebSocketHandlers.ts`: `user_online` and the presence list build each entry field by field (`updateUser` replaces the whole entry), so a missing field silently vanishes after the next presence update. `user_updated` merges onto the old entry, and the backend omits `omitempty` booleans when false: reset such a flag explicitly (`is_official_bot: !!data.is_official_bot`), or a cleared flag stays on screen until a reload.

### Emoji in plain-text fields

Plain-text fields (room names) embed custom emojis as `<:shortcode:id>` tokens (`frontend/src/services/emoji/inlineText.ts`).

- Edit with `components/common/EmojiTextInput.vue` (`allow-custom`; without it the picker is unicode-only). Render with `components/common/EmojiText.vue`, never `{{ room.name }}`; use `emojiTextToPlain` for non-HTML sinks (titles, logs). `EmojiRef` values `custom:<id>` only render through `EmojiGlyph`.
- Length: a token counts as one character (frontend `emojiTextLength`, backend `validRoomNameLength`). Otherwise count characters (`Array.from(s).length` / `utf8.RuneCountInString`), never bytes or UTF-16 units.

## Area guides

Read the linked doc before working in an area. The right column is what must never be broken.

| Area | Read first | Never break |
|---|---|---|
| Auth sessions, account email, account deletion | [specs/ACCOUNTS.md](docs/specs/ACCOUNTS.md) | New sign-in paths use `AuthService.StartSession`, never `GenerateJWT`. A new table keyed by a user id goes into `eraseStatements` (`repository/user.go`). `/api/auth/password/forgot` answers identically and in random time for every email. Never put a live email link in logs. |
| Legal documents, consent | [specs/ACCOUNTS.md](docs/specs/ACCOUNTS.md#legal-documents-terms-of-service-privacy-policy) | Never pre-check `TermsCheckbox`; the clickwrap notice stays next to the Discord/Google/guest buttons. E2E helpers that create users send `accepted_terms: true`. |
| Text channels, DMs, posts, polls, link previews, slash commands, outbound proxy | [specs/CHAT_DEV_NOTES.md](docs/specs/CHAT_DEV_NOTES.md), [specs/CHAT_SYSTEM.md](docs/specs/CHAT_SYSTEM.md) | Messages live only in Meilisearch. Only the two members may read a DM, Administrator and owner included. Polls go out per viewer (`PublicFor`). Ephemeral replies are never stored or broadcast. Every send carries a `nonce`. New outbound HTTP clients use `outbound.Proxy.Func()`. Run `make e2e-textchat` after chat backend changes. |
| Offline behaviour | [specs/OFFLINE.md](docs/specs/OFFLINE.md) | Check `connectionStore.isOnline`, never `navigator.onLine`. Every network await behind a spinner/overlay has a deadline. No new `localStorage` keys for server data. |
| User settings (pages, search, deep links) | [specs/SETTINGS.md](docs/specs/SETTINGS.md) | Build rows from `components/settings/ui/`, never copy switch/select markup. Every section and searchable item is registered in `settingsIndex.ts`. Anything inside settings that handles Escape calls `preventDefault()`. |
| Bots (developer portal, review, gateway, Bot API) | [specs/BOTS.md](docs/specs/BOTS.md) | A bot never receives all traffic: only pings, interactions and the intents it was approved for. Every bot action and event goes through `PermissionService` with the bot's `Subject`, no shortcut. Bot accounts never get a session (`CheckSession` / `StartSession` refuse `is_bot`). `/api/bot/v1` and the gateway are additive-only: new fields, events behind a new intent, never a rename or removal. Never log a bot token or put it in a URL. A change to a bot API type needs `go test ./internal/botapi/ -run TestContract -update` and a review of the diff (additive only). The public developer docs (`backend/internal/botapi/devdocs/`, served at `/api/bot/v1/docs/`) are the only external documentation: update `llms.txt` with any new endpoint, event or limit. Run `make e2e-bots` after bot changes. |
| Webhooks | [specs/WEBHOOKS.md](docs/specs/WEBHOOKS.md) | A webhook is not a user: never resolve its `sender_id` (`webhook:<id>`) to an account or build a `Subject` from it; show authors through `utils/messageAuthor.ts`, always with the badge. The URL holds the secret: log paths only through `handlers.LoggablePath`. Mentions stay off unless the webhook allows them, and it never triggers a bot. Clients load only our copies of its pictures. |
| Official bots (`official-bots/`) | [official-bots/README.md](official-bots/README.md) | Each bot is its own module; it uses only the public Bot API (missing API → add it to the API and `llms.txt` first). Compose: no `ports`, never `env_file: .env` (only its own `<NAME>_BOT_TOKEN`), backend at `http://backend:8080`, read-only, 512 MB / 1 CPU. Only the intents and permissions it uses. A missing token or fatal close code parks the bot, never exits. Its privacy policy is its own page (`components/legal/bots/`, served at `/legal/bots/<name>`), never the main Privacy Policy; plain language, no technical details. Tests never call the real upstream. `make test-official-bots`. |
| Soundboard | [specs/SOUNDBOARD.md](docs/specs/SOUNDBOARD.md) | The server owns the cooldown; the client guard is only optimistic. |
| Themes, colors, CSP | [specs/THEMES.md](docs/specs/THEMES.md) | Use `theme-*` utilities, never hard-coded `gray-*`/`indigo-*`/`red-*` or `text-white` on themed surfaces (`make lint` runs `scripts/check-theme-colors.sh`; exceptions go in `scripts/theme-colors-allow.txt` with a reason). Never rename or remove an `orb-*` hook (published themes use them). Theme CSS reaches the page only through `services/theme/apply.ts`, after the strict CSP. Outside images go through the backend or the CSP allowlist (`RoomHandler.cspConfig`), never a bare `https:`. |
| Electron (hotkeys, UI scale, venmic) | [specs/ELECTRON.md](docs/specs/ELECTRON.md) | Code forked with `utilityProcess` is a self-contained CJS bundle. Never call venmic on the main thread. |
| Windows audio helper | [specs/WINDOWS_APP_AUDIO.md](docs/specs/WINDOWS_APP_AUDIO.md) | The exe ships via `extraResources`, never inside the asar, and is never committed. |
| PWA, Web Push | [PWA.md](docs/PWA.md) | The service worker is browser-only (`!isNative()`) and never handles `/api`, `/ws`, `/_gallery`. `enableWebPush()` stays behind a button. Only allowlisted push hosts (`webpush.AllowedEndpoint`). |
| OAuth (web, Electron, Android) | [OAUTH.md](docs/OAUTH.md) | |
| Releases, updater, OTA | `orbital-release-ops` skill, [notes/MIGRATION_TO_S3.md](docs/notes/MIGRATION_TO_S3.md) | |
| Update detection, automatic reloads | [LIFECYCLE.md](docs/LIFECYCLE.md) | No automatic reload, bundle apply or install during a call or over unsaved work: every such path calls `wouldLoseWork()` (`services/reloadSafety.ts`), and new unsaved state is added there. |

### Mobile (Android app)

Full notes, including FCM push, the gallery dock, on-device dev testing and release signing: [docs/specs/ANDROID.md](docs/specs/ANDROID.md).

- Build with `make build-android` / `make dev-android` / `make build-android-dev`, never `npx cap` + `vite build` by hand.
- Platform checks go through `frontend/src/services/platform.ts`, not new `isElectron()` branches.
- Never `await` a Capacitor plugin object or return it from an `async` function (it is a thenable proxy; the promise hangs). Destructure the module instead.
- Bundled static files (`/assets/...`) stay relative; never pass them through `resolveUrl()`.
- Never replace the release keystore.

## Build commands

- `make install` / `make build` / `make dev` (frontend + backend; start LiveKit first with `docker compose -f docker-compose.dev.yml up -d livekit`) / `make dev-public` (0.0.0.0, HTTPS)
- `make lint` / `make lint-full`
- `make test` (Playwright e2e in Docker), `make test-headed`, `make test-backend` (Go unit tests, what PR CI runs), `make test-unit` (frontend Vitest; one file: `cd frontend && pnpm exec vitest run src/path/file.test.ts`)
- `make test-integration` (starts Meilisearch). One test: `make test-integration RUN=TestMeiliEngineIntegration PKG=./internal/service/chatstore/ V=1`
- `make e2e-textchat` (live text channel check on a throwaway backend), `make e2e-bots` (live Bot API check, same setup), `make test-ota`
- `make test-official-bots`, `make bots-up` / `make bots-down` (official bots in Docker against `make dev`; tokens from `.env`), `make music-check` (live audio check of the music bot: throwaway NodeLink + dev LiveKit), `make visual-check` (the same, watching its screen share visualizer)
- `make screenshots-seed` (seeded demo server on :3090; Ctrl+C deletes it)
- Local services: `make meili-up`, `make garage-up`, `make ml-up`, `make mail-up`
- `make docker-build` / `make docker-up` / `make run-built` (production build locally: nginx + binary)
- `make dev-electron`, `make build-electron[-win|-linux|-all]`, `make build-android[-dev]`

## Godot

For godot related tasks use godot mcp with project located at ../orbital-spatial-maps/
