# Android app (Capacitor): developer notes

The Android app wraps the same frontend in a Capacitor WebView. Any change under `mobile/android/`, `frontend/capacitor.config.ts` or to a `@capacitor/*` package needs an `"android"` bump in `shell-api.json` (see `AGENTS.md`). The invariants are also listed in `AGENTS.md` ("Area guides").

## Project layout and build

- Config lives in `frontend/` (Capacitor resolves plugins from `frontend/node_modules`): `capacitor.config.ts` and `vite.config.mobile.ts`. The native project is `mobile/android`, the web bundle `mobile/dist` (both generated; `mobile/android/app/src/main/assets/public` is gitignored).
- Build with `make build-android` / `make dev-android`, never `npx cap` + `vite build` by hand. Building the APK needs a JDK and the Android SDK (`ANDROID_HOME`).
- **Cordova is off**: we use no Cordova plugins, so since Capacitor 9 the CLI doesn't generate the `capacitor-cordova-android-plugins` module. Don't re-add it to `settings.gradle` / `app/build.gradle` when merging a new Capacitor template; it fails with "unknown property `cdvPluginPostBuildExtras`".
- Gradle support lags behind new JDK releases, so `make build-android` uses `ANDROID_JAVA_HOME` (default `/usr/lib/jvm/java-25-openjdk`, the same JDK 25 as CI; bump it together with the `eclipse-temurin` image in `docker/Dockerfile.android`), not the system Java.
- Android Gradle Plugin (AGP) upgrades: the SDK build-tools version is the AGP default, installed explicitly in `docker/Dockerfile.android` (`sdkmanager --install "build-tools;X"`). Bump it with AGP, or CI fails with "Failed to install ... build-tools". Locally `/opt/android-sdk` is root-owned, so install it with `sudo sdkmanager`. AGP 9 also turned `resValues` off by default (the app name uses `resValue`, see `buildFeatures` in `app/build.gradle`) and rejects `proguard-android.txt`.

## Origins and URLs

- The WebView origin is `https://localhost`. The backend always allows it (and Electron's `orbital://app`) through `config.IsAppOrigin`; don't add it to `cors_origins`.
- Relative `/api` URLs don't work in the app: the mobile build bakes in `__BACKEND_URL__` / `__BACKEND_WS_URL__` like Electron does. Conversely, bundled static files (`/assets/...`, `public/`) must stay relative: never pass them through `resolveUrl()`, which prefixes the backend URL.

## Platform code

- Platform checks go through `frontend/src/services/platform.ts` (`isCapacitor`, `isNative`, `openExternal`, `notifyAttention`), not new `isElectron()` branches. The Android app always uses the mobile layout (`stores/app.ts` `setMobile`).
- Edge-to-edge: `#app` pads itself with the safe-area insets (`style.css`); `position: fixed` elements escape that padding and need `.safe-area-pad` / `.safe-top-4`.
- **Capacitor plugin objects are thenable proxies**: `registerPlugin(...)` results and plugin exports like `PushNotifications` forward *every* property to native code, `then` included. Never `await` one or return it from an `async` function (the promise hangs forever with `"X.then()" is not implemented on android`). Return the module and destructure instead: `const { PushNotifications } = await import("@capacitor/push-notifications")`.

## OAuth

OAuth on Android goes through a deep link (`orbital://auth/callback`, `orbital-dev://` for the dev build) carrying a one-time code that the app redeems at `POST /api/auth/exchange` with its PKCE verifier (`services/oauthApp.ts`).

- The provider redirect URI is `DISCORD_ANDROID_REDIRECT_URL` / `GOOGLE_ANDROID_REDIRECT_URL`, falling back to the `*_ELECTRON_REDIRECT_URL` ones.
- In dev the Electron ones point at `localhost:3000`, which the phone can't reach: set the Android ones to the dev tunnel (`https://orb-dev.encamy.com/api/auth/{provider}/electron/callback`) and register them with the provider (Google allows plain `http://` only for localhost).
- The scheme lives in three places that must match: `OAuthClient.AppCallbackURL` (backend), `oauthScheme` in `app/build.gradle`, and the `.dev` app-id check in `oauthApp.ts`.
- All OAuth flows (web, Electron, Android) with sequence diagrams: [docs/OAUTH.md](../OAUTH.md).

## Testing against this machine

`make build-android-dev` builds a separate "Orbital Dev" app (`app.orbital.dev`) that talks to `$(ANDROID_DEV_SCHEMA)://$(ANDROID_DEV_HOST)`, by default the dev tunnel `https://orb-dev.encamy.com`.

- For plain HTTP over the Headscale IP use `ANDROID_DEV_SCHEMA=http ANDROID_DEV_HOST=100.111.0.8:8080`.
- Plain HTTP needs the page itself on `http://localhost` (`androidScheme` switches automatically when the backend URL is `http://`; `allowMixedContent` does NOT work, current WebViews still block mixed WebSockets and images) and cleartext in `app/src/debug/AndroidManifest.xml`.
- The backend hands URLs to clients verbatim, so `.env` needs `LIVEKIT_URL=ws://<host>:7880`, `CHAT_MEDIA_S3_PUBLIC_ENDPOINT=http://<host>:3900` and `GARAGE_S3_BIND=0.0.0.0` (see `.env.example`).

## Gallery dock (attachments)

- On Android ➕ opens `ComposerGalleryDock.vue` (`composerPanel: "gallery"`) instead of the ➕ menu when the shell has the local `MediaPicker` plugin (`MediaPickerPlugin.java`, `gallery` in `services/platform.ts`; feature-detected, older shells keep the file input).
- The item list comes over the bridge, but thumbnails and files load from `/_gallery/<MediaStore id>/(thumb|file)` (`GalleryServer.java`, hooked into `MediaCacheWebViewClient`), never as base64. HEIC/HEIF are re-encoded as JPEG there, and only types the chat accepts are listed.
- A tap on a photo tile opens it full screen (`MobileImagePreview.vue`, crop there, applied before upload); the corner circle picks it, videos are picked directly.
- Permissions are asked only on a press ("Allow access"); the camera tile (photo only, `ACTION_IMAGE_CAPTURE`, needs the `<queries>` entry) only on a tap; shots live in `cache/camera` until read.

## Push notifications (text messages, FCM)

Spec: `docs/specs/CHAT_SYSTEM.md` §7.4. Web Push for browsers is in [docs/PWA.md](../PWA.md).

- Client: `frontend/src/services/push.ts` (listeners + register, wired in `useNativeShell`; logout unregisters in `stores/user.ts`). Backend: `service/push` + `POST/DELETE /api/push/devices`, fan-out in `pushMessage` (`websocket/textchat_push.go`): every message in a channel that isn't muted.
- Devices have a push format (`push_devices.format`):
  - `messaging` (Android shell API ≥ 9) gets a data-only push per message, and `ConversationMessagingService.java` draws one conversation notification per channel (`MessagingStyle`). It replaces the plugin's `MessagingService` via `tools:node="remove"`, so no other `MESSAGING_EVENT` service may be added. Reading a channel sends a data-only `text_read` that removes it.
  - `notification` (older APKs) gets mentions at once and other messages as one preview, then a 60 s cooldown summed up as "N new messages".
- A data-only push must not set Title/Body: FCM would draw it and skip the service.
- Push text is plain: custom emoji are dropped (`chatstore.PlainText`), a system notification can't show their images.
- Sent pictures do show: the push carries `image`, a presigned (15 min) thumbnail URL of the message's first image that isn't a spoiler (`Hub.pushImage`), drawn by `PushImages.java` (conversation line), FCM `ImageURL` (older APKs) and the service worker's `image`.
- **When a push goes out**: only when none of the user's sessions is active (visible and used in the last 10 minutes, focus ignored; `client_state` WS message, `websocket/presence.go`), and the user is not in a call with the mic unmuted and not deafened (voice never reaches the backend, so the mute state stands in for "talking"; `userInOpenMicCall`).
- The same state drives the "Away" presence: `user_status {user_id, status}` broadcasts and `status: "away"` in `online_users` (frontend `usersStore.setUserAway`).
- Needs `mobile/android/app/google-services.json` (gitignored; covers `app.orbital` and `app.orbital.dev`; CI gets it from the `GOOGLE_SERVICES_JSON` secret as a BuildKit secret) and on the backend a service account key via `FCM_CREDENTIALS_FILE` (never in the repo or CI).
- The channel ids `mentions` and `messages` must match in `push.ts` and `push.AndroidChannelID` / `push.MessagesChannelID`; `mentions` is also the default in `AndroidManifest.xml`.

## App updates

The app never downloads/installs updates itself; it offers the APK link (`android_url` from `/api/releases/latest`) in the system browser. A superadmin-set minimum version (superadmin console → App versions) blocks older apps: `X-Orbital-Client` header → 426, WS `?client=` → close 4426. Any new raw `fetch` to `/api` from the app should send the header (`services/appVersion.ts`). Details: [ANDROID_UPDATES.md](../notes/ANDROID_UPDATES.md).

## Release APK

- Built in CI by `docker/Dockerfile.android` in the same job as Electron (`.github/workflows/build-electron.yml`), then uploaded to S3 as `Orbital-<version>.apk` (GitHub releases carry no artifacts; see `docs/notes/MIGRATION_TO_S3.md`).
- `versionCode` is derived from the tag (`major*1000000 + minor*1000 + patch`) and passed with `-PversionCode`/`-PversionName`.
- Signing reads `ORBITAL_KEYSTORE_FILE` / `ORBITAL_KEYSTORE_PASSWORD` / `ORBITAL_KEY_ALIAS` (`app/build.gradle`; unset → unsigned, so local debug builds are unaffected); CI feeds them from the `ANDROID_KEYSTORE_*` / `ANDROID_KEY_ALIAS` secrets as BuildKit secrets, never build args.
- **Never replace the keystore**: installed apps refuse updates signed with a different key. Creating the key and the secrets: [ANDROID_SIGNING.md](../notes/ANDROID_SIGNING.md).
