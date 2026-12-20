# Bot API Spec

Status: **Spec approved** (2026-12-19); phase 1 in progress (§12).
Date: 2026-12-19
Related: [CHAT_SYSTEM.md](CHAT_SYSTEM.md) (messages, slash commands, polls, ephemerals), [../PERMISSIONS.md](../PERMISSIONS.md) (RBAC), [ACCOUNTS.md](ACCOUNTS.md) (account deletion, legal documents)

## 1. Summary

Third-party programs ("bots") that act in an Orbital server, in the style of Discord bots:

- A bot belongs to one user (its **owner**), who creates it in the **developer portal**. The **super admin** must approve it before it can connect.
- A bot is shown like a user in the member list, with a **BOT** badge. It is online while its gateway connection is open.
- A bot receives **direct pings only**, never all messages: an `@mention` of it or of its role, a reply to its message, or a message in a DM with it.
- A bot replies with plain text, **message components** (layout, buttons, text input, media gallery), **polls** and **ephemeral** replies.
- A bot registers **slash commands** with typed options. They disappear when the bot has been offline for 12 h, or is deleted or suspended.
- A bot can manage roles and channels, within its permissions, and can receive voice join/leave events.

Decisions (2026-12-19):

| Topic | Decision |
|---|---|
| Transport | WebSocket **gateway** for events (server → bot); versioned **REST** API for actions (bot → server) |
| Encoding | **JSON**, snake_case, like the rest of the backend |
| Missed events | Not stored or replayed. A bot that was offline misses them; reconnecting gives a fresh `ready` snapshot |
| Permission increases | Requested by the owner, applied only after the super admin approves them. Decreases apply at once. The super admin may change both ways at any time |
| Direct ping | `@bot` mention, reply to a bot message with reply-ping on, any message in a DM with the bot, mention of the bot's managed role |
| Slash command arguments | Typed options (string, integer, number, boolean, user, channel, role), with required flags, choices and min/max |

No new Go or npm packages are needed. Nothing touches Electron or Android native code, so there is no `shell-api.json` bump.

## 2. Why WebSocket + REST + JSON

- It reuses what exists: gorilla/websocket, the nginx WebSocket proxying, the dev tunnel and the JSON conventions.
- Bot authors need only a WebSocket client and an HTTP client in any language. There is no protoc toolchain or code generation, as protobuf would need.
- gRPC needs HTTP/2 end to end, which means new nginx (`grpc_pass`) and tunnel configuration and new Go dependencies.
- REST actions get HTTP status codes, `429` with `Retry-After`, idempotency keys and per-route rate limits without any extra work. The gateway only carries events and heartbeats, so it stays small.
- Bots don't need an event replay (missed events are lost by design), so the gateway needs no resume protocol.

## 3. Gateway

`GET /api/bot/v1/gateway` (WebSocket upgrade). Its code is separate from the user hub (`backend/internal/websocket/hub.go`), because the auth, the lifecycle and the contract all differ.

### 3.1 Frames

Every frame is one JSON object:

```jsonc
{ "op": "dispatch", "t": "message_create", "s": 42, "d": { /* event */ } }
```

`s` counts the dispatches on this connection, starting at 1. It helps bots log and order events; it cannot be used to resume.

| op | Direction | Payload | Meaning |
|---|---|---|---|
| `hello` | server → bot | `{heartbeat_interval_ms, api_version}` | First frame after the upgrade |
| `identify` | bot → server | `{token?, intents: [], client?: {name, version}}` | Must arrive within 10 s. `token` is needed only when the upgrade had no `Authorization` header |
| `ready` | server → bot | `{session_id, bot_user, server: {rooms, roles}, commands, granted_intents, warnings: []}` | Auth succeeded; a snapshot of what the bot can see |
| `heartbeat` | bot → server | `{}` | Every `heartbeat_interval_ms` |
| `heartbeat_ack` | server → bot | `{}` | Reply to a heartbeat. Two missed intervals close the connection |
| `dispatch` | server → bot | `{t, s, d}` | An event (§3.4) |
| `reconnect` | server → bot | `{reason}` | The bot should reconnect (deploy, permissions rebuilt) |

### 3.2 Authentication

The token goes in `Authorization: Bot <token>` on the upgrade request, or in `identify.token` for WebSocket libraries that can't set headers. REST uses the same header.

**One connection per bot.** A new connection wins, and the old one is closed with `4005`.

### 3.3 Close codes

These are part of the stable contract.

| Code | Name | Meaning |
|---|---|---|
| 4000 | `unknown_error` | Reconnect with backoff |
| 4001 | `auth_failed` | Bad or missing token. Don't retry |
| 4002 | `not_approved` | Pending or rejected review. Don't retry |
| 4003 | `suspended` | Suspended by the super admin. Don't retry |
| 4004 | `invalid_intents` | Unknown intent, or an intent that was not approved |
| 4005 | `already_connected` | Another connection of this bot took over |
| 4006 | `identify_timeout` | No `identify` within 10 s |
| 4007 | `heartbeat_timeout` | Two heartbeat intervals passed without a heartbeat |
| 4008 | `rate_limited` | Too many connections (at most 1 `identify` per 5 s) or frames |
| 4010 | `unsupported_version` | The requested API version is not served |
| 4011 | `token_regenerated` | The owner made a new token. Don't retry with the old one |
| 4012 | `deleted` | The bot was deleted |

### 3.4 Intents and events

Bots choose event families (**intents**) in `identify`. The server grants only those the super admin approved (`granted_intents` in `ready`). Every new event family will come with a new intent, so an existing bot never receives an event type it doesn't know.

| Intent | Events |
|---|---|
| `pings` | `message_create` (direct pings only), `message_update`, `message_delete` |
| `interactions` | `interaction_create` (slash commands, button clicks, modal submits) |
| `voice_states` | `voice_state_update {user_id, room_id, prev_room_id}`: a join has `room_id` (and `prev_room_id` null), a leave has `room_id` null and `prev_room_id`. Moving between rooms arrives as a leave, then a join |
| `members` | `member_add`, `member_update` (name, avatar, roles): `{user: {id, name, avatar_url, is_bot}, role_ids}`; `member_remove {user_id}` (account deleted). Pending and rejected bots are not members |
| `rooms` | `room_create`, `room_update`, `room_delete`, each with the `Room` (`{id, name, type, category_id, position, max_users?, permissions}`). Per bot: a room it can no longer view gets `room_delete`, one it can now view `room_create`, a change of its permissions in a room `room_update`. Direct messages never produce room events |

Always sent, whatever the intents: `bot_permissions_update {permissions, intents}` and `command_registry_update {removed: [name]}`.

- `message_create` carries `ping_reason`: `mention`, `role`, `reply` or `dm` (the first that applies, in that order).
- `message_update` (the text was edited) and `message_delete {id, room_id}` are sent only for messages the bot wrote, or received as a ping **on the current connection** (the gateway remembers the latest 2000 per connection; nothing survives a reconnect).
- Messages use the API's own `Message` type (`botapi/types.go`): `{id, room_id, author: {id, name, avatar_url, is_bot}, content, created_at_ts, edited_at_ts, reply_to_id, mention_user_ids, mention_role_ids, attachments, reactions: [{emoji, count, me}], poll?, pinned}`, times in Unix ms. A poll is the bot's own view (results once it voted or the poll closed). `message_create` adds `ping_reason`.
- **Live access changes:** when the super admin takes an intent away, the connection stops getting its events at once (`bot_permissions_update` carries the new list). A newly approved intent needs a reconnect, since `identify` picks the intents.
- Sources: voice and room events come from `service.RoomObserver` (`RoomService.SetObserver`), member events from `UserRepository.SetOnChange` and permission changes. The gateway diffs rooms per connection and members once (`botapi/server_events.go`), so every path that changes them (user API, bot API, category deletion, timeouts, kicks) is covered.
- **Every event is filtered per bot through `PermissionService`**: the bot needs `ViewRoom` on the event's room, exactly as a user would. Events from DMs reach only a bot that is a member.

## 4. REST API

Base path `/api/bot/v1`. The API has its **own types** (`backend/internal/botapi/types.go`) and never serializes internal model structs, so internal changes (which the OTA frontend may follow freely) can't change the bot contract. Handlers are thin and call the same services as the user paths.

| Area | Endpoints |
|---|---|
| Self | `GET /me`, `PATCH /me` (custom status) |
| Messages | `POST /rooms/{id}/messages {content, reply_to_id?, reply_ping?, components?, poll?, upload_ids?}`, `GET /messages/{id}` (only messages it may read), `PATCH /messages/{id} {content?, components?}` (own), `DELETE /messages/{id}`, `PUT` / `DELETE /messages/{id}/reactions/{emoji}` |
| Attachments | `POST /rooms/{id}/attachments` (the existing upload flow; the bot has its own quota, the same size as a user's) |
| Interactions | `POST /interactions/{id}/{token}/callback`; `POST /interactions/{token}/followups`, `PATCH` / `DELETE /interactions/{token}/followups/{message_id}` |
| Commands | `PUT /commands` (replace the whole set; idempotent), `GET /commands` |
| Polls | `POST /rooms/{id}/messages {poll}`; `POST /messages/{id}/poll/close` |
| Roles | `GET /roles`, `POST /roles {name, color?, permissions?, deny_permissions?}`, `PATCH /roles/{id}` (same fields, each optional), `DELETE /roles/{id}` |
| Members | `GET /members` (needs the approved `members` intent, else `403 missing_intent`), `GET /members/{user_id}` → `{user, role_ids}`, `PUT` / `DELETE /members/{user_id}/roles/{role_id}` (idempotent, `204`) |
| Rooms | `GET /categories`, `GET /rooms`, `GET /rooms/{id}`, `POST /rooms {name, type: voice\|text, category_id?, max_users?}`, `PATCH /rooms/{id} {name?, category_id?, max_users?}`, `DELETE /rooms/{id}`; `GET /rooms/{id}/overwrites`, `PUT /rooms/{id}/overwrites/{role\|user}/{subject_id} {allow, deny}`, `DELETE` the same path |
| DMs | `POST /dms {user_id}` → `{room_id, created}` (same rules as `POST /api/dms`) |
| Users, voice | `GET /users/{id}`, `GET /rooms/{id}/voice-states` |

Conventions:

- **Errors:** `{code, message, errors?: {field: reason}}` with the HTTP status (`400`, `401`, `403`, `404`, `409`, `413`, `429`, `503`).
- **Idempotency:** `POST`s accept `Idempotency-Key` (≤ 64 chars). The same key on the same method and path within 24 h returns the first answer again, with `Idempotent-Replayed: true`, like the message `nonce` (`websocket/textchat_nonce.go`). `5xx` and `429` answers are not kept (the retry runs anew); a retry while the first request still runs gets `409 {code: "idempotency_key_in_use"}`. Kept in memory: a restart forgets the keys.
- **Reactions:** `PUT` adds and `DELETE` removes; both are idempotent. The emoji is URL-encoded in the path (a unicode emoji or `custom:<id>`).
- **Uploads:** `POST /rooms/{id}/attachments` takes `multipart/form-data` with a `file` field and answers `{upload_id, attachment}`; send the id in `upload_ids` of a message in the same channel. Needs `send_messages` and `attach_files`.
- Bots don't run the built-in slash commands: a message starting with `/` is posted as it is.
- **Rate limits:** a per-bot global bucket (50 requests / s) plus per-route buckets (messages: 5 per 5 s per channel, as for users). Responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`; a `429` body is `{code: "rate_limited", retry_after_ms}`. Uses `backend/internal/ratelimit`.
- Message content, polls and attachments follow the user rules in [CHAT_SYSTEM.md](CHAT_SYSTEM.md) (2000 characters, `NormalizePoll`, quotas).

## 5. Compatibility rules

1. **The major version is in the path** (`/api/bot/v1`); the gateway reports it in `hello.api_version`.
2. Within a major version, changes are **additive only**: new optional request fields, new response fields, new events (behind a new intent), new enum values. Each enum is documented as "treat unknown values as …".
3. Bots must ignore unknown fields, events and ops. The server ignores unknown request fields.
4. Within a version, never rename or remove a field, change its type or meaning, or tighten the validation of an existing input.
5. A breaking change makes `v2`. `v1` keeps working for at least 6 months after `v2` ships; deprecation is announced in `ready.warnings` and in `Deprecation` / `Sunset` response headers.
6. **Contract tests:** golden JSON fixtures for every type and event in `backend/internal/botapi/testdata/`; changing a shape fails CI. The published docs live in `backend/internal/botapi/devdocs/` (the agent guide `llms.txt`, OpenAPI for REST, JSON Schema for gateway frames and types, example bots); they are embedded in the binary and served publicly at `/api/bot/v1/docs/` (`/docs` is `llms.txt`), so every server documents the API it runs.
7. A message with components always carries a plain-text `content` too. Pushes and older OTA clients use it; clients show an unknown component type as "This message needs a newer version of the app".

## 6. Data model

A bot is a **`users` row** with `is_bot = 1`, `auth_provider = 'bot'` and role `user`. Sender ids, the member list, presence, roles, `PermissionService`, mentions and avatars therefore work unchanged. A bot user never gets a JWT or session: every login path, the user `/ws`, voice joins and LiveKit tokens refuse it.

New migrations in `backend/internal/storage/migrations.go`:

```sql
ALTER TABLE users ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;
ALTER TABLE roles ADD COLUMN managed_by TEXT;  -- bot user id; see §7

CREATE TABLE bots (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id),
  description TEXT NOT NULL DEFAULT '',
  privacy_url TEXT, tos_url TEXT,                     -- https only
  token_hash BLOB NOT NULL, token_created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','suspended')),
  status_reason TEXT, reviewed_by TEXT, reviewed_at INTEGER,
  requested_permissions INTEGER NOT NULL DEFAULT 0,   -- increases awaiting approval
  requested_intents TEXT NOT NULL DEFAULT '[]',
  approved_intents  TEXT NOT NULL DEFAULT '[]',
  role_id TEXT NOT NULL REFERENCES roles(id),         -- managed role (approved permissions)
  last_online_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_bots_owner ON bots(owner_id);

CREATE TABLE bot_commands (
  bot_id TEXT NOT NULL REFERENCES bots(user_id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  options TEXT NOT NULL,                              -- JSON, §8.2
  default_permission INTEGER NOT NULL DEFAULT 0,      -- bits the invoker needs in the channel
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, name)
);
CREATE UNIQUE INDEX idx_bot_commands_name ON bot_commands(name);

CREATE TABLE bot_ownership_transfers (
  bot_id TEXT PRIMARY KEY REFERENCES bots(user_id) ON DELETE CASCADE,
  from_id TEXT NOT NULL, to_id TEXT NOT NULL, created_at INTEGER NOT NULL
);
```

**Token:** `<bot user id, base64url>.<32 random bytes, base64url>`. Only its SHA-256 is stored (the secret has full entropy, so no slow hash is needed), compared in constant time. It is shown once, on creation and on regeneration; regenerating closes the live gateway with `4011`. Never log a token or put it in a URL.

**Interactions** live in memory only, like ephemeral replies: `{id, token, bot_id, user_id, room_id, socket, created_at, expires_at (15 min), acked}`.

## 7. Permissions

- Each bot gets a **managed role** (`roles.managed_by = <bot id>`) that holds its approved permissions. A managed role can't be deleted, renamed or assigned by hand, and only the super admin may edit its bits directly. Admins position it in the role list like any other role, so the hierarchy rules (manage, assign and kick only below your top role) apply to bots unchanged.
- **Creation:** the owner picks the requested permissions and intents. The super admin approves the bot with those permissions (or fewer).
- **Decrease by the owner:** applied to the role at once, then `PermissionService.Notify`, so it takes effect live.
- **Increase by the owner:** stored in `requested_permissions` and shown to the super admin, who approves or rejects it. Until then the bot keeps its current permissions.
- **Super admin:** may add or remove anything at any time, or suspend the bot.
- A bot gets `Administrator` only if the super admin sets it.
- **Other roles:** only the super admin may add a role to a bot (another role would widen what was approved); anyone allowed to manage a role may take it off a bot. Like every member, a bot also gets `@everyone` and the room overwrites for `@everyone`.
- All bot actions go through the same checks as users' (`requireRoomPerm`, `RequirePermission`, `canInRoom`), with the bot's `Subject`. Bots get no shortcut.
- Changes apply live: `Hub.OnPermissionsChanged` re-checks event delivery, and the bot gets `bot_permissions_update`.

## 8. Features

### 8.1 Pings and messages

- Hook: `publishNewMessage` calls `pingBots` (`backend/internal/websocket/bot_messages.go`), which hands each pinged bot to `BotEvents` (the gateway, `botapi/events.go`). `mentionTargets` skips bots, so they never get `text_mention` or a push. Bot actions come back through the hub's `SendAs` / `EditAs` / `DeleteAs` / `ReactAs` / `ClosePollAs` / `UploadAs`: the socket handlers' checks with the bot's subject, and the same per-channel send limit (5 per 5 s). The DM rules live in `DirectMessageService.Open`, shared by `POST /api/dms` and `POST /api/bot/v1/dms`.
- System messages (reminders, poll results) never ping a bot.
- A role mention reaches a bot when the role is the bot's managed role.
- A reply to a bot message reaches it only when `reply_ping` is on, the same rule as for users.
- **DMs:** users can open a DM with a bot, and a bot can open a DM with a user (`POST /api/bot/v1/dms {user_id}`), under the same rules as between users: both sides need `send_direct_messages`, and blocks apply. Every message in that DM reaches the bot. DM privacy is unchanged: only the two members read it.
- **Edits never ping:** a mention of the bot added by an edit is not delivered, the same rule as for users.
- A bot never receives its own messages.

### 8.2 Slash commands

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

- Option types: `string`, `integer`, `number`, `boolean`, `user`, `channel`, `role`. At most 25 options, required ones first, 25 choices per option (string, integer and number options only; a choice's `value` has the option's type). `min_value` / `max_value` bound numbers, `min_length` / `max_length` bound strings (1–2000 characters). At most 50 commands per bot; names and descriptions as in the example. `default_permission` holds known permission bits only.
- `PUT /commands` replaces the whole set (an empty list removes every command) and answers with it; `GET /commands` lists it. Invalid input → `400 {code: "invalid", errors: {"0.options.1.name": reason}}`.
- The built-in commands (`random`, `vrandom`, `d20`, `remindme`, `reminders`) are reserved. A name that is reserved or held by another bot → `409 {code: "command_name_taken", errors: {name}}`; the bot's set stays as it was.
- `ready.commands` lists the bot's registered commands.
- **The composer** lists the built-ins and the bot commands the user may use in this channel, from `GET /api/rooms/{id}/bot-commands` (`[{bot_id, bot_name, bot_avatar_url, name, description, default_permission, options}]`): the user can send messages there and holds `default_permission`, and the bot can view the channel. Picking one (or sending a draft that is exactly `/name …`) opens a form with one typed field per option (users, channels and roles are picked from lists); the text after `/name` fills the first plain text option. Clients cache the list per channel for a minute and drop it on WS `bot_commands_changed` (sent to everyone when any command set changes) and on `permissions_updated`.
- **Invocation:** the client sends WS `text_interaction_invoke {room_id, bot_id, command, options: {name: value}, nonce}`. The hub checks the room, `SendMessages`, that the bot can view the channel, `default_permission` and the option values (types, bounds, choices, required ones present, no unknown ones; users must exist, channels must exist and be visible to the invoker, roles must exist), the per-channel send limit (5 per 5 s, shared with messages) and the nonce (a resend never runs twice). It then dispatches `interaction_create {id, token, type: "command", room_id, user: {id, name, avatar_url, is_bot}, command, options: [{name, type, value}], created_at_ts}` to the bot, with the options in the command's order.
- **What the user sees:** every line about one invocation is an ephemeral line (§8.3) whose id is the invoke nonce, so each state replaces the last: the client's own "Sending…", then `bot_status` `thinking`, `no_response` or `failed` (with the reason), or the bot's ephemeral answer. A public answer dismisses the line (WS `text_ephemeral_dismiss {room_id, id}`). A line still "Sending…" after 10 s turns into a failure on the client.
- **Timeout:** the bot must call the callback within **3 s**. If it is offline, lacks the `interactions` intent or can't view the channel, or doesn't answer in time, the user gets "<bot> didn't respond" and a late callback gets `404`.
- **Callback:** `POST /interactions/{id}/{token}/callback {type, content?, ephemeral?, poll?, upload_ids?, spoiler_ids?, components?, custom_id?, title?}` → `204`.
  - `reply`: answers at once. Public: a normal message of the bot with the bot's own checks (`SendMessages`, `AttachFiles` with uploads, the send limit, the poll rules), with components if any. `ephemeral: true`: text and components but no poll, files or media gallery, seen by the invoking socket only. If the reply fails (say, no `SendMessages`), the bot may call the callback again while the 3 s last.
  - `defer {ephemeral?}`: the user sees "<bot> is thinking…" until the first follow-up; follow-ups then default to the defer's `ephemeral`. A "thinking" line with no follow-up turns into "didn't respond" after 15 minutes.
  - `update_message {content?, components?}` (clicks, and modal submits opened from a click, only; else `400 invalid`): changes the clicked message, stored or ephemeral, and settles the click. A missing field stays as it is; `components: []` removes them. Galleries may show only files already on the message.
  - `defer_update` (same interactions only): acknowledges without a visible change; follow-ups may come later.
  - `modal {custom_id, title, components: [text_input, …]}` (commands and clicks, not modal submits): opens a form for the invoking socket (WS `text_interaction_modal_open {room_id, interaction_id, nonce, bot_id, custom_id, title, inputs}`) and dismisses the "Sending…" line. Title 1–45 characters, 1–5 text inputs.
  - The token answers the callback once: a second callback, another bot, a wrong token or an expired interaction get `404 {code: "unknown_interaction"}`.
- **Follow-ups** for 15 minutes after the invocation: `POST /interactions/{token}/followups {content, ephemeral?, poll?, upload_ids?, spoiler_ids?, components?}` → `201` with a `Message` (`ephemeral: true` for an ephemeral one, which is never stored); before the callback → `400 {code: "interaction_not_acknowledged"}`. The first follow-up after a defer takes the place of the "thinking" line. `PATCH /interactions/{token}/followups/{message_id} {content?, components?}` and `DELETE …` change the reply or a follow-up of that interaction (an ephemeral one is replaced or dismissed on the user's screen).
- A public answer is a normal message from the bot, with `interaction: {command, user_id}` (also in the bot API's `Message`), so clients show "<user> used /weather" above it, never grouped under the bot's previous message.
- Interactions live in the hub's memory only: a restart forgets them, and the user's lines are gone on reload.
- **12 h availability:** `bots.last_online_at` is updated on connect, every minute while connected and on disconnect. A janitor (every minute) deletes the commands of bots whose last connection and last `PUT /commands` are both more than 12 h ago, never those of a connected bot. Suspending or deleting a bot removes its commands at once. Bots should call `PUT /commands` on every connect.

### 8.3 Ephemeral replies

`text_ephemeral` gets `kind: "bot"` with `{bot_id, command, content, components?}` (`command` is empty for an answer to a click) and `kind: "bot_status"` with `{bot_id, command, status: thinking|no_response|failed, message?, expires_at_ts?}` (treat unknown statuses as `failed`). They go to the invoking socket only (`Client.sendEphemeralID`) and are **never stored or broadcast**, exactly as in [CHAT_SYSTEM.md §7.20](CHAT_SYSTEM.md#720-ephemeral-replies-only-visible-to-you). The client shows the bot's avatar, name and badge, "You used /name" (commands only), and the content with the usual message markup. Buttons in an ephemeral reply make interactions for that user only: the hub keeps each bot ephemeral line (text and components) for 15 minutes after it was last sent, keyed by user and line id.

### 8.4 Message components

Stored with the message in Meilisearch (`components`), checked by `chatstore.NormalizeComponents` (`service/chatstore/components.go`). Only bots send them (`SendAs`, `EditAs`); polls, GIFs, commands and community posts can't have them. A message with components needs a non-empty `content`: the plain-text fallback for pushes, search results and older clients. Text components are searchable too.

| Type | Fields | Rules |
|---|---|---|
| `container` | `accent_color?` (0xRRGGBB), `children` | Top level only; holds rows, texts, separators, galleries |
| `row` | `children` | 1–5 buttons, nothing else |
| `text` | `content` | Same markup and limit as a message (2000 characters); mentions in it don't ping |
| `separator` | `spacing?: small\|large` (default small), `divider?` | |
| `button` | `style: primary\|secondary\|success\|danger\|link` (default secondary), `label?` (≤ 80), `emoji?` (one emoji or `custom:<id>`), `custom_id` or `url`, `disabled?` | Label or emoji required. `link` needs an https `url` (no IP hosts, ≤ 512) and no `custom_id`, and opens through the "Leaving Orbital" check; the others need a `custom_id` (1–100 bytes), unique within the message |
| `media_gallery` | `items: [{attachment_id, description?, spoiler?}]` | 1–10 items, each file once. **Files of the same message only**: in `POST …/messages` an `attachment_id` is an `upload_id` of the bot's (it is attached even if not in `upload_ids`), so outside URLs and other users' uploads are impossible. The gallery's files leave the plain file list on clients |
| `text_input` | `custom_id`, `label` (≤ 45), `style: short\|paragraph`, `required?`, `min_length?`, `max_length?` (≤ 4000), `placeholder?` (≤ 100), `value?` | Only inside a `modal` callback |

At most 40 components per message, nesting depth at most 3 (container → row → button). Invalid trees → `400 {code: "invalid", errors: {"components.0.children.1.url": reason}}`. Clients show an unknown type as "This message needs a newer version of the app".

- **Clicks:** WS `text_interaction_component {room_id, message_id, custom_id, ephemeral?, nonce}`. The hub checks that the user can view the channel; that the message is a bot's (or, with `ephemeral`, a bot line this user got) with an enabled, non-link button of that `custom_id`; that the bot can view the channel; the nonce and the per-channel send limit. The bot gets `interaction_create {type: "component", message_id, custom_id, message?, message_ephemeral?}` (`message`: the stored message as the bot sees it). Failures and "didn't respond" come back as a `bot_status` line whose id is the click's nonce. The client keeps the button busy until a line or a dismiss with that id arrives (10 s at most).
- **Modal submits:** WS `text_interaction_modal {interaction_id, custom_id, values: {custom_id: value}, nonce}`. Only the user the form was opened for, within the interaction's 15 minutes, once. Short inputs are folded to one line, paragraphs trimmed; required fields, lengths and unknown fields are checked (refusals: `text_error` with the nonce, shown in the form). The bot gets `interaction_create {type: "modal_submit", custom_id, values, command?, message_id?, message?}`.
- Renderer: `frontend/src/components/textchat/components/MessageComponents.vue` (theme utilities; hooks `orb-bot-components`, `orb-bot-container`, `orb-bot-button`); forms: `components/textchat/components/BotModal.vue` (mounted in `App.vue`), state in `stores/botInteractions.ts`.

### 8.5 Polls

`POST /rooms/{id}/messages {poll}` (or an interaction reply with `poll`) uses `chatstore.NormalizePoll` and the existing deadline and close flow. Per-viewer views (`PublicFor`) are unchanged; the bot sees results like any viewer.

### 8.6 Roles and channels

Bot REST handlers (`botapi/manage.go`) call the same code as the user handlers, with the bot's `Subject`: `PermissionService.CreateRole` / `UpdateRole` / `DeleteRole` / `SetUserRoles` / `SetOverwrite` (manage_roles, the hierarchy, "can't grant what you don't hold") and `RoomHandler.CreateRoomAs` / `UpdateRoomAs` / `DeleteRoomAs` (manage_rooms in the room and category, the same broadcasts and cleanup as the user API). Errors map `ErrRBACInvalid` → `400`, `ErrPermissionDenied` → `403`, `ErrRBACNotFound` → `404`.

- A room the bot can't view, and any direct message, is `404`.
- A bot can never change its own managed role (`PATCH`, `DELETE`, adding or removing it) nor set overwrites on itself or its role: `403`.
- Only the server owner gives a bot another role, so `PUT /members/{bot}/roles/...` by a bot is `403`.
- Overwrites need manage_roles and manage_rooms in the room. An `@everyone` overwrite applies to the bot too, so it can't later undo a deny of a bit it then lacks (as for users).
- Not in v1 yet: category management, voice moderation (kick, move), reordering roles and rooms.

### 8.7 Voice events

`RoomService` reports every join of a new member and every leave (left, timed out, kicked, room deleted) to its observer, the gateway. Bots with the `voice_states` intent and `ViewRoom` on the room get `voice_state_update`; for a room just deleted, the bot's last room list decides. `GET /rooms/{id}/voice-states` lists `{user_id, room_id, muted, deafened, screen_sharing, camera}`. Bots can't join voice.

### 8.8 Presence and badge

- The gateway marks the bot online or offline in the hub's `onlineUsers` (new `Hub.SetBotOnline`), so the member list behaves as for users.
- The user JSON gets `is_bot`. A **BOT** badge shows next to the name in the member list, message headers and the profile popover (`theme-*` utilities, hook `orb-bot-badge`). The popover also shows the description and the privacy policy and terms links.

## 9. Developer portal

Settings → Developer (`frontend/src/components/settings/DeveloperSettings.vue`, page `developer` in `settingsIndex.ts`; deep link `modalStore.openUserSettingsModal("developer")`). Guests see a note instead of the list. Shared pieces live in `components/developer/` (`BotEditor`, `BotAccessPicker`, `BotTokenModal`). A bot's public profile (description, privacy and ToS links) comes from `GET /api/bots/{id}/profile`, open to every member for approved and suspended bots only.

- **Create:** name (the bot's nickname, same rules as users), avatar (existing avatar service), description (≤ 400 characters), privacy policy and terms URLs (https), requested permissions and intents. The bot starts `pending`; the token is shown once in a modal with a copy button.
- **Edit:** all of the above. Requesting more permissions or intents goes to review (§7).
- **Regenerate token:** shows the new token once and closes the live connection (`4011`).
- **Transfer ownership:** to a signed-in, non-guest user, who must **accept** it (notification + a pending transfer in their portal). It can be cancelled before then.
- **Delete:** with confirmation (§10).

API: `/api/developers/bots` (`GET`, `POST`), `/api/developers/bots/{id}` (`GET`, `PATCH`, `DELETE`), `.../token` (`POST`), `.../transfer` (`POST`, `DELETE`), `/api/developers/transfers/{bot_id}/accept|decline` (`POST`). Guests get `403` on all of them. Only the owner may change a bot: checked in the handler (`bots.owner_id`), not only in the UI.

**Docs and AI agents:** the page links the server's own Bot API docs (`/api/bot/v1/docs/llms.txt`, public, no token). Each bot's panel has a "Build it with an AI agent" card: the owner describes what the bot should do (starts from the description, not saved) and copies a prompt for their coding agent (`services/botAgentPrompt.ts`). The prompt names the server, the docs URL, the bot's id, status, approved intents and permissions (wire names) and anything waiting for review, and tells the agent to read the token from `ORBITAL_BOT_TOKEN`. It never contains the token.

**Super admin review:** a "Bots" tab in the Admin panel (super admin only): the pending queue with the owner and requested permissions/intents, approve (optionally with fewer) or reject with a reason, pending permission increases, suspend / unsuspend (closes the gateway with `4003` and removes the commands), edit permissions, delete.

## 10. Deletion

- Deleting a bot erases its user row like an account deletion (`UserRepository.Erase` tombstone; messages stay, shown as "Deleted bot"), deletes its commands, managed role and pending transfer, and closes the gateway with `4012`.
- **Deleting the owner's account deletes their bots** (part of the `eraseStatements` flow in `repository/user.go`).

## 11. Privacy

Bots send user data to third parties (the bot operators): the content of messages that ping them, user ids and names, voice joins, command inputs. Before phase 2 ships, `frontend/src/components/legal/PrivacyPolicy.vue` and `lastUpdated` in `legalInfo.ts` must say so and point to each bot's own privacy policy.

## 12. Phases

| Phase | Content |
|---|---|
| 0 | This spec |
| 1 | Migrations, bot users, developer portal (create, edit, avatar, token, delete, transfer), super admin review, gateway (hello, identify, ready, heartbeats, close codes), presence and badge, refusing bots on login, `/ws`, voice and LiveKit |
| 2 | Ping delivery (mention, role, reply, DM), REST messages, reactions, attachments, polls, rate limits, idempotency, privacy policy update. **Done 2026-12-19**: `GET /me`, `GET /users/{id}`, messages, reactions, uploads, poll close, `POST /dms`. `PATCH /me` is left for later |
| 3 | Slash command registry and 12 h janitor, typed options in the composer, interactions (callback, defer, follow-ups), ephemeral replies. **Done 2026-12-19** (§8.2, §8.3). `command_registry_update` is not sent yet: commands are only removed while a bot is offline, suspended or deleted |
| 4 | Components: validation, renderer, buttons, media gallery, modals with text inputs. **Done 2026-12-20** (§8.4) |
| 5 | Roles, rooms and overwrites; `voice_states`, `members` and `rooms` intents; live permission changes. **Done 2026-12-20** (§3.4, §4, §8.6, §8.7) |
| 6 | Contract golden tests, bot API schemas, an example bot, `scripts/e2e-bots.mjs`. **Done 2026-12-20**: `botapi/contract_test.go` (goldens in `testdata/`, generates `devdocs/schemas.json`, checks `openapi.yaml` and `gateway.schema.json` list every route and event), `devdocs/examples/`, `make e2e-bots` |
| 7 | AI-first external developer documentation, copy-paste prompt for the developer's agent on the bot's page. **Done 2026-12-20**: docs moved to `backend/internal/botapi/devdocs/` and served at `/api/bot/v1/docs/` (§9); `llms.txt` guide, checked by `devdocs_test.go` against every intent, event, callback type, fatal close code and permission bit; "Build it with an AI agent" card and a docs link in the portal |

Code layout: `backend/internal/botapi/` (gateway, REST router, types, dispatcher, golden tests), `backend/internal/service/botservice.go`, `backend/internal/repository/bot.go`, wiring in `backend/cmd/server/main.go`. Frontend: `components/settings/DeveloperSettings.vue`, `components/developer/`, `components/admin/BotAdmin.vue`, `components/badges/BotBadge.vue`, `stores/developer.ts`, `services/api.ts`, `types/index.ts`, the Admin panel tab, the composer command picker, `MessageComponents.vue`, the badge, `EphemeralMessage.vue`.

## 13. Tests (denied paths first)

- The gateway refuses bad tokens and pending, rejected, suspended and deleted bots with the right close codes, and unapproved intents with `4004`.
- A bot never receives a message that doesn't ping it, nor events for rooms it can't view, nor DMs it is not in.
- Bot users are refused by every login path, the user `/ws`, voice joins and LiveKit tokens.
- Portal: guests get `403`; only the owner changes a bot; a transfer needs the recipient to accept.
- A permission increase stays pending until approved; a decrease applies live.
- Role and room actions without the permission, or above the bot's top role, get `403`; a bot can't edit its own managed role.
- Commands: reserved or taken names get `409`; commands vanish after 12 h offline (fake clock) and at once on suspend or delete; invoking without `default_permission` is refused.
- Interactions: no answer in 3 s gives "didn't respond"; a used or expired token gets `404`.
- Ephemeral bot replies are never written to Meilisearch or broadcast.
- Components: media galleries refuse outside URLs and other users' uploads; limits are enforced.
- Golden JSON fixtures for every bot API type and event.
- An end-to-end script with a scripted bot: connect, register a command, a user invokes it, the bot answers ephemerally and publicly with a button, the click arrives as an interaction.

## 14. Decisions on former open questions (2026-12-19)

- A bot **may start a DM** with a user (§8.1).
- A mention added by an **edit is not a ping**, for bots as for users.
- A bot's **attachment quota** is the same as a user's.
- There is **no limit** on how many bots one user may own.
