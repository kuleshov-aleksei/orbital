# Bots

Related: [CHAT_SYSTEM.md](CHAT_SYSTEM.md) (messages, slash commands, polls, ephemerals), [../PERMISSIONS.md](../PERMISSIONS.md) (RBAC), [ACCOUNTS.md](ACCOUNTS.md) (account deletion, legal documents). Public developer docs: `backend/internal/botapi/devdocs/`, served at `/api/bot/v1/docs/` (§12).

## 1. Overview

Bots are programs run outside the server that act in it through the Bot API:

- A bot belongs to one user (its **owner**), who creates it in the **developer portal**. The **superadmin** approves it before it can connect.
- A bot is shown like a user in the member list, with a **BOT** badge. It is online while its gateway connection is open.
- A bot receives **direct pings only**, never all messages: an `@mention` of it or of its role, a reply to its message with reply-ping on, or a message in a DM with it.
- A bot answers with plain text, **message components** (layout, buttons, text inputs, media galleries), **polls** and **ephemeral** replies.
- A bot registers **slash commands** with typed options. They disappear when the bot has been away for 12 h, or is suspended or deleted.
- A bot can manage roles and rooms within its permissions, and can receive voice, member and room events.
- A bot can join a voice room and stream audio, or video shown as a screen share, through LiveKit, and hear the room only with `listen_voice` (§7.9). Voice permissions never come from `@everyone`.

The API has two halves: a WebSocket **gateway** for events (server → bot) and a versioned **REST** API for actions (bot → server), both JSON with snake_case fields. Events are not stored: a bot that is offline misses them, and reconnecting gives a fresh `ready` snapshot.

## 2. Gateway

`GET /api/bot/v1/gateway?v=1` (WebSocket upgrade), served by `botapi.Gateway`, separate from the user hub (`backend/internal/websocket/hub.go`).

### 2.1 Frames

Every frame is one JSON text frame, at most 16 KiB:

```jsonc
{ "op": "dispatch", "t": "message_create", "s": 42, "d": { /* event */ } }
```

`s` counts the dispatches on this connection from 1. It helps bots log and order events; it can't be used to resume.

| op | Direction | Payload | Meaning |
|---|---|---|---|
| `hello` | server → bot | `{heartbeat_interval_ms, api_version}` | First frame after the upgrade |
| `identify` | bot → server | `{token?, intents: [], client?: {name, version}}` | Within 10 s. `token` is needed only when the upgrade had no `Authorization` header |
| `ready` | server → bot | `{session_id, bot_user, server: {rooms, roles}, commands, granted_intents, warnings: []}` | Auth succeeded; a snapshot of what the bot can see |
| `heartbeat` | bot → server | `{}` | Every `heartbeat_interval_ms` (also allowed before identify) |
| `heartbeat_ack` | server → bot | `{}` | Reply to a heartbeat. Two and a half intervals without a heartbeat close the connection |
| `dispatch` | server → bot | `{t, s, d}` | An event (§2.4) |
| `reconnect` | server → bot | `{reason}` | The bot should reconnect |

### 2.2 Authentication

The token goes in `Authorization: Bot <token>` on the upgrade request, or in `identify.token` for WebSocket clients that can't set headers. REST uses the same header.

**One connection per bot.** A new connection wins; the old one is closed with `4005`.

### 2.3 Close codes

Part of the stable contract.

| Code | Name | Meaning |
|---|---|---|
| 4000 | `unknown_error` | Reconnect with backoff |
| 4001 | `auth_failed` | Bad or missing token. Don't retry |
| 4002 | `not_approved` | Pending or rejected review. Don't retry |
| 4003 | `suspended` | Suspended by the superadmin. Don't retry |
| 4004 | `invalid_intents` | Unknown intent, or an intent that was not approved |
| 4005 | `already_connected` | Another connection of this bot took over |
| 4006 | `identify_timeout` | No `identify` within 10 s |
| 4007 | `heartbeat_timeout` | Two and a half intervals without a heartbeat |
| 4008 | `rate_limited` | More than one `identify` per 5 s |
| 4010 | `unsupported_version` | The requested API version is not served |
| 4011 | `token_regenerated` | The owner made a new token, or the bot moved to a new owner. Don't retry with the old one |
| 4012 | `deleted` | The bot was deleted |

### 2.4 Intents and events

Bots choose event families (**intents**) in `identify`. Every requested intent must be approved for the bot, or the connection closes with `4004`; `ready.granted_intents` lists them. A new event family always comes with a new intent, so a bot never receives an event type it didn't ask for.

| Intent | Events |
|---|---|
| `pings` | `message_create` (direct pings only), `message_update`, `message_delete` |
| `interactions` | `interaction_create` (slash commands, button clicks, modal submits) |
| `voice_states` | `voice_state_update {user_id, room_id, prev_room_id}`: a join has `room_id` (and `prev_room_id` null), a leave has `room_id` null and `prev_room_id`. A move between rooms arrives as a leave, then a join |
| `members` | `member_add`, `member_update` (name, avatar, roles): `{user: {id, name, avatar_url, is_bot}, role_ids}`; `member_remove {user_id}` (account deleted). Pending and rejected bots are not members |
| `rooms` | `room_create`, `room_update`, `room_delete`, each with the `Room` (`{id, name, type, category_id, position, max_users?, permissions}`). Per bot: a room it can no longer view gets `room_delete`, one it can now view `room_create`, a change of its permissions in a room `room_update`. Direct messages never produce room events |

`bot_permissions_update {permissions, intents}` is always sent, whatever the intents.

- `message_create` carries `ping_reason`: `mention`, `role`, `reply` or `dm` (the first that applies, in that order).
- `message_update` (the text was edited; for a live co-edited post once, when the last editor leaves) and `message_delete {id, room_id}` are sent only for messages the bot wrote, or received as a ping **on the current connection** (the gateway remembers the latest 2000 per connection; nothing survives a reconnect). A change that could not be saved is taken back with the same events: `message_delete` for a lost message, `message_update` with the stored state otherwise.
- Messages use the API's own `Message` type: `{id, room_id, author: {id, name, avatar_url, is_bot}, content, created_at_ts, edited_at_ts, reply_to_id, mention_user_ids, mention_role_ids, attachments, reactions: [{emoji, count, me}], poll?, pinned, interaction?, components?}`, times in Unix ms. A poll is the bot's own view (results once it voted or the poll closed).
- **Live access changes:** when the superadmin takes an intent away, the connection stops getting its events at once (`bot_permissions_update` carries the new list). A newly approved intent needs a reconnect, since `identify` picks the intents.
- **Sources:** message events come from the message actions module (`chatactions.BotEvents`), voice and room events from `service.RoomObserver` (`RoomService.SetObserver`), member events from `UserRepository.SetOnChange` and permission changes. The gateway diffs rooms per connection and members once (`botapi/server_events.go`), so every path that changes them (user API, bot API, category deletion, timeouts, kicks) is covered.
- **Every event is filtered per bot through `PermissionService`**: the bot needs `ViewRoom` on the event's room, as a user would. Events from DMs reach only a bot that is a member.

## 3. REST API

Base path `/api/bot/v1`. The API has its **own types** (`botapi/types.go`, `rest.go`, `interactions.go`, `manage.go`) and never serializes internal model structs, so internal changes can't change the bot contract. Handlers are thin and call the same services as the user paths.

| Area | Endpoints |
|---|---|
| Self | `GET /me`, `PATCH /me {custom_status?, custom_status_emoji?}` (same rules as a member's custom status, `UsersHandler.SetCustomStatus`; a missing field stays, `""` clears; members see it live) |
| Messages | `POST /rooms/{id}/messages {content, reply_to_id?, reply_ping?, components?, poll?, upload_ids?, spoiler_ids?}`, `GET /messages/{id}` (only messages it may read), `PATCH /messages/{id} {content?, components?}` (own), `DELETE /messages/{id}`, `PUT` / `DELETE /messages/{id}/reactions/{emoji}` |
| Attachments | `POST /rooms/{id}/attachments` |
| Interactions | `POST /interactions/{id}/{token}/callback`; `POST /interactions/{token}/followups`, `PATCH` / `DELETE /interactions/{token}/followups/{message_id}` |
| Commands | `PUT /commands` (replace the whole set; idempotent), `GET /commands` |
| Polls | `POST /rooms/{id}/messages {poll}`; `POST /messages/{id}/poll/close` |
| Roles | `GET /roles`, `POST /roles {name, color?, permissions?, deny_permissions?}`, `PATCH /roles/{id}` (same fields, each optional), `DELETE /roles/{id}` |
| Members | `GET /members` (needs the approved `members` intent, else `403 missing_intent`), `GET /members/{user_id}` → `{user, role_ids}`, `PUT` / `DELETE /members/{user_id}/roles/{role_id}` (idempotent, `204`) |
| Rooms | `GET /categories`, `GET /rooms`, `GET /rooms/{id}`, `POST /rooms {name, type: voice\|text, category_id?, max_users?}`, `PATCH /rooms/{id} {name?, category_id?, max_users?}`, `DELETE /rooms/{id}`; `GET /rooms/{id}/overwrites`, `PUT /rooms/{id}/overwrites/{role\|user}/{subject_id} {allow, deny}`, `DELETE` the same path |
| DMs | `POST /dms {user_id}` → `{room_id, created}` (same rules as `POST /api/dms`) |
| Users, voice | `GET /users/{id}`, `GET /rooms/{id}/voice-states` |
| Docs | `GET /docs`, `GET /docs/{file}` (public, no token; §12) |

Conventions:

- **Errors:** `{code, message, errors?: {field: reason}, retry_after_ms?}` with the HTTP status (`400`, `401`, `403`, `404`, `409`, `413`, `429`, `503`).
- **Idempotency:** `POST`s accept `Idempotency-Key` (≤ 64 characters). The same key on the same method and path within 24 h returns the first answer again, with `Idempotent-Replayed: true`, like the message `nonce` (`service/chatactions/nonce.go`). `5xx` and `429` answers are not kept (the retry runs anew); a retry while the first request still runs gets `409 {code: "idempotency_key_in_use"}`. Keys are kept in memory: a restart forgets them.
- **Reactions:** `PUT` adds and `DELETE` removes; both are idempotent. The emoji is URL-encoded in the path (a unicode emoji or `custom:<id>`).
- **Uploads:** `POST /rooms/{id}/attachments` takes `multipart/form-data` with a `file` field and answers `{upload_id, attachment}`; send the id in `upload_ids` of a message in the same channel. Needs `send_messages` and `attach_files`. A bot's attachment quota is a user's.
- Bots don't run the built-in slash commands: a message starting with `/` is posted as it is.
- **Rate limits:** a per-bot global bucket (50 requests / s) plus the per-channel send limit (5 per 5 s, shared by messages, command invocations and clicks, as for users). Responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`; a `429` body is `{code: "rate_limited", retry_after_ms}` with `Retry-After`. Uses `backend/internal/ratelimit`.
- Message content, polls and attachments follow the user rules in [CHAT_SYSTEM.md](CHAT_SYSTEM.md) (2000 characters, `NormalizePoll`, quotas).

## 4. Compatibility rules

1. **The major version is in the path** (`/api/bot/v1`); the gateway reports it in `hello.api_version`.
2. Within a major version, changes are **additive only**: new optional request fields, new response fields, new events (behind a new intent), new enum values. Each enum is documented as "treat unknown values as …".
3. Bots must ignore unknown fields, events and ops. The server ignores unknown request fields.
4. Within a version, never rename or remove a field, change its type or meaning, or tighten the validation of an existing input.
5. A breaking change makes `v2`. `v1` keeps working for at least 6 months after `v2` ships; deprecation is announced in `ready.warnings` and in `Deprecation` / `Sunset` response headers.
6. A message with components always carries a plain-text `content` too. Pushes and older clients use it; clients show an unknown component type as "This message needs a newer version of the app".
7. **Contract tests** (`botapi/contract_test.go`) pin the JSON of every type in `backend/internal/botapi/testdata/`, generate `devdocs/schemas.json` from the Go types, and fail when a route or event is missing from `openapi.yaml` or `gateway.schema.json`. After an additive change: `go test ./internal/botapi/ -run TestContract -update`, then review the diff.

## 5. Data model

A bot is a **`users` row** with `is_bot = 1`, `auth_provider = 'bot'` and role `user`. Sender ids, the member list, presence, roles, `PermissionService`, mentions and avatars work as for users. A bot user never gets a JWT or session: every login path (`CheckSession` / `StartSession`), the user `/ws`, user voice joins (`/api/rooms/{id}/join`, WS `join_room`) and `/api/livekit/token` refuse it. Bots join voice only through the Bot API (§7.9).

Tables (migrations 73 `create_bots`, 74 `create_bot_commands` and 75 `bots_official` in `backend/internal/storage/migrations.go`; times in Unix ms):

| Table / column | Contents |
|---|---|
| `users.is_bot` | 1 for bot accounts |
| `roles.managed_by` | The bot user id on a bot's managed role (§6) |
| `bots` | `user_id`, `owner_id`, `description`, `privacy_url`, `tos_url`, `token_hash`, `token_created_at`, `status` (`pending`, `approved`, `rejected`, `suspended`), `status_reason`, `reviewed_by`, `reviewed_at`, `requested_permissions` (increases awaiting approval), `requested_intents`, `approved_intents` (JSON lists), `role_id` (the managed role), `last_online_at`, `created_at`, `official` (the checkmark badge, §9) |
| `bot_commands` | `bot_id`, `name` (unique on the server), `description`, `options` (JSON, §7.2), `default_permission`, `updated_at` (the last `PUT /commands`) |
| `bot_ownership_transfers` | `bot_id`, `from_id`, `to_id`, `created_at`: a pending transfer |

**Token:** `<bot user id, base64url>.<32 random bytes, base64url>`. Only its SHA-256 is stored (the secret has full entropy, so no slow hash is needed), compared in constant time. It is shown once, on creation and on regeneration; regenerating closes the live gateway with `4011`. Never log a token or put it in a URL.

**Interactions** live in the hub's memory only, like ephemeral replies: `{id, token, bot_id, user_id, room_id, socket, created_at, expires_at (15 min), acked}`.

## 6. Permissions

- Each bot has a **managed role** (`roles.managed_by = <bot id>`) holding its approved permissions. A managed role can't be deleted, renamed or assigned by hand, and only the superadmin edits its bits directly. Admins position it in the role list like any other role, so the hierarchy rules (manage, assign and kick only below your top role) apply to bots unchanged.
- **Creation:** the owner picks the requested permissions and intents. The superadmin approves the bot with those permissions (or fewer).
- **Decrease by the owner:** applied to the role at once, then `PermissionService.Notify`, so it takes effect live.
- **Increase by the owner:** stored in `requested_permissions` / `requested_intents` and shown to the superadmin, who approves or rejects it. Until then the bot keeps its current access.
- **Superadmin:** may add or remove anything at any time, or suspend the bot.
- A bot gets `Administrator` only if the superadmin sets it.
- **Other roles:** only the superadmin may add a role to a bot (another role would widen what was approved); anyone allowed to manage a role may take it off a bot. Like every member, a bot also gets `@everyone` and the room overwrites for `@everyone`.
- All bot actions go through the same checks as users' (`requireRoomPerm`, `RequirePermission`, `canInRoom`), with the bot's `Subject`. Bots get no shortcut.
- Changes apply live: `Hub.OnPermissionsChanged` re-checks event delivery, and the bot gets `bot_permissions_update`.

## 7. Features

### 7.1 Pings and messages

- Every new message goes through `publish` (`backend/internal/service/chatactions/publish.go`), which hands each pinged bot to `BotEvents` (the gateway, `botapi/events.go`). `mentioned` skips bots, so they never get `text_mention` or a push.
- Bot actions go through the same message actions module as people's (`service/chatactions`), with the bot's subject: the same checks and the same per-channel send limit.
- System messages (reminders, poll results) never ping a bot.
- A role mention reaches a bot when the role is the bot's managed role.
- A reply to a bot message reaches it only when `reply_ping` is on, as for users.
- **Edits never ping:** a mention of the bot added by an edit is not delivered, as for users.
- A bot never receives its own messages.
- **DMs:** users can open a DM with a bot, and a bot can open a DM with a user (`POST /api/bot/v1/dms {user_id}`), under the same rules as between users (`DirectMessageService.Open`, shared with `POST /api/dms`): both sides need `send_direct_messages`, and blocks apply. Every message in that DM reaches the bot. Only the two members read a DM.

### 7.2 Slash commands

```jsonc
// PUT /api/bot/v1/commands
[{
  "name": "weather",                     // [a-z0-9_-]{1,32}, unique on the server
  "description": "Show the weather",     // 1–100 characters
  "default_permission": 0,               // permission bits the invoker needs in the channel
  "options": [
    { "name": "city", "type": "string", "description": "City", "required": true,
      "min_length": 1, "max_length": 100 },
    { "name": "units", "type": "string", "description": "Units",
      "choices": [{ "name": "Metric", "value": "metric" }, { "name": "Imperial", "value": "imperial" }] }
  ]
}]
```

- Option types: `string`, `integer`, `number`, `boolean`, `user`, `channel`, `role`. At most 25 options, required ones first, 25 choices per option (string, integer and number options only; a choice's `value` has the option's type). `min_value` / `max_value` bound numbers, `min_length` / `max_length` bound strings (1–2000 characters). At most 50 commands per bot. `default_permission` holds known permission bits only.
- `PUT /commands` replaces the whole set (an empty list removes every command) and answers with it; `GET /commands` lists it. Invalid input → `400 {code: "invalid", errors: {"0.options.1.name": reason}}`.
- The built-in commands (`random`, `vrandom`, `d20`, `remindme`, `reminders`) are reserved. A name that is reserved or held by another bot → `409 {code: "command_name_taken", errors: {name}}`; the bot's set stays as it was.
- `ready.commands` lists the bot's registered commands.
- **The composer** lists the built-ins and the bot commands the user may use in this channel, from `GET /api/rooms/{id}/bot-commands` (`[{bot_id, bot_name, bot_avatar_url, name, description, default_permission, options}]`): the user can send messages there and holds `default_permission`, and the bot can view the channel. Picking one (or sending a draft that is exactly `/name …`) opens a form with one typed field per option (users, channels and roles are picked from lists); the text after `/name` fills the first plain text option. Clients cache the list per channel for a minute and drop it on WS `bot_commands_changed` (sent to everyone when any command set changes) and on `permissions_updated`.
- **Invocation:** the client sends WS `text_interaction_invoke {room_id, bot_id, command, options: {name: value}, nonce}`. The hub checks the room, `SendMessages`, that the bot can view the channel, `default_permission`, the option values (types, bounds, choices, required ones present, no unknown ones; users must exist, channels must exist and be visible to the invoker, roles must exist), the per-channel send limit and the nonce (a resend never runs twice). It then dispatches `interaction_create {id, token, type: "command", room_id, user: {id, name, avatar_url, is_bot}, command, options: [{name, type, value}], created_at_ts}` to the bot, with the options in the command's order.
- **What the user sees:** every line about one invocation is an ephemeral line (§7.3) whose id is the invoke nonce, so each state replaces the last: the client's own "Sending…", then `bot_status` `thinking`, `no_response` or `failed` (with the reason), or the bot's ephemeral answer. A public answer dismisses the line (WS `text_ephemeral_dismiss {room_id, id}`). A line still "Sending…" after 10 s turns into a failure on the client.
- **Timeout:** the bot must call the callback within **3 s**. If it is offline, lacks the `interactions` intent, can't view the channel, or doesn't answer in time, the user gets "<bot> didn't respond" and a late callback gets `404`.
- **Callback:** `POST /interactions/{id}/{token}/callback {type, content?, ephemeral?, poll?, upload_ids?, spoiler_ids?, components?, custom_id?, title?}` → `204`.
  - `reply`: answers at once. Public: a normal message of the bot with the bot's own checks (`SendMessages`, `AttachFiles` with uploads, the send limit, the poll rules), with components if any. `ephemeral: true`: text and components but no poll, files or media gallery, seen by the invoking socket only. If the reply fails (say, no `SendMessages`), the bot may call the callback again while the 3 s last.
  - `defer {ephemeral?}`: the user sees "<bot> is thinking…" until the first follow-up; follow-ups then default to the defer's `ephemeral`. A "thinking" line with no follow-up turns into "didn't respond" after 15 minutes.
  - `update_message {content?, components?}` (clicks, and modal submits opened from a click, only; else `400 invalid`): changes the clicked message, stored or ephemeral, and settles the click. A missing field stays as it is; `components: []` removes them. Galleries may show only files already on the message.
  - `defer_update` (same interactions only): acknowledges without a visible change; follow-ups may come later.
  - `modal {custom_id, title, components: [text_input, …]}` (commands and clicks, not modal submits): opens a form for the invoking socket (WS `text_interaction_modal_open {room_id, interaction_id, nonce, bot_id, custom_id, title, inputs}`) and dismisses the "Sending…" line. Title 1–45 characters, 1–5 text inputs.
  - The token answers the callback once: a second callback, another bot, a wrong token or an expired interaction get `404 {code: "unknown_interaction"}`.
- **Follow-ups** for 15 minutes after the invocation: `POST /interactions/{token}/followups {content, ephemeral?, poll?, upload_ids?, spoiler_ids?, components?}` → `201` with a `Message` (`ephemeral: true` for an ephemeral one, which is never stored); before the callback → `400 {code: "interaction_not_acknowledged"}`. The first follow-up after a defer takes the place of the "thinking" line. `PATCH /interactions/{token}/followups/{message_id} {content?, components?}` and `DELETE …` change the reply or a follow-up of that interaction (an ephemeral one is replaced or dismissed on the user's screen).
- A public answer is a normal message from the bot, with `interaction: {command, user_id}`, so clients show "<user> used /weather" above it, never grouped under the bot's previous message.
- Interactions live in the hub's memory only: a restart forgets them, and the user's lines are gone on reload.
- **12 h availability:** `bots.last_online_at` is updated on connect, every minute while connected and on disconnect. A janitor (every minute) deletes the commands of bots whose last connection and last `PUT /commands` are both more than 12 h ago, never those of a connected bot. Suspending or deleting a bot removes its commands at once. Bots call `PUT /commands` after every `ready`.

### 7.3 Ephemeral replies

`text_ephemeral` has `kind: "bot"` with `{bot_id, command, content, components?}` (`command` is empty for an answer to a click) and `kind: "bot_status"` with `{bot_id, command, status: thinking|no_response|failed, message?, expires_at_ts?}` (treat unknown statuses as `failed`). They go to the invoking socket only (`Client.sendEphemeralID`) and are **never stored or broadcast**, as in [CHAT_SYSTEM.md §7.20](CHAT_SYSTEM.md#720-ephemeral-replies-only-visible-to-you). The client shows the bot's avatar, name and badge, "You used /name" (commands only), and the content with the usual message markup (`EphemeralMessage.vue`). Buttons in an ephemeral reply make interactions for that user only: the hub keeps each bot ephemeral line (text and components) for 15 minutes after it was last sent, keyed by user and line id.

### 7.4 Message components

Stored with the message in Meilisearch (`components`), checked by `chatstore.NormalizeComponents` (`service/chatstore/components.go`). Only bots send them (`SendAs`, `EditAs`); polls, GIFs, commands and community posts can't have them. A message with components needs a non-empty `content`: the plain-text fallback for pushes, search results and older clients. Text components are searchable too.

| Type | Fields | Rules |
|---|---|---|
| `container` | `accent_color?` (0xRRGGBB), `children` | Top level only; holds rows, texts, separators, galleries |
| `row` | `children` | 1–5 buttons, nothing else |
| `text` | `content` | Same markup and limit as a message (2000 characters); mentions in it don't ping |
| `separator` | `spacing?: small\|large` (default small), `divider?` | |
| `button` | `style: primary\|secondary\|success\|danger\|link` (default secondary), `label?` (≤ 80), `emoji?` (one emoji or `custom:<id>`), `custom_id` or `url`, `disabled?` | Label or emoji required. `link` needs an https `url` (no IP hosts, no credentials, ≤ 512) and no `custom_id`, and opens through the "Leaving Orbital" check; the others need a `custom_id` (1–100 bytes), unique within the message |
| `media_gallery` | `items: [{attachment_id, description?, spoiler?}]` | 1–10 items, each file once, description ≤ 200. **Files of the same message only**: in `POST …/messages` an `attachment_id` is an `upload_id` of the bot's (it is attached even if not in `upload_ids`), so outside URLs and other users' uploads are impossible. The gallery's files leave the plain file list on clients |
| `text_input` | `custom_id`, `label` (≤ 45), `style: short\|paragraph`, `required?`, `min_length?`, `max_length?` (≤ 4000), `placeholder?` (≤ 100), `value?` | Only inside a `modal` callback |

At most 40 components per message, nesting depth at most 3 (container → row → button). Invalid trees → `400 {code: "invalid", errors: {"components.0.children.1.url": reason}}`. Clients show an unknown type as "This message needs a newer version of the app".

- **Clicks:** WS `text_interaction_component {room_id, message_id, custom_id, ephemeral?, nonce}`. The hub checks that the user can view the channel; that the message is a bot's (or, with `ephemeral`, a bot line this user got) with an enabled, non-link button of that `custom_id`; that the bot can view the channel; the nonce and the per-channel send limit. The bot gets `interaction_create {type: "component", message_id, custom_id, message?, message_ephemeral?}` (`message`: the stored message as the bot sees it). Failures and "didn't respond" come back as a `bot_status` line whose id is the click's nonce. The client keeps the button busy until a line or a dismiss with that id arrives (10 s at most).
- **Modal submits:** WS `text_interaction_modal {interaction_id, custom_id, values: {custom_id: value}, nonce}`. Only the user the form was opened for, within the interaction's 15 minutes, once. Short inputs are folded to one line, paragraphs trimmed; required fields, lengths and unknown fields are checked (refusals: `text_error` with the nonce, shown in the form). The bot gets `interaction_create {type: "modal_submit", custom_id, values, command?, message_id?, message?}`.
- Renderer: `frontend/src/components/textchat/components/MessageComponents.vue` (theme utilities; hooks `orb-bot-components`, `orb-bot-container`, `orb-bot-button`); forms: `components/textchat/components/BotModal.vue` (mounted in `App.vue`), state in `stores/botInteractions.ts`.

### 7.5 Polls

`POST /rooms/{id}/messages {poll}` (or an interaction reply with `poll`) uses `chatstore.NormalizePoll` and the usual deadline and close flow. Per-viewer views (`PublicFor`) apply; the bot sees results like any viewer.

### 7.6 Roles and rooms

Bot REST handlers (`botapi/manage.go`) call the same code as the user handlers, with the bot's `Subject`: `PermissionService.CreateRole` / `UpdateRole` / `DeleteRole` / `SetUserRoles` / `SetOverwrite` (manage_roles, the hierarchy, "can't grant what you don't hold") and `RoomHandler.CreateRoomAs` / `UpdateRoomAs` / `DeleteRoomAs` (manage_rooms in the room and category, the same broadcasts and cleanup as the user API). Errors map `ErrRBACInvalid` → `400`, `ErrPermissionDenied` → `403`, `ErrRBACNotFound` → `404`.

- A room the bot can't view, and any direct message, is `404`.
- A bot can never change its own managed role (`PATCH`, `DELETE`, adding or removing it) nor set overwrites on itself or its role: `403`.
- Only the superadmin gives a bot another role, so `PUT /members/{bot}/roles/...` by a bot is `403`.
- Overwrites need manage_roles and manage_rooms in the room. An `@everyone` overwrite applies to the bot too, so it can't later undo a deny of a bit it then lacks (as for users).
- Not supported: category management, voice moderation (kick, move), reordering roles and rooms.

### 7.7 Voice events

`RoomService` reports every join of a new member and every leave (left, timed out, kicked, room deleted) to its observer, the gateway. Bots with the `voice_states` intent and `ViewRoom` on the room get `voice_state_update`; for a room just deleted, the bot's last room list decides. `GET /rooms/{id}/voice-states` lists `{user_id, room_id, muted, deafened, screen_sharing, camera}`. Bots in voice show up here and in the events like anyone (§7.9).

### 7.8 Presence and badge

- The gateway marks the bot online or offline in the hub's `onlineUsers` (`Hub.SetBotOnline`), so the member list behaves as for users.
- The user JSON has `is_bot`, and `is_official_bot` for official bots (§9; read from `bots.official` with every user query, `repository/user.go`). A **BOT** badge (`components/badges/BotBadge.vue`, hook `orb-bot-badge`) shows next to the name in the member list, message headers and the profile popover. An official bot's badge has a checkmark and the hover text "Official Orbital Bot" (extra hook `orb-bot-badge--official`). The popover also shows the description and the privacy policy and terms links.

### 7.9 Bots in voice

Exploration and the engine choice for music bots: [AUDIO_BOTS.md](AUDIO_BOTS.md).

- **Permissions:** `connect` (join), `speak` (publish audio, LiveKit source MICROPHONE), `screenshare` (video and its audio as SCREEN_SHARE / SCREEN_SHARE_AUDIO, shown to people as a screen share) and the new `listen_voice` (subscribe). For a bot, `permissions.BotVoiceMask` (`connect` and every voice-scoped bit) is dropped from `@everyone` and from `@everyone` room overwrite allows (denies still apply): it gets them only from its managed role (asked for in the portal, approved by the superadmin), another role it holds, or an overwrite for one of those or for the bot. `listen_voice` is role + override, enforced for bots only (people always hear), shown in the roles editor except on `@everyone`, and in the portal picker with a warning.
- **REST** (`botapi/voice.go`, hub side in `websocket/botvoice.go`): `POST /rooms/{id}/voice` → `VoiceConnection {room_id, url, token, permissions}`; `PATCH` the same path `VoiceStateEdit {muted?, screen_sharing?}` → `VoiceState`; `DELETE` → `204` (also when not in the room). Checks: the room exists, is not a DM and the bot can view it (else `404`), is not a text channel (`400`), `connect` (`403`), the bot's gateway connection is open (`409 not_connected`), room capacity (`409 room_full`). `screen_sharing: true` needs `screenshare`. Joins and leaves share a limit of 5 per 10 s per bot.
- **Membership:** the join goes through `RoomService.JoinRoom` (presence, `room_user_joined`, `room_users`, the gateway's `voice_state_update`). One room at a time: joining another leaves the first; joining the same room again returns a new token. Gateway heartbeats refresh the bot's room ping (`Hub.BotHeartbeat`); the gateway closing (`BotDisconnected`, not a takeover by a new connection), a room ping timeout, a kick, a lost `connect` or `view_room` remove it from the room and from LiveKit (`Hub.LeaveCall`).
- **LiveKit token** (`service.grantFor`): publish sources from the room permissions as for people (`PublishSourcesFor`); `canSubscribe` only with `listen_voice`; no data channel (it carries the clients' spatial and boombox sync) and no metadata updates. Valid 10 minutes for connecting; the bot POSTs again before a LiveKit reconnect. `url` is `LIVEKIT_BOT_URL` (bots on the server's network) or `LIVEKIT_URL`.
- **Live changes:** `Hub.OnPermissionsChanged` covers bots like people: `UpdateParticipantPermissions` gets the bot flag, so losing `listen_voice` turns `canSubscribe` off at once, and lost publish sources are muted.
- **Deafened flag:** a bot shows as deafened exactly when it lacks `listen_voice` in the room, like a deafened person who can't hear: set at the join (already in `room_user_joined`), kept by `PATCH` (bots can't set it) and updated live by `enforceMediaState`.
- The frontend shows `BotBadge` on a bot's voice tile (`ParticipantCard`), in the sidebar room list (`RoomCard`) and on its screen share (`ScreenStream`). A bot's screen share needs no special case: share tiles come from LiveKit track events by participant identity.

## 8. Developer portal

Settings → Developer (`frontend/src/components/settings/DeveloperSettings.vue`, page `developer` in `settingsIndex.ts`; deep link `modalStore.openUserSettingsModal("developer")`). Guests see a note instead of the list. Shared pieces live in `components/developer/` (`BotEditor`, `BotAccessPicker`, `BotTokenModal`, `BotAgentPrompt`); state in `stores/developer.ts`. A bot's public profile (description, privacy and ToS links) comes from `GET /api/bots/{id}/profile`, open to every member for approved and suspended bots only.

- **Create:** name (the bot's nickname, same rules as users), avatar (the avatar service), description (≤ 400 characters), privacy policy and terms URLs (https), requested permissions and intents. The bot starts `pending`; the token is shown once in a modal with a copy button. There is no limit on how many bots a user owns.
- **Edit:** all of the above. Requesting more permissions or intents goes to review (§6).
- **Regenerate token:** shows the new token once and closes the live connection (`4011`).
- **Transfer ownership:** to a signed-in, non-guest user, who must **accept** it (notification + a pending transfer in their portal). It can be cancelled before then. Accepting replaces the token (the old owner's stops working) and closes the live gateway with `4011`; the new owner regenerates a token to run the bot.
- **Delete:** with confirmation (§10).
- **Docs and AI agents:** the page links the server's Bot API docs (`/api/bot/v1/docs/llms.txt`). Each bot's panel has a "Build it with an AI agent" card: the owner describes what the bot should do (starts from the description, not saved) and copies a prompt for their coding agent (`services/botAgentPrompt.ts`). The prompt names the server, the docs URL, the bot's id, status, approved intents and permissions (wire names) and anything waiting for review, and tells the agent to read the token from `ORBITAL_BOT_TOKEN`. It never contains the token.

API: `/api/developers/bots` (`GET`, `POST`), `/api/developers/bots/{id}` (`GET`, `PATCH`, `DELETE`), `.../token` (`POST`), `.../transfer` (`POST`, `DELETE`), `/api/developers/transfers/{bot_id}/accept|decline` (`POST`). Guests get `403` on all of them. Only the owner may change a bot: checked in the handler (`bots.owner_id`), not only in the UI.

## 9. Superadmin review

A "Bots" tab in the superadmin console (`components/admin/BotAdmin.vue`): the pending queue with the owner and requested permissions and intents, approve (optionally with fewer) or reject with a reason, pending increases, suspend / unsuspend (suspending closes the gateway with `4003` and removes the commands), edit permissions, delete.

**Official mark:** for approved and suspended bots, "Mark as official" / "Remove official mark" (`POST /api/superadmin/bots/{id}/official|unofficial`, `BotService.SetOfficial`). It is meant for the bots we ship (§15). The change reaches every client at once as `user_updated`. Accepting an ownership transfer clears it (the new owner runs other code); the owner can't set it. The Bot API doesn't expose it.

## 10. Deletion

- Deleting a bot erases its user row like an account deletion (`UserRepository.Erase` tombstone; messages stay, shown as "Deleted bot"), deletes its commands, managed role and pending transfer, and closes the gateway with `4012`.
- **Deleting the owner's account deletes their bots** (part of the `eraseStatements` flow in `repository/user.go`).

## 11. Privacy

Bots send user data to third parties (the bot operators): the content of messages that ping them, user ids and names, voice joins, member changes, command inputs, and, for bots with `listen_voice`, the voices and streams in the voice room they are in. `frontend/src/components/legal/PrivacyPolicy.vue` says so and points to each bot's own privacy policy, shown in its profile popover. Official bots are no exception: their policies are pages of the app (`components/legal/bots/`, `/legal/bots/<name>`), linked the same way, so the main policy holds no bot details.

## 12. Developer docs

`backend/internal/botapi/devdocs/` is the only external documentation. It is embedded in the binary (`botapi/devdocs.go`) and served publicly at `/api/bot/v1/docs/` (`/docs` and `/docs/` serve `llms.txt`), so every server documents the API it runs. Only files in that folder are served.

| File | Contents |
|---|---|
| `llms.txt` | The guide for AI agents and people: ground rules, gateway, intents, every endpoint, limits, permission bits, a checklist |
| `README.md` | Overview for people |
| `openapi.yaml` | REST API (OpenAPI 3.1) |
| `gateway.schema.json` | Gateway frames, events per intent, close codes (JSON Schema 2020-12) |
| `schemas.json` | Every request, response and event type. **Generated** by the contract test; don't edit |
| `examples/orbital-bot.mjs` | Reference client (Node ≥ 22, no dependencies): gateway, heartbeats, reconnects, REST with rate-limit retries |
| `examples/dice-bot.mjs` | Example bot: `/roll` with buttons, a modal, an answer to pings |

`devdocs_test.go` checks that `llms.txt` links every file, every link resolves, and that it names every intent, event, callback type, fatal close code and permission bit.

## 13. Code layout

- **Backend:** `backend/internal/botapi/` (gateway, REST router, types, event dispatch, management, docs), `backend/internal/service/botservice.go`, `service/botcommands.go`, `backend/internal/repository/bot.go`, the hub's bot hooks in `backend/internal/websocket/bot_*.go`, wiring in `backend/cmd/server/main.go`.
- **Frontend:** `components/settings/DeveloperSettings.vue`, `components/developer/`, `components/admin/BotAdmin.vue`, `components/badges/BotBadge.vue`, `stores/developer.ts`, `stores/botInteractions.ts`, `services/api.ts`, `services/botAgentPrompt.ts`, `types/bots.ts`, the composer command picker, `MessageComponents.vue`, `BotModal.vue`, `EphemeralMessage.vue`.

## 14. Tests

- **Go unit tests** (`make test-backend`) in `botapi/*_test.go`, `service/bot*_test.go`, `websocket/bot*_test.go`, denied paths first:
  - The gateway refuses bad tokens and pending, rejected, suspended and deleted bots with the right close codes, and unapproved intents with `4004`.
  - A bot never receives a message that doesn't ping it, nor events for rooms it can't view, nor DMs it is not in.
  - Bot users are refused by every login path, the user `/ws`, user voice joins and `/api/livekit/token`.
  - Voice (`websocket/botvoice_test.go`, with LiveKit from `websocket/livekit_helpers_test.go`: real signed tokens, a server that doesn't exist; reuse it for any hub test that needs LiveKit, `botapi/voice_test.go`, `service/livekitservice_test.go`, `permissions` `TestBotVoiceMask`): no `connect` from `@everyone` or its overwrites, no join while offline, text channels, hidden rooms and full rooms refused, no subscribe without `listen_voice`, no screen share flag without `screenshare`, deafened exactly without `listen_voice`, removal on lost `connect` and on gateway close.
  - Portal: guests get `403`; only the owner changes a bot; a transfer needs the recipient to accept.
  - A permission increase stays pending until approved; a decrease applies live.
  - Role and room actions without the permission, or above the bot's top role, get `403`; a bot can't edit its own managed role.
  - Commands: reserved or taken names get `409`; commands vanish after 12 h away (fake clock) and at once on suspend or delete; invoking without `default_permission` is refused.
  - Interactions: no answer in 3 s gives "didn't respond"; a used or expired token gets `404`.
  - Ephemeral bot replies are never written to Meilisearch or broadcast.
  - Components: media galleries refuse outside URLs and other users' uploads; limits are enforced.
  - Contract and docs tests (§4, §12).
- **Frontend unit tests:** `services/botAgentPrompt.test.ts`.
- **Live check:** `make e2e-bots` (`scripts/e2e-bots.mjs`) runs scripted bots and the example dice bot against a throwaway backend: review, pings, commands, ephemeral and public answers with buttons, management with live permission changes, voice, member and room events, a bot joining voice (the `@everyone` mask, the token's grants, live removal, removal on gateway close), token regeneration, and the public docs. Run it after bot changes.

## 15. Official bots

Bots we ship with the server live in `official-bots/<name>/`, each its own module, and run as hardened containers in both compose files (no ports, the backend over the internal network, their own token only, read-only, 512 MB / 1 CPU). They use only the public Bot API, like any outside bot. Go bots share the client in `official-bots/orbitalbot-go`. Rules, the compose template and the checklist for a new bot: [official-bots/README.md](../../official-bots/README.md). First bot: `hltb` (`/hltb`, `/howlongtobeat`). After approving one, the superadmin marks it official (§9) so its BOT badge shows the checkmark.
