# Installable web app (PWA) and Web Push

iPhone and iPad users get Orbital as a web app added to the Home Screen, called **Orbital Lite**. There is no native iOS build, because building one needs macOS. Android, desktop Chrome and Edge can install it too.

What works in the installed app:

- full-screen start from the home screen icon;
- offline start, using the existing IndexedDB offline cache;
- push notifications for text messages;
- an unread badge on the app icon.

What doesn't: a voice call ends as soon as the app leaves the screen. iOS suspends background web apps, and nothing can keep the call alive.

Nothing here touches the Electron or Android shells. Every piece is gated on `!isNative()`, so no `shell-api.json` bump was needed.

## Pieces

| Area | Files |
|---|---|
| Manifest, icons | `frontend/public/manifest.webmanifest`, `frontend/public/icons/` (192, 512, maskable 512, apple-touch 180, notification badge 96), generated from `frontend/public/orbital-logo-512.png` by `scripts/generate-icons.sh` (which also writes the Android launcher/splash and Electron icons) |
| iOS meta tags | `frontend/index.html` (`apple-mobile-web-app-*`, `theme-color` `#111827`) |
| Service worker | `frontend/sw/sw.template.js`, built by the `orbitalServiceWorker()` plugin in `frontend/vite.config.ts`; helpers in `src/services/swBuild.ts` |
| Client runtime | `src/services/pwa.ts` (registration, updates, install prompt, badge, standalone tweaks) |
| Web Push client | `src/services/webPush.ts` |
| App wiring | `src/composables/useWebShell.ts` (the counterpart of `useNativeShell`), `src/composables/usePushOpen.ts`, `src/composables/useWebBack.ts` (back gesture), `src/composables/useAppBack.ts` (back steps shared with Android) |
| UI | Settings → "App & notifications" (`components/settings/WebAppSettings.vue`, web only), `components/appupdate/WebUpdateToast.vue`, `components/appupdate/InstallAppBanner.vue`, the iPhone & iPad card on `views/DownloadView.vue` |
| Backend push | `backend/internal/service/push/webpush/` (encryption, VAPID, HTTP client), `service/push/webpush.go` (adapter), routing in `service/push/push.go` |
| nginx | `docker/nginx.conf`: exact-match `no-cache` locations for `/sw.js` and `/manifest.webmanifest` |

## Name and installation

- The manifest `name`/`short_name` and `apple-mobile-web-app-title` are **"Orbital Lite"**. The browser tab title stays "The Orbital".
- The dev server (`make dev`, `orb-dev.encamy.com`) installs as **"Orbital Lite Dev"**, so both can sit on one phone. The `orbitalDevAppName()` plugin in `vite.config.ts` rewrites the manifest and the meta tag in dev only; builds keep the files as they are.
- No composer autofocus on phones: opening a channel in a mobile browser or the installed app leaves the input unfocused (as in the Android app), so the keyboard doesn't cover the channel.
- iOS fixes the Home Screen name when the app is added. A rename reaches existing installs only after users remove the app and add it again.
- **Install suggestion** (`InstallAppBanner.vue`, decided by `shouldSuggestInstall()` in `pwa.ts`):
  - **Shown:** in phone and tablet browser tabs (iOS, iPadOS, Android).
  - **Never shown:** on desktop, in the installed app, in Electron or the Android app, during a call, on `/download` or `/legal/*`, or while the update toast is up.
  - **iOS:** shows the "Share → Add to Home Screen" steps, because iOS has no install API.
  - **Android, Chrome, Edge:** show an **Install** button, which calls the captured `beforeinstallprompt`.
  - **"Not now":** hides it for 14 days (`localStorage` `orbital_pwa_install_dismissed_at`). After the install dialog closes, accepted or not, it is also hidden for 14 days.
- iPadOS reports itself as a Mac. `isIOS()` treats "Macintosh + touch points > 1" as iPad.

## Standalone polish

`initPwa()` runs before the app mounts:

- It adds the `pwa` class to `<html>` in standalone mode. `style.css` (`html.pwa`) then turns off overscroll and pull-to-refresh (a reload would drop a call), the tap highlight, and the long-press callout and text selection on UI chrome.
- On iOS only, it adds `maximum-scale=1` to the viewport. iOS zooms into any focused input under 16 px and never zooms back out; pinch-zoom still works. Android keeps the normal viewport.
- Safe areas: `#app` already pads itself with the insets (`viewport-fit=cover`), and the status bar style is `black-translucent`.

### Back gesture

Browsers have no back button API, so `useWebBack` (`src/composables/useWebBack.ts`, started by `useWebShell`) keeps one extra history entry while a back press has an in-app step to take: an overlay registered with `pushBackHandler`, an open drawer, or the room view (mobile layout only). A back press pops that entry and runs the same steps as the Android app (`useAppBack`). Without it, back in the installed app on Android closes the app.

- The entry is pushed through vue-router (`router.push({ path, force: true, state: { orbitalBack: true } })`), never with `history.pushState`, so the router's own history state stays consistent.
- When the last step closes through the UI (the header back arrow), the entry is popped again. If another route was pushed on top of it (e.g. `/admin`), it is left alone: it is a same-URL entry, and going back through it is harmless.
- Desktop browsers keep their normal history.

## Service worker

The worker is hand-written; there is no Workbox and no new package.

- **Build:** `generateBundle` in the Vite plugin turns the template into `/sw.js`. It replaces two placeholders:
  - `__SW_VERSION__` = `<appVersion>-<first 10 chars of the sha256 of the precache list>`;
  - `__PRECACHE__` = the entry chunks, their static imports and CSS, plus `/index.html`.

  `renderServiceWorker` throws if a placeholder is missing. Today the precache list is about 26 files (about 1.3 MB).
- **Caching:**
  - **Install:** precache into `orbital-shell-<version>`.
  - **Activate:** delete the other `orbital-shell-*` caches, then `clients.claim()`.
  - **Navigations:** network-first with a 4 s timeout. If that fails, the cached `/index.html` is served, and the app hydrates from the offline cache.
  - **Hashed assets:** cache-first, matching `^/assets/[^/]+-[A-Za-z0-9_-]{8,}\.(js|css|woff2?)$`. Lazy chunks are cached at runtime. `public/assets` (worlds, sounds) also lives under `/assets/` but isn't hashed, so the regex skips it.
  - **Never handled:** `/api`, `/ws`, `/_gallery`, non-GET requests, other origins. OAuth callbacks are navigations to `/api/...`, so `/api` must stay bypassed.
- **Updates:**
  - The page checks for a new worker every hour and whenever it becomes visible.
  - A waiting worker sets `updateAvailable`, which shows `WebUpdateToast` (never during a call) and an "Update available" row in Settings.
  - `applyUpdate()` posts `SKIP_WAITING` and reloads on `controllerchange`. It always runs on the user's click, because the reload ends a call.
- **Where it runs:**
  - Production browser builds register it.
  - In dev it's off. `VITE_PWA_DEV=true make dev` serves a push-only worker (no caching) for testing on an iPhone through `https://orb-dev.encamy.com`.
  - `make run-built` runs the real one behind nginx.
  - `vite.config.mobile.ts` drops the plugin (`WEB_ONLY_PLUGINS`), and Electron never registers the worker.
- **nginx:** `/sw.js` must be served with `Cache-Control: no-cache`. Otherwise it would match the 30-day immutable `*.js` rule, and clients would keep the old worker for a month.

## Web Push

### Why hand-written

`webpush-go` is unmaintained (no release in over 2 years) and has the doubled-`mailto:` subject bug ([webpush-go#81](https://github.com/SherClockHolmes/webpush-go/issues/81)). Apple rejects that malformed subject but may still answer 201. The implementation instead uses Go's standard library (`crypto/ecdh`, `crypto/hkdf`, `crypto/ecdsa`, AES-GCM) plus `golang-jwt/jwt/v5`, which was already a dependency.

- **Encryption** (`webpush/encrypt.go`): RFC 8291 `aes128gcm`, sent as a single record (`rs` = 4096). `MaxPayload` is 3993 bytes. A test checks the RFC 8291 §5 example byte-for-byte.
- **VAPID** (`webpush/vapid.go`): RFC 8292 ES256 JWT.
  - Claims: `aud` = endpoint origin, `exp` = 12 h, `sub` sent exactly as configured.
  - Tokens are cached per audience and renewed 1 h before expiry.
  - Header: `Authorization: vapid t=<jwt>, k=<public key>`.
- **Sending** (`webpush/sender.go`): sets `TTL` (24 h), `Urgency` (`high` for mentions) and `Topic` (built from the channel tag, base64url, at most 32 chars; it replaces an undelivered push for the same channel).
  - Replies: 2xx = OK; 404/410 = subscription gone, so the device row is deleted; any other status is an error that includes the reply body (Apple sends a reason such as `BadJwtToken`).
  - Transport errors have the endpoint URL stripped.

### Security: endpoint allowlist

The browser chooses the push endpoint, and the server then sends a POST to it. To prevent server-side request forgery, `webpush.AllowedEndpoint` accepts only:

- `https` URLs;
- with no port and no userinfo;
- on `fcm.googleapis.com`, `android.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com` or `*.notify.windows.com`.

The HTTP client never follows redirects. If a new browser uses another push service, add its host to the list; never loosen the check.

### Keys and config

- VAPID keys are generated on first start and stored in `app_settings` (`webpush_vapid_public`, `webpush_vapid_private`). **Replacing them invalidates every browser subscription.**
- The VAPID subject comes from `WEBPUSH_SUBJECT` (`mailto:` or `https://` URL), falling back to `EXTERNAL_URL` when that starts with `https`. With neither set, Web Push is off and the server logs why.
- `/api/config` returns `web_push_key` (the public key, empty when push is off). The frontend keeps it in `configStore.webPushKey`.

### Storage and API

- `push_devices` rows for browsers:
  - platform `web`, format `webpush`;
  - token = endpoint;
  - keys in `web_p256dh` / `web_auth` (migration 68).
- `POST /api/push/devices` with `keys.p256dh` / `keys.auth`. The handler refuses a mismatched platform/format combination, missing or invalid keys, and endpoints outside the allowlist (400).
- Sign-out, ending a session and account deletion drop the rows, the same as for FCM devices.

### What a browser receives

- **Only pushes that show a notification.** Browsers revoke subscriptions that receive silent pushes, so web devices never get the data-only pushes (`messaging` format, `text_read`) that the Android app uses. They get the "notification" behaviour: a preview, then a 60 s cooldown summed up as "N new messages", with the sender avatar as the icon.
- The service worker's `push` handler calls `showNotification`. It sets `renotify` for mentions and uses the badge `/icons/badge-96.png`.
- **Tapping a notification** focuses an open window and posts `push-open {room_id, message_id}` to it. With no open window, it opens `/?open_room=…&open_message=…`. `useWebShell` handles both, strips the query, and waits for sign-in before opening the channel.
- The same rule as Android decides when a push is sent: none of the user's sessions is active, and the user isn't in a call with the mic open.
- Opening a channel, or returning to the page, closes that channel's notifications (`closeNotifications`, tags `<roomId>` and `mention:<roomId>`). The app badge shows the number of unread channels.

### Client flow (`webPush.ts`)

- **Status:** `webPushStatus` is one of `unsupported | install | unavailable | denied | off | on`. `install` means iOS outside the Home Screen app, where iOS doesn't allow push.
- **`enableWebPush(key)`:** must run from a click, because iOS only shows the permission prompt for a click inside the installed app. It requests permission, subscribes with `userVisibleOnly`, then registers the device.
- **`syncWebPush`:** runs on startup and sign-in and never prompts. It re-registers an existing subscription, and resubscribes when the server key changed.
- **Logout and account deletion:** call `unregisterWebPush()`, capped at 3 s.

## Privacy Policy

The Privacy Policy lists the browser push services (Apple, Google, Mozilla, Microsoft) and notes that the content is encrypted for the browser (`lastUpdated` 11 December 2026). Keep it true if the push content or the list of push services changes.

## Testing

- **Unit tests:**
  - Go: `service/push/webpush/webpush_test.go` (the RFC example, encryption round trip, VAPID, client, allowlist); `service/push/push_test.go` (routing, `WebPushSender`); `handlers/pushhandler_test.go`.
  - Vitest: `services/pwa.test.ts`, `services/webPush.test.ts`, `services/swBuild.test.ts`.
- **Manual, desktop:** run `make run-built` and open Chrome DevTools → Application. The manifest should be valid, the service worker activated, and an offline reload should start the app. `curl -I /sw.js` should show `no-cache`.
- **Dev test button:** in dev builds (`import.meta.env.DEV`), Settings → App & notifications shows "Send test notification" while notifications are on. It calls `POST /api/push/test`, a route registered only when the backend runs in development mode. The route sends a test push to every browser subscription of the caller, right away and without the active-session rule, and lists each push service's answer ("this device" marks the current subscription). An `accepted` from Apple still isn't proof (see below).
- **No push arrives? Check, in order:**
  1. The backend log shows `Web push notifications enabled`, and `/api/config` returns a non-empty `web_push_key`. `WEBPUSH_SUBJECT` can stay unset when `EXTERNAL_URL` is `https`.
  2. In dev, the worker runs only with `VITE_PWA_DEV=true make dev` (or `VITE_PWA_DEV=true` in `.env`). Without it Settings says push is off on this dev server. On Android, open `chrome://inspect` on the desktop and look at the tunnel origin → Application → Service workers: the worker should be running, and its "Push" button fires a local push event.
  3. The toggle says notifications are on, and `push_devices` has a `platform = 'web'` row (on Android the endpoint is `https://fcm.googleapis.com/...`).
  4. **No other session of the same user is active** (a desktop tab, the desktop app): an active session holds back every push by design. In development the backend logs `[Push] Skipped push to …` for each held-back push.
  5. Android allows notifications for Chrome and for the installed app.
- **Manual, iPhone** (the only proof push works, since Apple can answer 201 to a push it rejected):
  1. Set `WEBPUSH_SUBJECT=https://orb-dev.encamy.com`, run `VITE_PWA_DEV=true make dev`, and open the tunnel in Safari.
  2. Add the app to the Home Screen, open it, and turn notifications on in Settings.
  3. Close the app and send a message from another account.
  4. A notification should arrive, and tapping it should open the channel.

## Not done / ideas

- **Automated check:** a Playwright test against `make run-built` for the manifest, the service worker and offline start.
