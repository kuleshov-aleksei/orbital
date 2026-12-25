# Text channels: developer notes

Implementation traps for text channels, direct messages and everything built on them. The design spec, with every decision and limit, is [CHAT_SYSTEM.md](CHAT_SYSTEM.md); this file is the short list of things that are easy to get wrong. The invariants that must never be broken are also listed in `AGENTS.md` ("Area guides").

Text channels are rooms with `type: "text"`; their messages live **only in Meilisearch** (`backend/internal/service/chatstore/`), never in SQLite. The in-call chat (`ChatService`, `send_message`) is a separate, ephemeral feature.

## Message actions

- Everything that creates, changes or removes a message goes through `backend/internal/service/chatactions`, for people and bots alike: send (with nonces and slash commands), edit, delete, react, vote, pin, community settings, uploads, due reminders and polls. It checks visibility, permission and rate limit, stores the change and runs what follows (viewers, pings, pushes, bot events, previews). Never call a changing `chatstore` method from a handler.
- The WebSocket handlers (`websocket/textchat_messages.go`), the Bot API and the upload endpoint only decode input and translate errors. The hub shows the results (`websocket/textchat_delivery.go`, the `Delivery` interface).
- Test rules against the module (`chatactions_test.go`, no Hub needed); add a new action to its permission table. Tests in `websocket` are for payloads and live co-editing.
- A nil `*chatactions.Actions` means text channels are disabled.

## Local services

- Meilisearch: `make meili-up` (the backend's development defaults point at it).
- S3 for attachments: `make garage-up` (dev Garage; single-node mode creates the dev key and bucket). Production uses an external Garage.
- Immich ML for search by image contents: `make ml-up`.

## Attachments (spec §7.12)

- Files live in S3. Ownership, sizes, protection and the per-user quota live in SQLite `chat_attachments`, not in the message document.
- Every removal (quota, owner, moderator, message/channel delete) goes through one removal path, and the S3 deletes happen in a background janitor.
- The API is Bearer-only, so `<img>`/`<video>`/`<audio>` get presigned URLs from `POST /api/attachments/urls` via `services/attachments/urls.ts` (`useAttachmentUrl`); never point an element at an `/api/...` URL.

## Data saver

- Settings → Data usage → Data saver (`appSettings.dataSaver`: `off` / `cellular` / `always`). When it applies, image attachments, videos, GIFs and link preview images show `components/textchat/MediaHoldCover.vue` and fetch nothing (not even the presigned URL) until tapped.
- Use `useMediaHold()` from `composables/useDataSaver.ts` in any new chat media that loads by itself. Pass the media cache key when there is one: a file already on the device loads without a tap. Once loaded, media stays loaded if data saver turns on later.
- "On mobile data" reads `navigator.connection.type` (Chrome Android, Android WebView). Desktop browsers and Electron don't report it, so there it never holds anything back.

## Search by image contents (spec §7.13)

- Uses an existing **Immich ML** service (`backend/internal/service/immichml`, `CHAT_ML_URL`), not our own ML code.
- Its `/predict` API is Immich-internal: keep the dev image tag in step with production and run `ML_TEST_URL=http://127.0.0.1:3003 go test -tags integration -run ImmichML ./internal/service/immichml/` before bumping it.
- Once the `image` embedder exists, Meilisearch rejects any document without `_vectors.image`, so whole-document writes must go through `Meili.Add` (which sets `null`).

## WebSocket events

Text channel WS events (`text_*`) go to the global socket only; listen with `wsService.onGlobal`.

## Direct messages (spec §7.21)

- DMs are rooms of `type: "dm"` whose permissions come from membership (`DirectMessageService`), never from roles or overwrites.
- **Only the two members may ever read one, Administrator included.** The DM branch in `PermissionService` must stay ahead of `permissions.Compute`, which gives Administrator every bit.
- Use `room.HasChat()` (text or dm) for chat paths and keep DMs out of anything that lists channels.
- Any new admin view that shows message or attachment details must redact DMs.
- On the client, DM rooms are not in `roomStore.rooms`: `textChatStore.chatRooms` merges them in.

## Community posts (spec §7.19)

- Edited only through the live co-editing session (`text_collab_*`, `websocket/textchat_collab.go`, `composables/useCollabEdit.ts`); a plain `text_message_edit` is refused while a session is open.
- The hub relays Yjs updates as opaque base64 and never parses them, so the text is stored only through a client's `text_collab_commit`.
- Edit rights come from `chatactions.CanEdit` (author, granted user or role, plus `SendMessages`); only the author changes grants.
- Client logic lives in `services/collab/session.ts` (`CollabSession`, tested in node against a fake hub mirroring the Go rules): change both together.
- Never merge a Yjs document into a session other than the one it came from (`session_id`); it duplicates the text.

## Ephemeral replies (spec §7.20)

"Only visible to you" replies are client-only: the hub sends `text_ephemeral` to the sending socket and stores nothing. Never write one to Meilisearch, SQLite or the offline cache, and never broadcast it. Refused commands still answer with `text_error` (older OTA clients need it); the client turns that into an ephemeral.

## Polls (spec §7.18)

Polls are per-viewer: results stay hidden until the viewer voted, and anonymous polls never send voter ids. Send poll messages with `PublicFor(viewerID)` / `Hub.broadcastMessageEvent`, never a shared `Public()` payload.

## Link previews (spec §7.15)

- Made on the backend (`service/linkpreview`), never in the client.
- The fetcher refuses private addresses after DNS resolution, so a preview of a `localhost`/LAN link in dev is *expected* to be missing; tests use `NewFetcher(true)`.
- Images are proxied through S3 and served by `GET /api/embeds/{id}/image`.

## Outbound proxy

- The server's calls to the internet can go through a proxy the superadmin sets in the console, Network (`internal/service/outbound`, stored in `app_settings`, not env).
- New outbound HTTP clients that reach arbitrary internet hosts should use `outbound.Proxy.Func()` as their transport's `Proxy` (env `HTTP(S)_PROXY` is deliberately ignored).
- The dev machine reaches some sites (e.g. YouTube) only through a local proxy, so a direct fetch can fail where curl works; `E2E_PROXY_URL=http://127.0.0.1:1081 make e2e-textchat` checks a preview through it.

## Slash commands (spec §7.16)

- `/random`, `/vrandom`, `/d20`, `/remindme` run on the server (`service/chatcmd`); the result is the message's `command` field and is never recomputed on the client.
- Fired reminders are sent by the pseudo-user `system` (`chatstore.SystemSenderID`, frontend `SYSTEM_SENDER_ID`): code that resolves a `sender_id` to a user must tolerate it.
- `/remindme` reads wall-clock times (`10:00`, `19.11 14:00`) in the sender's IANA zone, which the client sends as `tz`; the backend resolves it with `time.LoadLocation`, so `time/tzdata` is embedded (`cmd/server/main.go`, `service/chatcmd`). The alpine runtime image has no `/usr/share/zoneinfo`, and without the embed every zone silently degraded to UTC.

## Testing

- Tests that need Meilisearch or Garage use the `integration` build tag and run with `make test-integration` (starts both; the S3 test reads `GARAGE_DEFAULT_*` from `.env` and skips without it). PR CI runs only `go test ./...` (unit tests).
- `make e2e-textchat` runs a live REST/WebSocket check (`scripts/e2e-textchat.mjs`) against a throwaway backend with its own database and index, then cleans up. It includes an attachment pass against the dev Garage (skipped when `GARAGE_DEFAULT_*` is missing from `.env`). Run it after changes to `chatstore`, `websocket/textchat.go` or the text chat handlers.
- `CHAT_ML_URL=http://127.0.0.1:3003 make e2e-textchat` (after `make ml-up`) adds the search-by-image-contents pass (image found by meaning).
- The browser side is covered by `frontend/tests/e2e/text-attachments.spec.ts` (Playwright; skips unless Meilisearch and Garage are up; its backend uses the `text_messages_playwright` index).
