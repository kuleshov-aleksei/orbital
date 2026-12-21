# Roles & Permissions

Orbital uses a Discord-style permission system. It is enforced on the backend (REST, WebSocket and LiveKit publish grants); the UI only hides what you can't do.

## Roles

- **Owner**: the first non-guest account. Has every permission and can't be kicked or restricted.
- **@everyone**: the base layer for every signed-in user, guests included.
- **Guest**: a system role applied automatically to guest accounts, right above @everyone. By default it denies camera, screen share, uploading soundboard clips and attaching files.
- **Custom roles**: ordered by position, above Guest. Each role sets every permission to allow / inherit / deny. Roles apply from lowest to highest, so a higher role's allow or deny wins. You can only manage, assign or kick members below your highest role, and you can't grant permissions you don't have. A role's color can be used for its members' nicknames.

Upgrading from an older version converts legacy admins to an **Admin** role with their old rights (Manage Rooms, Kick Members, Manage Audio, Manage Soundboard, Upload/Manage Emojis, Manage Messages).

## Permissions

"Role" permissions can be set only on roles. "Role + override" permissions can also be overridden per room or category.

| Permission | Scope | Allows | @everyone default |
|---|---|---|---|
| Administrator | role | Everything; ignores room overrides (owner-only areas like logs excluded) | |
| Manage Roles | role | Create, edit and assign roles below your own; edit room/category permissions | |
| Manage Audio | role | Rename and delete shared (boombox) audio | |
| Upload Sounds | role | Add clips to the soundboard | ✓ (not guests) |
| Manage Soundboard | role | Rename, edit and delete any soundboard clip | |
| Upload Emojis | role | Add custom emojis | |
| Manage Emojis | role | Rename and delete any custom emoji | |
| Submit Themes | role | Send themes to the gallery for review and upload theme images; publishing still needs the super admin's approval ([specs/THEMES.md](specs/THEMES.md)) | ✓ (not guests) |
| Manage Rooms | role + override | Create, edit, delete and reorder rooms and categories | |
| View Room | role + override | See the room, its members and their media state | ✓ |
| Connect | role + override | Join a voice room | ✓ |
| Speak | role + override | Publish microphone audio | ✓ |
| Video | role + override | Turn on the camera | ✓ (not guests) |
| Screen Share | role + override | Share a screen or window | ✓ (not guests) |
| Use Boombox | role + override | Play music through the boombox | ✓ |
| Use Soundboard | role + override | Play soundboard clips to the room | ✓ |
| Listen (bots) | role + override | A bot hears (subscribes to) the voice room it joined; people always hear | |
| Send Messages | role + override | Write in the in-call chat and in text channels | ✓ |
| Add Reactions | role + override | React to messages and vote in polls in text channels; independent of Send Messages, so read-only channels still allow it | ✓ |
| Attach Files | role + override | Upload images, audio and video in text channels | ✓ (not guests) |
| Manage Messages | role + override | Delete other members' messages and files, pin messages in text channels | |
| Kick Members | role + override | Disconnect lower-ranked members | |

Speak, Video, Screen Share, Use Boombox and Use Soundboard are enforced through the LiveKit token: the SFU rejects media the user may not publish. Listen (bots) is enforced through the token's subscribe right.

**Bots and voice:** a bot never gets Connect, Speak, Video, Screen Share, Use Boombox, Use Soundboard or Listen from @everyone, neither from the role nor from an @everyone room override (its denies still apply). It gets them only from its own role (what its owner asked for and the server owner approved), another role it holds, or a room override for one of those or for the bot itself ([specs/BOTS.md](specs/BOTS.md) §7.9).

## Room and category overrides

Each category and room can override permissions for a role or a single member: deny / inherit / allow. They are evaluated like Discord: role permissions → `@everyone` override → combined role overrides → member override, with deny applied before allow at each step.

A room is **synced** with its category until you edit its permissions, which copies the category's overrides into the room.

Changes apply live: members who lose *View Room* or *Connect* are disconnected, and media they may no longer publish is stopped.

## For developers

Permissions are enforced on the backend; the rules (REST, WebSocket, LiveKit publish sources, live updates, denied-path tests) are in [AGENTS.md](../AGENTS.md), section "Permissions (RBAC) must be enforced on the backend".

### Adding a permission — checklist

Besides the bit itself, a new permission touches several easy-to-miss places:

1. `backend/internal/permissions/permissions.go`: the bit, `All`, `Names`, the right `Default*` seed set, and `RoleOnly` for a server-wide (role-only) permission.
2. `backend/internal/storage/migrations.go`: a new migration that ORs the bit into existing roles (`UPDATE roles SET permissions = permissions | X WHERE id = '...'`). Changing `Default*` only affects fresh databases — see the soundboard/emoji grant migrations.
3. `frontend/src/types/permissions.ts`: the bit, a `PERMISSION_INFO` entry (otherwise it never shows in the roles editor), and `ROLE_ONLY_PERMISSIONS` for a role-only permission.
4. If it unlocks an admin panel tab: the tab + default tab in `frontend/src/views/AdminPanel.vue`, the route guard in `frontend/src/router/index.ts` (`requiresAdminPanel`), and `canOpenAdminPanel` in `frontend/src/components/settings/AccountSettings.vue`.
5. A new published LiveKit track needs its source mapped in `PublishSourcesFor` (`backend/internal/service/livekitservice.go`).
6. A voice permission (one that matters only with Connect) goes into `voiceScoped`, and with it into `BotVoiceMask` (`permissions.go`). Otherwise every bot gets it from @everyone as soon as it is in `DefaultEveryone`. Add the case to `TestBotVoiceMask`.
7. Backend tests for the denied path.
