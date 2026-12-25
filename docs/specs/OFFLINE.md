# Offline behaviour (unreliable networks)

The Android app runs on flaky mobile data, so the client must never assume the server answers. This applies to every platform. The invariants are also listed in `AGENTS.md` ("Area guides").

## Reachability

`stores/connection.ts` (`status: connecting | online | offline`) is fed by `apiRequest` (any HTTP response means online; a network error or timeout means offline) and by the global socket. It drives `ConnectionStatusPill` and the sidebar status line. Check `connectionStore.isOnline` before network-only actions (uploads), never `navigator.onLine`.

## Timeouts

`apiRequest` aborts after 15 s (multipart uploads are exempt), WebSocket handshakes after 10 s, a LiveKit join after 25 s, and a room switch after 20 s. A new await on the network inside a flow that shows an overlay or spinner needs a deadline too. A hung promise in such a flow is what froze the room buttons.

## Offline cache

`services/offlineCache.ts` (IndexedDB, keys scoped to the signed-in user, cleared on logout) holds:

- rooms, categories, users, permissions, unread badges;
- badge definitions and who holds which badge (`badgesStore.snapshot`);
- every custom emoji resolved so far (`customEmojisStore.snapshot`; without it offline text shows `:shortcode:`);
- the newest 50 messages per opened channel;
- the message outbox.

Rules:

- Hydrate from it before the network loads, and never overwrite fresh server data with it (`roomStore.roomsFromServer`).
- Don't add new `localStorage` keys for server data. The server config is the exception: it is cached in `localStorage` (`orbital_config_cache`) because `main.ts` needs it before Pinia hydration.
- In Electron and the Android app, custom emoji and badge images load through the on-device media cache (`emojiMediaKey` variants `_emoji`/`_emojistill`, `badgeMediaKey` variant `_badge`). The native `KEY_PATTERN`s must accept them: a new variant is a shell change (see `AGENTS.md`, `shell-api.json`).

## Outbox

Text messages are always written to the outbox first, then sent; offline they show as `queued` and are flushed on reconnect (`textChatStore.flushOutbox`). **Every send must carry a client `nonce`**: the backend dedupes resends per (user, nonce) (`service/chatactions/nonce.go`), answering a duplicate with the original message, so an outbox resend after a lost echo never duplicates.

## Voice failures

Voice failures set `connectionFailed` (Retry/Leave banner, mirrored as `callStore.voiceConnectionFailed`). Clicking the active room again retries. Never cover the sidebar with a full-screen overlay while waiting on the network.

## Testing

Browser coverage: `frontend/tests/e2e/offline.spec.ts` simulates an unreachable server with `page.route` + `page.routeWebSocket`. Use those, not `context.setOffline`, which also blocks the dev server and doesn't drop open sockets.
