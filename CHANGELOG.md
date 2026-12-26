# Changelog

## 3.20.0 — 2026-12-26

### Upgrading (server owners)

- **Breaking:** the server is no longer run by the first account that signed up. It is run with a superadmin key, entered at `/superadmin`. The backend creates the key on its first start after the upgrade and prints it once in its log: `docker compose logs backend | grep Superadmin`. Save it, because it can't be shown again. To choose your own key or replace a lost one, set `SUPERADMIN_KEY` (at least 32 characters) and restart the backend.
- The former owner's account becomes an ordinary account with the **Moderator** role. It no longer sees private rooms unless a role or room override lets it in, and it can now be deleted like any other account.
- The **Admin** role is renamed to **Moderator** (unless you had renamed it) and gains Manage Roles, Manage Themes and Manage Webhooks. The **Owner** role is gone. Keep any role with Administrator above Moderator: people with Manage Roles can give themselves any role below their own.
- Users, badges, bot review, stats, analytics, debug logs, the security check, network settings, the Wrapped message, emails, app versions and search indexing moved from the Admin panel to `/superadmin`. No role opens them, not even Administrator. The Admin panel keeps roles, audio, soundboard, emojis and themes.
- On a new server nobody can manage roles or rooms until you give someone the Moderator role in `/superadmin` → Roles.
- Removed "Request Logs" from the user context menu.
- The deploy compose file moves to Meilisearch 1.60.2, which upgrades the message database on its next start. Take a snapshot and a dump first.

### Webhooks

- Added webhooks: secret URLs that let an outside service (a build server, Grafana, a script) post into a text channel. Create them from the channel's context menu → Webhooks, up to 10 per channel. The URL is shown once, and "Reset URL" replaces it.
- Tools with a "Discord webhook" option work with the same URL, embeds included. Files can't be sent.
- A webhook can edit and delete its own messages. They carry a **WEBHOOK** badge, and can't mention anyone until you turn on "Allow mentions" for that webhook.
- New **Manage Webhooks** permission, which can also be set per room or category. Moderator has it by default.
- Updated the Privacy Policy to cover webhooks and the superadmin.

### Noise suppression

- Added DeepFilterNet3, the strongest filter for typing, fans and other background noise. RNNoise stays the default, so pick it in the voice settings to use it. It downloads about 13 MB the first time, adds a little delay and uses more battery on phones. If your device can't run it, the app tells you and uses RNNoise or Speex for that call.
- Removed the "LiveKit Native" option, which never filtered anything on a self-hosted server. Anyone who had it selected is switched to RNNoise, the default.

### Updates

- The desktop app now applies most updates after 5 seconds without input, instead of 2 minutes. It waits while a dialog is open or you are typing. Ctrl+R also switches to an update that is already downloaded.
- After this release, updates that need a new desktop installer install and restart the app on their own. If that fails, you get the "Install & Restart" button.
- No automatic update or reload interrupts a call, unsaved theme edits or attachments you haven't sent yet.
- The AppImage now downloads as `Orbital.AppImage`, so updates replace it in place and shortcuts keep working. If you use an older AppImage, download it once more to get this.
- The desktop and Android apps need a full update (new installer or APK) for this release.

### Calls

- Mute and deafen now stay as you set them when a call ends. If a room mutes you because you may not speak there, that ends with the call.
- When you are kicked, lose access or the room is deleted, the app now tells you why the call ended.
- After a short connection loss, the app rejoins the call instead of dropping you from it.
- Fixed the app sometimes quietly rejoining a call after you had been removed from it.
- Closing or reloading the tab, or signing out, now takes you out of the call right away.

### Bots

- The Music bot's visualizer has a fourth style: a flight through a fractal tunnel whose colors pulse on the beat, with karaoke-style lyrics.
- Bots now get one `message_update` when people finish editing a community post together. If the server fails to save a message or an edit, bots are told that it was taken back.

### Fixes

- Fixed a new room order not showing for other people until they reloaded.
- Deleting a category together with its rooms now also deletes the messages and files in its text channels. It is refused if you may not delete every room in it.
- Fixed rooms not moving in other people's room lists when their category was deleted.
- Fixed the "confirm your email" banner not showing right after signing up.
- Fixed a message that could go to the wrong channel if you switched channels while it was being sent.
- Signing out as a guest now also clears cached chats and drafts from the device.

### Theming

- New `orb-webhook-badge` hook on the WEBHOOK badge next to a webhook's name in messages, pins and search results.
- The `orb-bot-components`, `orb-bot-container` and `orb-bot-button` hooks now also apply to webhook messages. Discord embeds show as an `orb-bot-container` panel, and the sender may set the color of its left edge.
- Themes with custom CSS are now reviewed by members with the new **Manage Themes** permission instead of the server owner. Existing themes need no changes.

[Compare with 3.19.0](https://github.com/kuleshov-aleksei/orbital/compare/3.19.0...3.20.0)

## 3.19.0 — 2026-12-23

### Orbital Wrapped

- Added Orbital Wrapped 2026

### Fixes

- Fixed call history sometimes stretching a finished call by hours or weeks, which inflated the numbers in Admin → Analytics. Affected calls that can be recognized are repaired on update: they stay in the history, but with no duration, because the real one is unknown.

### Theming

- Added "Make it with an AI agent" to the Custom CSS section of the theme editor. Copy the prompt into any AI agent that can see images, attach a screenshot of the look you want, and paste the CSS it returns into the field.
- When custom CSS sets `--orb-*` colors, gradients or `color-scheme` in a top-level `:root` rule, the editor now offers "Move to the fields", so the color fields, readability warnings and theme card match. Values the fields can't hold (`var()`, `!important`, fonts, corners) stay in the CSS. A theme with no custom CSS left publishes without review.

[Compare with 3.18.3](https://github.com/kuleshov-aleksei/orbital/compare/3.18.3...3.19.0)

## 3.18.0 — 2026-12-21

### Music bot

- Added the official Music bot. `/play <search or link>` joins your voice room and plays the song or adds it to the queue. Searches go to YouTube. Links work from YouTube, YouTube Music, SoundCloud, Spotify, Bandcamp, Deezer, Apple Music, Twitch and others, and a playlist link adds the whole playlist (up to 100 songs).
- `/skip`, `/pause`, `/resume` and `/stop` work for people in the bot's voice room. `/queue` shows the current song and the next ten to you only.
- The bot posts "Now playing" in the channel where the song was requested. It leaves after 2 minutes with nothing to play, or 30 seconds after the last person leaves the room.
- Optional visualizer (off by default): the bot streams a music visualization as a screen share. Each song gets one of three styles: flowing waveform ribbons, a concert stage, or a spinning vinyl record. The stage and vinyl styles show the lyrics karaoke-style when timed lyrics are found. The bot only renders it while someone is watching.
- Server owners turn it on with `COMPOSE_PROFILES=music` and a `MUSIC_BOT_TOKEN` in `.env`. Hardware video encoding is supported on Rockchip (RK3588) and NVIDIA GPUs.
- Each official bot now has its own privacy policy page at `/legal/bots/<name>`, linked from its profile. The HowLongToBeat details moved from the main Privacy Policy to its own page.

### Bots

- Bots can now join voice rooms, play audio and stream video, shown as a screen share. New `POST`, `PATCH` and `DELETE /api/bot/v1/rooms/{id}/voice` endpoints. The bot then connects to LiveKit with the token it gets back.
- New **Listen (bots)** permission (`listen_voice`) lets a bot hear and watch the voice room it joins. A warning shows when you grant it to a bot.
- Bots never get voice permissions from `@everyone`. They get them only from their own role, another role they hold, or a room overwrite. The bot access picker in Settings → Developer now has a Voice permissions section.
- Bots that only play audio appear as deafened in voice rooms.
- Bot badges now show in voice rooms, on participant cards and on screen shares.
- Updated the Privacy Policy to explain that bots can join voice, and that only bots allowed to listen hear the room.

### Improvements

- Your own screen share now shows how many people are watching it. Click the count to see their names.
- User badges now show in voice rooms, on participant cards and next to names in chat messages.
- The roles list in the user context menu now scrolls, and shows a search box when there are more than five roles.
- In the member list, people now come before bots.

[Compare with 3.17.1](https://github.com/kuleshov-aleksei/orbital/compare/3.17.1...3.18.0)

## 3.17.0 — 2026-12-20

### Bots

- Added bots. They are programs that run outside the server and act in it through the new Bot API. A bot appears in the member list with a **BOT** badge and is online while it is connected.
- New Settings → Developer page. Create bots, choose what each one may do, get its token or make a new one.
- Added "Build it with an AI agent" to each bot. It gives you a prompt for your coding agent that points it to this server's bot docs and lists what the bot may do. The prompt never contains the token.
- The server owner reviews every bot in Admin → Bots before it can connect, approves its permissions and event access, and can suspend it, delete it or mark it as official. Official bots have their own badge.
- Bots can register slash commands with typed options. They show up in the composer's suggestions, and commands with options open a form.
- Bot messages can include buttons, panels, text-input forms and media galleries, as well as polls and replies that only you can see.
- A bot only gets messages addressed to it: mentions of the bot or its role, replies to its messages with the reply ping on, and DMs with it. If the server owner allows it, a bot can also see voice joins and leaves, member changes and room changes, and manage roles and rooms within its permissions.
- Bots can set their own custom status.
- Each bot gets its own role. The role can't be deleted, renamed or given to other members.
- Added the first official bot, HowLongToBeat. `/hltb <game>` or `/howlongtobeat <game>` shows how long a game takes to beat: Main Story, Main + Extra and Completionist.
- Bot developer docs are now served at `/api/bot/v1/docs/`, with an OpenAPI spec, JSON schemas, example bots and an `llms.txt` written for AI agents.
- Updated the Privacy Policy to explain what bots receive, how long bot data is kept, and that the HowLongToBeat bot sends HowLongToBeat only the game name you search for.

### Other

- Added a sample Grafana dashboard, Prometheus alert rules and an Alertmanager config for server owners who use the metrics endpoint.

### Theming

- New `orb-bot-components` hook on the buttons, panels and galleries in a bot message.
- New `orb-bot-container` hook on a panel in a bot message. The bot may set the color of its left edge.
- New `orb-bot-button` hook on a button in a bot message, with `data-style`. These buttons also have `orb-button` and the matching `orb-button-primary` / `-secondary` / `-danger` hook, so themes that already style `orb-button` will style them too.

[Compare with 3.16.2](https://github.com/kuleshov-aleksei/orbital/compare/3.16.2...3.17.0)

## 3.16.0 — 2026-12-19

### Voice and video

- Redesigned the call layout. Streams fill one stage, and a bar along the bottom holds stream thumbnails and the avatars of people without a camera. Click a stream to focus it and move the others into the bar. You can collapse the bar, and the app remembers your choice.
- You can move your own screen share into the bottom bar so it doesn't take up the stage.
- Fullscreen now shows one stream, with your own camera in a small window on top that you can drag.
- The desktop app has its own picture-in-picture window. It always keeps the video's shape, stays on top, and you resize it from the corners. On KDE Plasma Wayland it also stays on top. Other Wayland desktops (GNOME, Sway, Hyprland) need a window rule for that.
- Fixed picture-in-picture freezing in the desktop app when the main window was minimized or hidden.

### Chat

- Unsent messages are now saved as drafts on your device, for each channel. They stay for 30 days and are deleted when you sign out.
- Links to other websites now ask you to confirm before they open. Popular sites such as YouTube, Twitch, Steam and GitHub open right away. Tick "Always trust" to skip the question for a site, and remove sites in Settings → Security → Trusted sites.
- Added a data saver mode in Settings → Data usage. It can be off, on for mobile data only, or always on. While it is on, images, GIFs, videos and link preview images load only when you tap them.

### Other

- The desktop and Android apps now install updates automatically, without asking. They wait until the app is in the background or you have been away for 2 minutes. They never update during a call or while the theme editor has unsaved changes.
- QR code sign-in is now available on phones and in mobile browsers too.
- Server owners can turn on Prometheus metrics with `METRICS_ADDR` (e.g. `:9090`). The metrics include request counts and timings, connected clients, and errors from outside services such as link previews, email and push. See the configuration docs.
- Fixed a rare server bug in how live updates are sent to connected users.

### Theming

- New `orb-voice-stage` hook on the area that holds the call's video tiles. In fullscreen, this area is the element that goes fullscreen.
- New `orb-voice-strip` hook on the call's bottom bar, with `data-collapsed` when it is collapsed. The avatar cards inside it use `orb-voice-tile`.

[Compare with 3.15.3](https://github.com/kuleshov-aleksei/orbital/compare/3.15.3...3.16.0)

## 3.15.3 — 2026-12-18

### Themes

- Custom themes without custom CSS (only colors, gradients, fonts, corner style and background images) are now published to the gallery right away, with no review. Themes with custom CSS still wait for approval.
- Custom themes can now have a second background image for phones and other tall windows.
- Added "Where is this used?" to the theme editor. Each color, gradient and hook has a locate button that shows a preview of the part of the app that uses it. In the floating editor, that part is also highlighted on the real app.
- Fixed see-through themes with a background image: menus, popovers, tooltips, notices, dialogs and full-screen screens now stay solid instead of showing the app's text behind them. Settings on phones now show the theme's background too.
- The app no longer reloads for an update while the theme editor has unsaved changes. The update notice is shown instead.

### Seasonal

- You can now drag the Christmas tree in a call to the left or right. It remembers where you put it.

### Theming

- New `background.portrait_asset` field: an uploaded image shown instead of `background.asset` when the window is taller than wide. It accepts only uploaded theme images, not `builtin:` ones.
- New `orb-toast` hook on the install app, update ready, keep this theme and verify your email cards.
- New `orb-cover` hook on the accept terms and app outdated screens.
- The `orb-settings` hook is now also on the phone settings screen, so CSS that targets `.orb-settings` now applies on phones as well.
- When a theme has a background image and `surface_opacity` below 1, `.orb-menu`, `.orb-popover`, `.orb-tooltip`, `.orb-toast`, `.orb-modal-backdrop > *` and `.orb-cover` now get the solid values of the see-through surface tokens back, and `.orb-settings` gets a solid `bg-primary` color under its copy of the image. Themes that relied on these surfaces being see-through will now look solid there; use custom CSS on those hooks to make them see-through again.
- `orb-typing` is now listed in the editor's hook reference.

[Compare with 3.15.2](https://github.com/kuleshov-aleksei/orbital/compare/3.15.2...3.15.3)

## 3.15.2 — 2026-12-16

Covers the 3.15.1 and 3.15.2 patch releases.

- Added a new ornament to the advent calendar.
- The glow around someone playing a soundboard sound now follows your theme. Custom themes can set it with the new Soundboard color, and the built-in themes have their own matching color. The Default theme keeps the purple glow.
- Theme CSS can now style a call tile while its user plays a soundboard sound with `.orb-voice-tile[data-soundboard]`.

[Compare with 3.15.0](https://github.com/kuleshov-aleksei/orbital/compare/3.15.0...3.15.2)

## 3.15.0 — 2026-12-15

### Themes

- Added custom themes. You can build your own theme in Settings → Appearance: colors, gradients, fonts, corner style, a background image and custom CSS. Every change shows on the whole app right away.
- On desktop, the theme editor opens as a floating panel that you can drag over the app, so you can see your changes on the real interface.
- Added a theme gallery. You can submit your themes for review, and the server owner approves them before they appear for everyone. A new "Submit themes" permission controls this. Everyone except guests has it by default.
- Links to gallery themes in chat now show as a theme card.
- Added new built-in themes: VGUI Olive, Classic 95, Classic XP, Android Archive (with its own wallpaper) and Terminal.
- Built-in themes can now come in several color variants, which you pick from swatches on the theme card. Terminal has Dark, Light, Catppuccin Mocha and Macchiato, Rosé Pine and Rosé Pine Moon, Everforest, Tokyo Night and Nord, plus an Auto option that follows your system's light or dark mode.
- Custom themes with CSS must be confirmed within 15 seconds, or they are undone. Ctrl+Shift+Alt+X resets to the Default theme if a theme breaks the app.

### Settings

- Redesigned settings. They now open in a full window with a sidebar, pages split into sections, and search across all settings. On phones, settings are a list of pages.

### Voice and video

- Screen sharing now uses hardware AV1 or H.264 encoding when your device supports it, with a higher bitrate for sharper streams. Viewers who can't decode AV1 automatically get H.264 instead.
- The camera now sends 1080p with hardware H.264 when available.
- Firefox and desktop Linux keep using VP8 in software.

### Soundboard

- Soundboard clips can now be up to 10 seconds long.

### Chat

- Fixed long direct messages and names stretching the direct messages panel.

### Other improvements

- When someone changes their avatar, everyone connected now sees the new one right away.
- The desktop app needs a full update (new installer) to use hardware AV1 encoding on Windows.

[Compare with 3.14.0](https://github.com/kuleshov-aleksei/orbital/compare/3.14.0...3.15.0)

## 3.14.0 — 2026-12-12

### Installable web app

- Orbital can now be installed from the browser as a web app, with an install banner, an update prompt and a new Web App section in settings.
- Added browser push notifications for chat messages in the installed web app.

### Voice and video

- Improved the grid layout: streams of different aspect ratios now share rows without letterboxing, and tiles keep a readable size.
- You can now hide your own screen share from the grid.
- Avatars in the sidebar now show a green ring while that person is speaking in your call.

### Soundboard

- Reworked the soundboard cooldown: the wait now depends on the length of the clip, and playing many sounds in a row blocks the soundboard for longer each time. The soundboard shows how long you have to wait.
- Added hotkeys for individual soundboard sounds in the desktop app.

### Chat

- Added an "Add reactions" permission. Reacting and voting in polls no longer require permission to send messages, so read-only channels can have reactions and polls. Everyone has it by default.
- Clicking an avatar or a name in a channel now opens the profile card.
- The profile card now opens on the side with more space and closes with Escape without closing the channel.
- Direct messages now show whether the other person is online.
- Fixed squeezed avatars in chat.

### Android

- Notifications now show the sender's avatar and attached images, and use new icons.
- Notifications are no longer cleared right away when the app is open in the background or behind the lock screen.
- Fixed the back button on older Android versions.
- Updated the app to Capacitor 9.

### Other improvements

- New app icons and logo on the web, desktop and Android.
- The desktop and Android apps need a full update (new installer or APK) to get all of these changes.

[Compare with 3.13.0](https://github.com/kuleshov-aleksei/orbital/compare/3.13.0...3.14.0)

## 3.13.0 — 2026-12-09

### Chat

- Added private one-to-one direct messages with blocking and dedicated conversation navigation.
- Added mobile chat gestures: swipe right to return to the channel list or swipe left on a message to reply.
- Added private, temporary command replies and clearer errors
- Added reminder rescheduling, cancellation, and a private `/reminders` list.
- Added customizable typing indicator phrases in profile settings.

### Other improvements

- Added an advent calendar with ornaments you can hang on friends' New Year trees, plus desktop snowfall.
- Added private nicknames for other users.
- Cached third-party profile avatars for more reliable display.
- Custom emoji uploads now accept JPEG images.
- Fixed a race condition in account email handling.

[Compare with 3.12.0](https://github.com/kuleshov-aleksei/orbital/compare/3.12.0...3.13.0)

## 3.12.0 — 2026-12-03

### Mobile chat

- Improved message composition with in-place editing and a long-press Send menu for additional send options.
- Preview, swipe through, select, and crop photos directly from the Android attachment gallery before uploading.
- Improved attachment previews and lightbox swiping with smoother transitions and preloaded neighboring images.
- Android notifications now group messages by conversation and clear when a channel is read on another device.

### Other improvements

- Simplified Discord, Google, and guest sign-in with a nearby Terms and Privacy notice; registration still requires explicit checkbox consent.
- Desktop and Android release builds now start automatically on major and minor version tags, while patch tags skip app builds.

[Compare with 3.11.0](https://github.com/kuleshov-aleksei/orbital/compare/3.11.0...3.12.0)

## 3.11.0 — 2026-12-02

### Community posts

- Create community posts and invite specific users or roles to edit them; contributors appear as co-authors.
- Edit community posts together in real time, with save status, reconnect recovery, and safeguards against lost or conflicting edits.

### Chat

- Expanded Markdown in text channels and in-call chat with code blocks, headings, quotes, lists, tables, inline code, and masked links.
- Mentions and URLs inside code no longer trigger notifications or link previews.
- Pinned messages now have a distinct highlight in text channels.

### Other improvements

- Android offers an available app update again on the next launch if it was dismissed or the download did not lead to an install.
- The welcome screen now shows only voice rooms, with a consistent room order across reloads.

[Compare with 3.10.0](https://github.com/kuleshov-aleksei/orbital/compare/3.10.0...3.11.0)

## 3.10.0 — 2026-11-29

### Android

- **New in-app gallery in the message composer.** ➕ now opens your recent photos and videos instead of a plain file dialog: tap tiles to pick several (numbered in the order you tapped) and press **Attach N** to send them together. Includes a **Camera** tile for a quick photo, video durations, endless scrolling, and **Files** / **Poll** shortcuts in the dock header.
- **iOS-style formats just work.** HEIC/HEIF photos from the camera are converted to JPEG on the device, so they attach from the phone without extra steps.
- **Fixed rendering on Android 14 and older.** The app now draws edge-to-edge with transparent system bars, so the white bars and doubled dark bands seen on some phones (notably Samsung) are gone, and the window shows the app's dark background instead of white while starting up.

### Attachments

- **Swipe through the image lightbox on touch screens.** Swipe left/right to move to the next or previous image (with rubber-banding at the ends), swipe up or down to dismiss — the image follows your finger and the backdrop fades as you go.
- **Mobile lightbox polish.** Larger 44 px controls, the filename on its own line with size and position below it (long names no longer squeeze the buttons), and proper spacing around notches and system bars.

### Fixes

- Camera switch button no longer goes missing: only real cameras are counted (placeholder devices before permission are ignored), the camera list is refreshed once permission is granted, and it is re-checked when you return to the app.
- Duplicate camera enumerations can no longer overwrite the device list with stale results.

[Compare with 3.9.0](https://github.com/kuleshov-aleksei/orbital/compare/3.9.0...3.10.0)

## 3.9.0 — 2026-11-27

### Channels on mobile

- Long-press a channel or category header (or tap ⋯) for a action sheet: create room, rename, mark read, mute/unmute, mentions, move to category, properties, permissions, delete

### Reactions

- Long-press a reaction chip to see who reacted, in one tab per emoji, updating live. Tapping still toggles your own reaction.

### Avatar editor

- Full-screen crop on phones with Cancel/Save always visible, touch-sized handles, previews beside the zoom controls and safe-area padding. Settings shows a camera badge on the avatar instead of relying on hover.

### Emoji

- Bigger picker with a footer that enlarges the hovered emoji, shows its `:shortcode:`, and holds **Add emoji**.
- Hold **Shift** while picking to add several emoji or reactions in a row.
- Emoji-only messages render twice as large.

### Fixes

- Fullscreen no longer gets stuck when the watched camera or screen share ends, its viewer unsubscribes, or you leave the call view. Switching focus while fullscreen keeps it.

### Under the hood

- Desktop releases reuse a pre-warmed Docker build cache
- Capacitor Android libraries 8.6.2; Playwright test image on Go 1.27.4.

[Compare with 3.8.1](https://github.com/kuleshov-aleksei/orbital/compare/3.8.1...3.9.0)

## 3.8.1 — 2026-11-25

**Orbital 3.8.0**

### Account email: verification and password reset

- Email and password accounts now get a "Confirm your email" banner. The link is valid for 24 hours, works once, and can be resent (one request per minute) or dismissed until the next start. Confirming is soft: the account works either way. Accounts created before this release start unconfirmed and see the banner once.
- "Forgot password?" on the sign-in screen mails a reset link (valid 1 hour) to accounts with a confirmed email. The form answers the same way and in the same time range whether or not an address has an account, so it can't be used to find out who is registered.
- Choosing a new password signs you out on every device and signs this one back in. New passwords need at least 8 characters, a number and a special character — the form shows which rules are met.
- A failed send doesn't interrupt anything: it is recorded with its SMTP error in Admin → Emails, and the banner offers "send the link again".

### Password and email change (Settings → Security)

- **Change password**: confirm with the current password. Every other device is signed out (this one stays), reset links are invalidated, and a verified email gets a "your password was changed" notice with no link to click.
- **Change email**: confirm with the password. Nothing changes until the link mailed to the new address is opened (24 hours); the address then counts as confirmed.
- If the old address was confirmed, it receives a "your email was changed" notice with a 7-day "this wasn't me" link. Opening it restores the old address, asks for a new password and signs you out everywhere.
- Without SMTP configured on the server, email is disabled: no banner, no "Forgot password?" and email changes apply immediately (unconfirmed).
- The Privacy Policy now lists the email relay, what account emails contain, and the 30-day mail log.

### Server setup for email

- Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD` and `SMTP_FROM`. TLS is mandatory: STARTTLS on 587/2525/25, implicit TLS on 465 (`SMTP_TLS` to force one, `SMTP_AUTH` for PLAIN/LOGIN, `SMTP_CA_FILE` for a private CA).
- `EXTERNAL_URL` must be the public web address — links in the emails point there. Leaving `SMTP_HOST` unset keeps email off.
- For development, `make mail-up` starts a local Mailpit (SMTP with STARTTLS on :1025, UI on :8025) and creates its certificate.

### Windows: app audio in screen shares

- The desktop app now captures audio with the Windows process loopback API through a new helper, so it no longer depends on the default playback device. Exclusive-mode devices, 7.1/virtual endpoints and Bluetooth headsets switching profiles no longer break it.
- The share dialog offers three audio choices: **Off**, **System (without Orbital)** — everything except the call's own voices, so viewers hear no echo — and **One app**, picked from a list of apps that are playing audio (with a refresh button, and "(silent)" marked).
- Sharing a window preselects the app that owns it. Only one app is captured at a time; protected (DRM) audio is silent.
- If the shared app quits mid-share, the video keeps going and a warning explains that audio stopped. On systems without the API (older Windows 10) Orbital falls back to Chromium's system loopback, which can still fail as before and then shares video only.
- Needs Windows 11 or Windows 10 2004+. The README known-issues section now describes the real behaviour instead of blaming headset drivers.

### Interface scale on handhelds (desktop app)

- New **Settings → Application → Interface scale** with Auto and 100% / 125% / 150% / 175% / 200%.
- Auto detects a Steam Deck (LCD and OLED) or Lenovo Legion Go and scales so the desktop layout keeps at least 1024 CSS px of width — 125% on the Deck, up to 200% on the Legion Go. Other machines stay at 100%.
- The scale is reapplied on every page load, so it survives over-the-air frontend updates.

### Under the hood

- Meilisearch 1.57.0, with `MEILI_UPGRADE_DB=true` in the deploy compose file so the index migrates on the next start (snapshot and dump first).
- Electron 45.3.3, livekit-client 2.24.1, LiveKit protocol 1.54.1 and other dependency updates.
- The desktop shell API moved from 3 to 6: audio capture and UI scaling need the new installer, not just an over-the-air frontend update.

[Compare with 3.7.1](https://github.com/kuleshov-aleksei/orbital/compare/3.7.1...3.8.1)

## 3.7.1 — 2026-11-23

### Polls in text channels

- Create a poll from the composer's ➕ menu: a question (up to 300 characters) and 2–10 answers (up to 100 characters), with custom emojis supported.
- Options: multiple answers per voter, anonymous voting (nobody sees who picked what), and allowing voters to change or retract their vote.
- Set an end time — 1 hour, 1 day, 3 days, 1 week or a custom date up to 31 days ahead — or leave the poll running until it is ended.
- Single-choice polls vote on tap; multiple-choice polls are ticked and submitted. Results (percentages and vote counts) stay hidden until you vote, and voters per answer are listed for public polls.
- End a poll early if you created it or moderate the channel. When a poll ends, a message announces the winner, a tie or that no votes were cast, and push notifications carry the result.
- Polls can be created while offline and are sent when the connection returns; live votes and results update for everyone immediately. Polls can't be edited, but they can be pinned — the pins panel shows their question.
- Poll questions and answers are searchable like message text.

### Account deletion

- Delete your account yourself in Settings → Security → Delete account, on desktop and mobile. Password accounts confirm with the password; OAuth and guest accounts confirm by typing their nickname.
- Deletion removes your profile, email, avatar, sign-in sessions, push tokens, notification settings, reminders, diagnostic logs and every file you uploaded. Messages, reactions and poll votes you posted stay visible as "Deleted user". Call history is kept for usage statistics but is no longer linked to you.
- You are signed out on every device, leave the current call, and disappear from other members' lists at once. Your nickname becomes available for a new account.
- The server owner's account cannot be deleted, and deleting an account cannot be undone.
- Removing users in the admin panel and "delete all guests" now erase those accounts the same complete way.
- The Privacy Policy now describes exactly what is deleted and what is kept, and points to the in-app delete button instead of emailing a request.

[Compare with 3.6.0](https://github.com/kuleshov-aleksei/orbital/compare/3.6.0...3.7.1)

## 3.6.0 — 2026-11-20

### New: profile badges

- Super admins get an Admin → Badges tab: upload badge art (PNG, GIF or WebP up to 512 KB; stored as WebP, scaled to 256 px, animation kept), edit name (48 characters) and description (200), replace the image or delete the badge together with everyone's awards.
- Award badges to members from the same tab (search the member list, set the full badge set at once). Changes reach every connected client live (`badges_updated`, `user_badges_updated`).
- Settings → Profile has **Displayed badge**: the one badge shown next to your nickname in the member list — a specific badge, or **Automatic** (your newest award).
- The profile card lists every badge a user holds; hovering any badge shows its name, description and award date.
- Definitions, awards and images are part of the offline cache (images load through the on-device media cache in the desktop and Android apps).
- Endpoints: `GET /api/badges`, `GET /api/badges/assignments`, `GET /api/badges/{id}/image`, `PUT /api/users/me/displayed-badge`; mutations are super-admin only.

### New: Terms of Service and Privacy Policy

- New documents with public pages at `/legal/terms` and `/legal/privacy` (no sign-in needed; `/legal/privacy` is the store privacy URL). In the app they open in a modal, so a half-filled form survives.
- Consent is explicit on every way in: the checkbox (unchecked by default, "I am at least 16 and agree…") gates Create account, Discord, Google and Continue as guest.
- Accounts created before the documents, plus OAuth and guest sign-ins, get a "Before you continue" gate over the app until they accept or sign out. Acceptance is stored on the user (`users.accepted_terms_at`); a new `POST /api/auth/accept-terms` records it.
- Instance details (contact emails, service URL, minimum age) live in `legalInfo.ts`: a fork must replace them, since the texts describe this deployment.

### New: GIF search in text channels

- A GIF button next to the emoji one opens a picker with debounced search, trending when the field is empty, infinite scroll and a retry on rate limits. Footer says "Powered by KLIPY".
- A picked GIF waits as a chip above the composer and goes out with the message; a GIF-only message needs no text. Each viewer loads the media straight from the provider (no re-hosting, no S3, no quota), and messages store only a validated reference: known provider, `https` URLs on the provider's own domain, bounded id, dimensions and title.
- Rendering falls back to the still image and honours **Reduce emoji motion** (with a play button); a GIF the provider removed shows "GIF unavailable". Reply previews and pushes say "GIF".
- Off by default: set `CHAT_GIF_PROVIDER` (`klipy` or `giphy`) and `CHAT_GIF_API_KEY` (a client key, handed to signed-in users via `GET /api/chat/gif-config`); `CHAT_GIF_RATING` applies to Giphy. Without them the button never appears.

### New: emoji/GIF panel on mobile

- On the mobile layout the pickers dock under the composer as a sheet with **Emoji** / **GIF** tabs instead of floating over the chat: drag the handle to make it taller or pull it down to close, Escape closes the panel before the channel, and each tab keeps its search, scroll and loaded pages. The typing hint hides while the panel is open.

### Improvements

- Soundboard: a participant's card glows purple for as long as their clip plays (a 3 s fallback while the clip length is still loading).
- Emoji picker cells show an enlarged hover preview with the emoji name after a short delay; reaction previews use the same card and read like "You and Alice reacted with thumbs up" (up to 15 names, then "N more").
- Copy image to the clipboard: from the lightbox (button or Ctrl/Cmd+C) and from an attachment's menu. The image is re-encoded to PNG when needed and fetched from a new same-origin `GET /api/attachments/{id}/file`; hidden in the Android app, whose WebView cannot write images.
- Android: GIFs, stickers and other images committed by Gboard are attached to the message like picked files. Reception is enabled only while the composer is focused and files are still uploaded through the normal flow.

### Fixes

- Audio no longer reaches listeners in the left ear only: the mic is captured and published as mono (`forceStereo: false`), RNNoise/Speex run mono, and a processor left over from a previous room is stopped before publishing.
- `/remindme` and chat-search date filters now resolve the sender's IANA zone: `time/tzdata` is embedded, so the alpine runtime image (no `/usr/share/zoneinfo`) stops silently falling back to UTC. An unknown zone is logged instead of ignored.
- GIF messages no longer expand after their bytes arrive and push the newest message out of view; content that finishes loading keeps the list pinned to the bottom if you were there.
- Over-the-air updates: staging and bundle cleanup are serialized and cleanup never deletes the bundle being written, each blob is retried up to 3 times, and a staged bundle is verified to contain its index and manifest. A failed stage now retries instead of escalating to a full installer/APK download — only a newer shell or an unreadable feed does that.

### Infrastructure

- Halloween 2026 is retired: the pumpkin studio, minigame, leaderboard, admin tab, balance harness and roughly 50k lines of assets are gone, and the Docker images no longer copy the balance tools.
- `shell-api.json` is bumped (Electron 3, Android 5): this release ships a full native update for the desktop and Android apps (badge media-cache keys, the Android keyboard plugin, OTA fixes).
- `make test-ota` now also runs the OTA and app-update store tests; a new `make ota-reset` clears local desktop OTA state for testing. Renovate runs Fridays at 16:00 and 23:00.
- Docs: CHAT_SYSTEM.md §7.17 for GIF search, refreshed OTA test plan and S3 migration notes, and AGENTS.md rules for the legal documents, `time/tzdata` and emoji handling. New tests cover badges, GIF search (mocked provider, so CI needs no key), clipboard copy, keyboard images and OTA staging.

[Compare with 3.5.0](https://github.com/kuleshov-aleksei/orbital/compare/3.5.0...3.6.0)

## 3.5.0 — 2026-11-18

### New: slash commands in text channels

- `/random`, `/vrandom`, `/d20` and `/remindme` run on the server inside `text_message_send`, so every viewer sees the same result. The command text stays in the message (still searchable), the outcome goes in a new `command` field. Command messages can't be edited (an edit can't re-roll), unknown `/words` are plain text, and bad arguments get a usage line that the next send clears.
- `/random` → 1–100, `/random N` → 1–N, `/random A B` → A–B; anything else is a list of options (split by commas if present, else whitespace, `"quotes"` keep spaces; up to 50 options). `/vrandom` takes the same arguments with a spinning wheel of 2–24 segments: it spins for messages that arrive live, shows the landed segment in history, and has a replay button. `/d20` flags 1 and 20 as Critical Failure / Critical Success.
- `/remindme <time> [note]` accepts `2h`, `30min`, `2d6h`, `1w`, `2m`/`2mo` (months), `1y`, `19.11 [14:00]` (09:00 by default), `19.11.2027 14:00`, or `14:00`. Times are read in the sender's time zone (sent with the message) and must be 1 minute to 1 year ahead; 25 pending reminders per user.
- A due reminder (checked every 15 s, including ones that came due while the server was down) is posted by the `system` sender as a reply to the `/remindme`, pinging its owner even in a muted channel. The owner may delete the fired reminder; deleting the `/remindme` cancels it; it is dropped if the channel is gone or the owner lost access.
- Typing `/` in the composer opens a command list with descriptions. Commands can't carry attachments. Push notifications describe the result ("rolled a d20: 20 — Critical Success", "picked X", or the reminder note).

### New: a sign-in session per device

- Settings → Security lists every signed-in device: platform icon, readable name ("Chrome on Windows", "Orbital desktop on Linux", "Orbital for Android 3.5.0"), IP, sign-in date, last activity and a **This device** badge. **Sign out** ends one device; **Sign out of all other sessions** (with a confirmation) ends the rest.
- Logging out now ends only the current device instead of revoking every token of the account.
- A device signed out from elsewhere has its sockets closed with code **4401** and stops reconnecting instead of retrying; the push tokens it registered are dropped with it.
- Every token now carries a session id (`sid`). Tokens issued before this release are moved onto a session on the next start, so they show up in the list and can be signed out on their own.
- New endpoints: `GET /api/auth/sessions`, `DELETE /api/auth/sessions/{id}`, `POST /api/auth/sessions/revoke-others`.

### New: crop/rotate and spoilers for attachments

- The crop button on a composer image tile opens an editor: quarter-turn rotation, a draggable/resizable crop box with Free/1:1/4:3/3:4/16:9/9:16 presets, rule-of-thirds guides, and **Reset to original**. The edit is re-encoded in the source format and then goes through the normal compression (or HD); the unedited file never leaves the device. GIFs and animated WebPs can't be edited.
- Images and videos can be marked as a spoiler: a blurred cover with a **SPOILER** label stays until that viewer clicks it. The lightbox never pages onto an unrevealed spoiler, and thumbnails in file/search views stay blurred.
- The flag travels as `spoiler_ids` in `text_message_send` and is stored on the attachment; it can't be changed after sending. Edited tiles show an **Edited** badge.

### Improvements

- Users who are online only from the Android app get a phone icon next to their name in the user list (a web or desktop session hides it, as in Discord). The flag is also on `PublicUser` (`mobile`) and survives the linger window before a disconnected user is marked offline.
- `@` autocomplete now offers only users who can see the open channel, using the same viewer list as the user sidebar, so nobody gets mentioned who would never see the message.

### Fixes

- Opening the on-screen keyboard on Android, or growing the composer, no longer pushes the newest messages under it: the list stays at the bottom if you were there, otherwise the message at the bottom edge keeps its place.

### Infrastructure

- The deploy compose pins the `orbital-network` bridge to `172.31.240.0/24`, so the stack can't collide with whatever subnet Docker picks on the host.
- Docs: CHAT_SYSTEM.md §7.16 for slash commands, plus crop/spoiler sections. New tests for commands, reminders, sessions, spoilers and image edits, and an e2e spoiler pass.

[Compare with 3.4.0](https://github.com/kuleshov-aleksei/orbital/compare/3.4.0...3.5.0)

## 3.4.0 — 2026-11-16

### New: link previews in text channels

- Links in messages now get a Telegram/Discord-style card with the site name, title, description and image. Up to 3 links per message, images are proxied through the server (`GET /api/embeds/{id}/image`).
- YouTube links get a thumbnail with a play button and play inline (`youtube-nocookie.com`) after a click; the card still appears when the page itself can't be fetched.
- Previews are built by the server, so viewers' IPs never reach third-party sites. Private/loopback addresses are refused, and results are cached (24 h for hits, 1 h for failures) so the same link isn't fetched twice.
- Links inside `||spoilers||` and `<https://…>` get no preview. Editing a message keeps the previews of links that are still there and drops the rest.
- The author (or anyone with `ManageMessages`) can remove previews with the ✕ on the card; the message never gets them again. New `text_message_suppress_embeds` WS message, `CHAT_LINK_PREVIEWS_ENABLED` to turn the whole feature off.

### New: outbound proxy for the server

- Admin → **Network**: the server's own requests to the internet (link previews today) can go through an `http`, `https`, `socks5` or `socks5h` proxy, with optional `user:password@`. Stored in the database, not the environment.
- Passwords are shown masked (`xxxxx`) and saving the masked form keeps the stored one; there is a **Test** button that fetches a URL through the proxy before you commit to saving it.
- The private-address protection stays: with a proxy set, targets are still resolved and refused unless every address is public, redirects included.

### New: over-the-air frontend updates

- Electron and Android now download only the changed frontend files, content-addressed, and switch to a new version without a reinstall. A native installer/APK update runs only when the release actually changed the shell.
- When a bundle is ready, an "Orbital X is ready. Reload to update." toast appears with **Reload**/**Later**. It is never applied during a call, and otherwise applies itself after 10 minutes hidden, 30 minutes idle, or on the next launch.
- Safety net: the new bundle has to confirm it booted within 30 s. A bundle that crashes, fails to load or doesn't confirm is marked bad and the app falls back to the bundled version.
- Rollout starts from this release: clients get OTA after one native update to a build that contains it.

### New: smarter image uploads

- Images are compressed in the browser before upload (WebP, long edge ≤ 2560 px) and the server applies the same rule to whatever arrives, so uploads are much lighter without visible loss. GIFs and animated WebPs are kept untouched, and a slow encode (10 s) falls back to the original.
- Every image upload has an **HD** toggle to send the original instead. Switching re-uploads it, and the composer shows the bytes actually sent.
- Storing a WebP that is already small enough only strips metadata (EXIF/GPS) instead of re-encoding it, so a client-compressed image isn't compressed twice.

### Improvements

- Hovering a reaction shows its preview: the emoji at 2× size, its shortcode and everyone who reacted ("You" first, "and N more"). It also opens on keyboard focus, flips below when there's no room above, and is left out on touch (the long-press sheet covers that).
- Admin panel redesigned: grouped sidebar sections with icons, a mobile horizontal strip, and the open section kept in the URL (`?tab=`), so a reload or a shared link lands where you were. The tab is dropped automatically if permissions change.
- Better debug logs around joining and connecting: connect failures now log the elapsed time, and leaving a room logs the leave and the removal reason, which is what ends up in the logs users send us.

### Fixes

- Leaving a room no longer looks like being kicked: the server's own removal on leave is recognized as a manual leave, so it stops the reconnect loop instead of surfacing a connection failure. A duplicate `room_user_left` echo no longer triggers a second cleanup while the leave is still in flight.
- A room switch now always resets the "leaving" state, so a removal afterwards is reported as a kick again.

### Infrastructure

- `shell-api.json` records the native shell API of Electron and Android. It is bumped whenever the shell changes; `scripts/check-shell-api.sh` enforces that in `make lint` and in a pre-commit hook (installed by `make install` / `make hooks`).
- OTA manifests (`ota-electron.json`, `ota-android.json`) are generated by the Electron and Android builds and promoted together with `latest.yml` behind the same draft-release gate. `make test-ota` runs the update-decision and manifest tests.
- Added an end-to-end pass for link previews and the outbound proxy to `make e2e-textchat` (`E2E_PROXY_URL` to check a preview through a real proxy), plus tests for image compression, embed caching and the proxy setting.
- Docs: OTA and shell API in `docs/notes/MIGRATION_TO_S3.md`, manual test plan in `docs/notes/OTA_TEST_PLAN.md`, embeds and proxy sections in `docs/specs/CHAT_SYSTEM.md`.

[Compare with 3.3.0](https://github.com/kuleshov-aleksei/orbital/compare/3.3.0...3.4.0)

## 3.3.0 — 2026-11-15

### New: offline mode

- The app now works on a broken link instead of freezing: a reachability state (`connecting | online | offline`) is fed by every API request and the global socket, shown in the sidebar header and a "Connecting to the server…" pill with a **Retry** button.
- On-device snapshot (IndexedDB, per user, cleared on logout) of rooms, categories, users, permissions, resolved custom emojis and the newest 50 messages of every opened channel — shown instantly on launch and while the server is unreachable, replaced as soon as fresh data arrives.
- Text message outbox: messages written offline (or while the socket drops) are queued on disk, shown as "Waiting for connection" with **Discard**, and flushed on reconnect at a safe rate. Every send carries a client nonce, so a resend after a lost echo never duplicates the message.
- Deadlines everywhere a spinner used to hang: 15 s per API request (uploads exempt), 10 s WebSocket handshake, 25 s LiveKit join, 20 s room switch. A failed join shows a Retry banner, and clicking the room again retries.
- Leaving a room offline now succeeds locally instead of blocking; the room list refreshes quietly when a cached copy is on screen.

### New: on-device media cache

- Chat attachments and custom emoji images are cached on disk on desktop and Android: images after one load, audio/video once every byte has been buffered, served through a custom protocol with Range support so seeking works offline.
- 1 GB LRU with eviction, 100 MB per-file cap, partial downloads discarded after 10 minutes idle; the renderer skips the presign request for cached keys, and evicted keys fall back to the network.
- Custom emoji image URLs include the image version, so re-encoded emojis are cached anew. Media cache is cleared on logout.

### New: text channel push notifications

- Android now gets a push for **every** message in a channel the user can see and hasn't muted, not only mentions — still only when none of their sessions is active.
- Per-channel 60 s cooldown: the first message pushes a preview, further messages are summed up as "6 new messages from Alice and Bob" (replacing the preview), and reading the channel resets the count. A separate **New messages** notification channel keeps mention pushes distinct.
- Muted channels get nothing; `no_mentions` channels get ordinary message pushes. Push text is plain: custom emoji are dropped, an emoji-only message reads "sent an emoji".

### Improvements

- Users in a voice call with an open mic (unmuted, not deafened) count as active: no push notifications and no "Away" status while talking, regardless of input.
- Android: the ongoing call notification now has mute and deafen buttons, driven by the same toggles (permissions, sounds, presence) as the in-app controls.
- Mobile: long-press a message for an action sheet with recent quick reactions, reply, edit, pin, copy and delete; the emoji picker docks to the bottom of the screen, and the desktop hover toolbar is replaced there.
- Attachment lightbox: pinch/zoom, drag-to-pan, mouse-wheel zoom, double-tap toggle, progressive thumbnail → original load, and the Android back button closes it.
- Mobile editing: Enter inserts a newline and explicit **Save**/**Cancel** buttons replace the desktop hints.

### Fixes

- Joining a room no longer leaves stale LiveKit sessions and listeners behind: superseded, timed-out or cancelled joins disconnect their room, and no mic publish, join sound or state write happens from an abandoned attempt.
- A failed room switch can no longer leave the previous room active (the call view kept a LiveKit session for the wrong room).
- Room joins release their WebSocket after a failure instead of retrying `join_room` in the background.
- Attachments are disabled in the composer while offline, with an explicit hint instead of a silent failure.
- Media load failures now log the error code, network state and buffered ranges, making cache/URL problems diagnosable.

### Infrastructure

- Renovate is configured for the repo: grouped non-automerge updates, majors-only bumps for base images and pnpm (so the Docker cache isn't busted weekly), a custom manager keeping pnpm pins in Dockerfiles and CI in step, and `pion/rtp` held below v2.
- Dependency refreshes: Node 26.13, pnpm 12.18, Playwright, Go modules, Android Gradle plugin/build-tools 36, and `proguard-android-optimize`.
- `make check` now typechecks the Electron sources as well.
- New Playwright offline suite simulates an unreachable server with `page.route`/`page.routeWebSocket` (cached channels, queued messages, flushed outbox).
- Docs: offline behaviour and media cache notes in `AGENTS.md`, updated push/spec sections in `docs/specs/CHAT_SYSTEM.md`.

[Compare with 3.2.2](https://github.com/kuleshov-aleksei/orbital/compare/3.2.2...3.3.0)

## 3.2.2 — 2026-11-14

Fix content type for built apps

[Compare with 3.2.0](https://github.com/kuleshov-aleksei/orbital/compare/3.2.0...3.2.2)

## 3.2.0 — 2026-11-14

### New: Android app

- Android app (Capacitor, same frontend) with a phone-first layout: edge-to-edge screen, safe-area padding, compact touch targets, native back button (closes drawers → leaves the room view → minimizes, never drops the call).
- Sign in with Discord or Google. OAuth comes back through a deep link carrying a one-time code, redeemed at `/api/auth/exchange` with a PKCE verifier.
- Calls keep running when the app is minimized or the screen is locked: foreground service with an ongoing call notification, plus wake/Wi-Fi locks so the mic and sockets survive.
- Pull-up call sheet: mute, deafen, camera, camera flip, screen share (where supported), soundboard, leave, and audio quick settings (input device, noise suppression, echo cancellation, auto gain).
- Mention push notifications (FCM): tapping one opens the channel and message. Devices register on login and unregister on logout. A push is only sent when none of the user's sessions is active (visible and used in the last 10 minutes).
- In-app update prompt (on launch, on resume, every 6 hours, never during a call) with a direct APK link; the APK is also listed on the download page.
- Optional hard minimum version, set by a superadmin in **Admin → App versions**: older apps get `426` on API calls and WebSocket close `4426`, and show a blocking update screen with a download button and retry.

### Improvements

- Redesigned sign-in screen: single form column on phones, OAuth providers side by side, guest entry, and QR sign-in (desktop) behind a link.
- Redesigned channel list: flat rows with a lighter active state; the open text channel and the joined voice room are both highlighted.
- Sidebar header shows the Orbital brand and a live presence summary ("N online · M in voice").
- Away status: users who are online but have no session in use are shown as away, updated live over `user_status` events.
- WebSocket connections now recover immediately when the page/app becomes visible or the network returns, instead of waiting out the reconnect backoff.
- Restyled mobile user panel, and the text composer no longer autofocuses on Android (no keyboard covering half the channel).

### Fixes

- Soundboard and Halloween game sounds play again: sprite URLs were incorrectly resolved against the backend host, which only serves the API.
- Push notifications wait for the real idle timer (10 minutes of no input, visible page counts as active even when unfocused) instead of firing while the user is still looking at the app.

### Infrastructure

- The Android APK is built and signed in the same CI job as the desktop apps, attached to the GitHub release and uploaded to S3 as `Orbital-<version>.apk`; `versionCode` is derived from the tag.
- Release pruning now removes old APKs from the update bucket alongside the desktop artifacts.
- `make build-android`, `build-android-dev` (dev app against dev machine), `dev-android` (live reload), plus a JDK 21 preflight check.
- `GET /api/releases/latest` returns `android_url` and `android_min_version`, so the download page and in-app updater share one source of truth.
- `scripts/activate.sh local|mobile` switches `.env` profiles by symlink without clobbering a real `.env`.
- Docs: OAuth flows (including app deep links), Android signing, Android update/minimum-version rollout, and mobile development notes.

[Compare with 3.1.3](https://github.com/kuleshov-aleksei/orbital/compare/3.1.3...3.2.0)

## 3.1.3 — 2026-11-12

Three patch releases of polish on top of text channels, mostly around custom emojis.

### Custom emojis

- Raised the custom emoji library limit from 200 to 2000, configurable with the new `EMOJI_MAX_CUSTOM` setting.
- The emoji picker no longer downloads the whole library: the Server section is paged in as you scroll, and the grid is virtualized so a big library stays fast.
- Emoji search now runs on the server across the entire library, so emojis outside the loaded pages are found too; emojis already loaded still match instantly.
- Inline custom emoji images load lazily, and `:shortcode:`s in existing text resolve on demand.
- Batch upload: select or drop several images at once, each pre-named from its file name, with per-file progress, per-file errors and a retry for the ones that fail.
- The upload modal warns when a batch exceeds the remaining library slots and flags duplicate names inside the batch.
- Server owners (super admins) are no longer rate limited when uploading emojis.
- Duplicate emoji names are cleaned up: emojis sharing the same `:shortcode:` are renamed automatically on startup (the oldest keeps its name, the rest get `_01`, `_02`, …), and new uploads or renames that collide are rejected.
- The admin emoji panel pages the list on scroll, shows used/max slots and keeps working with a library of thousands.
- Added `scripts/webm-to-webp.sh` to convert WebM stickers into animated WebP files that the uploader accepts.

### Text channels

- Added a send button to the composer; it appears as soon as there is text or an attachment.
- Editing a message resolves `:shortcode:`s typed into the edit box, even when that emoji wasn't loaded yet.

### Under the hood

- Docker base images are now pinned to Alpine 3.24 instead of `latest`.
- Electron builds bundle the app once and package Windows and Linux from that single build, with cached pnpm stores for faster releases.
- Deploys only back up data for major/minor updates (or when forced); patch releases skip the backup, keep the build cache trimmed instead of wiped, and retain the previous image for rollback.

[Compare with 3.1.0](https://github.com/kuleshov-aleksei/orbital/compare/3.1.0...3.1.3)

## 3.1.0 — 2026-11-12

The big one: Orbital now has persistent, Discord-style text channels alongside voice rooms.

### Text channels

- Added text channels (rooms with `type: "text"`) with persistent history stored in Meilisearch.
- Message editing (with an "edited" marker) and deletion
- Emoji reactions with a quick-reaction bar and recently used reactions.
- Markup support: **bold**, *italic*, ~~strike~~, ||spoiler||, autolinked URLs, custom emoji tokens and @user / @role mentions.
- Mention autocomplete plus clickable mentions that jump to the message.
- Typing indicators, unread badges and read-state tracking per channel.
- Message pins, with a pins panel and moderation through the new `ManageMessages` permission.
- Per-channel notification settings: mute, mention-only or all messages, with a synthesized mention ping and configurable mention sound.
- Chat search with filters: `from:`, `in:`, `mentions:`, `before:`, `after:`, `during:` and `has:` (photo/video/audio/file).
- Message grouping, spoiler reveal, deleted-user handling, and message caching while a channel loads.
- Channel list shows locked channels the user cannot read, and the member list only lists users with read access.
- Added a close-chat button, a back button in the admin panel, and mobile layout improvements for the composer, search and attachments.
- Message length limit of 2000 characters, counting a custom emoji as a single character

### Attachments

- File attachments in text channels: images, video, audio, and generic files with drag-and-drop, paste and picker uploads.
- Image lightbox and thumbnail tiles, inline video/audio players, PDF/other-file content modal, and per-attachment menu (download, copy link, protect, delete).
- Attachments live in S3-compatible storage (Garage); access uses presigned URLs so the API stays Bearer-only.
- Per-user storage quota with automatic eviction of the oldest unprotected files, plus a protect toggle.
- New "My files" page showing storage usage, protected/pending files and protections.
- Added the `AttachFiles` permission (overwritable per room/category) to gate uploads.
- Server-side MIME sniffing so uploads cannot lie about their type.

### Search indexing and semantic image search

- Image contents are indexed through an Immich ML service: OCR for text in images and CLIP embeddings for meaning-based search.
- Search results now show attachment thumbnails, and image search supports semantic matches with a configurable score threshold.
- Added an admin "Search indexing" panel with live status, document/vector counts, model info and a reindex action.
- Added `CHAT_ML_*`, `MEILI_*` and `CHAT_MEDIA_S3_*` configuration; new `make meili-up`, `make garage-up` and `make ml-up` development helpers.

### Roles and profiles

- Users can now pick which of their roles colors their name; the choice is stored server-side and updates live.
- Profile settings were split out of account settings into their own settings page.

### Admin and moderation

- Added an upload button to the soundboard admin panel.
- Added index management to the admin panel and a config endpoint exposing feature availability to the frontend.

### Infrastructure and docs

- Deploy workflow now takes a backup (Meilisearch snapshot and S3 data) before releasing, with a pruning script for old backups and a backup/restore guide.
- Restructured the README and expanded configuration and chat documentation.
- Added an end-to-end text chat script and expanded backend/permission test coverage.

[Compare with 3.0.0](https://github.com/kuleshov-aleksei/orbital/compare/3.0.0...3.1.0)

## 3.0.0 — 2026-11-10

### Highlights
- **Discord-style roles and permissions (RBAC)** — roles with allow/inherit/deny permissions, per-room and per-category overrides, and enforcement on REST, WebSocket and LiveKit.
- **Soundboard** — a shared library of short clips with a waveform trimmer and loudness normalization, playable by everyone in the call.
- **Custom emojis** — uploadable server emojis (static and animated) usable in statuses, room names, soundboard clips and the emoji picker.
- **New lobby** — the welcome screen is now a "what's happening right now" page with active rooms, online people and a mic check.

### New Features

#### Roles & permissions
- New **Roles** tab in the admin panel: create, reorder, recolour and delete roles, with a tri-state editor (✓ allow / *inherit* / ✕ deny) and a live nickname colour preview.
- Every role carries a permission bitfield. Roles apply bottom-up by position, so a higher role's allow or deny wins. `@everyone` is the base layer, `Guest` sits right above it and applies automatically to guest accounts, and `Owner` is held implicitly by the super admin.
- 19 permissions across server, room and voice scopes: administrator, manage roles/rooms/audio, upload & manage sounds, upload & manage emojis, view room, connect, speak, video, screenshare, send messages, kick members, use boombox, use soundboard (plus reserved `mute_members` / `move_members`).
- **Room and category overrides** for a role or a single member, evaluated like Discord: role permissions → `@everyone` overwrite → combined role overwrites → member overwrite, with deny applied before allow. Rooms start **synced** with their category; editing a room's permissions copies the category set into the room, and the modal can sync them back.
- Hierarchy guards: you can only create/edit/assign/delete roles below your highest role, cannot grant permissions you don't have, system roles (`@everyone`, `Guest`, `Owner`) can't be deleted and only custom roles plus the Owner's name/colour can be edited.
- Enforcement is server-side everywhere: REST (`403` / `404` for rooms you can't see), WebSocket (join room, chat, media state), and LiveKit publish grants (microphone / camera / screen share / screen-share audio / boombox).
- Changes apply **live**: losing `view_room` or `connect` removes you from the room, losing speak/video/screenshare stops those tracks (server grant update + local track teardown), and clients refresh their permission map over WebSocket (`permissions_updated`).
- Role colours are used for nicknames in chat, participant cards, user lists, the lobby, room cards and the profile popup; role badges and role assignment live in the user profile popup and context menu.
- The admin panel is no longer owner-only: anyone with `manage_roles`, `manage_audio`, `manage_soundboard` or `manage_emojis` sees the corresponding tabs (Users/Security/Stats stay owner-only). Admin UI badge now reads "Owner" or "Manager".

#### Soundboard
- Shared server soundboard library (up to 200 clips) with an **Upload** button in the soundboard popover and a dedicated **Admin → Soundboard** tab for moderation (rename, aliases, emoji, replace audio, delete).
- Upload limit 1 MB per clip. The upload editor trims clips to at most 5 s; WAV uploads are validated server-side (16-bit mono 48 kHz, ≤5 s) and transcoded to Ogg Opus (48 kHz mono, 64 kbps), while MP3/OGG are stored as-is.
- **Waveform editor** on upload and when replacing audio: draggable trim selection (max 5 s), "trim silence", and a preview that plays exactly what will be uploaded.
- **Loudness normalization**: EBU R128 (BS.1770) integrated loudness and peak measurement, with one-click normalization to −23 LUFS limited by a −1 dBFS peak ceiling.
- Clips have a name, an emoji icon and up to 10 search aliases; the popover searches names and aliases and Enter plays the first hit.
- Playback is synchronized: every client preloads the library and plays the clip locally when the server broadcasts `sound_played`, with a 1 s late-start cutoff. Each user has their own volume and on/off switch under Settings → Sounds; deafened users don't hear clips.
- Per-user play cooldown of 2 s (keyed by user, not connection) enforced by the server; the client mirrors it to disable the grid.
- Soundboard button added to the in-call audio controls. Requires `use_soundboard` to play, `upload_sounds` to add clips, `manage_soundboard` to moderate.

#### Custom emojis
- Server-wide custom emoji library (up to 200) with names and up to 10 search aliases; custom emojis appear in the emoji picker next to unicode ones, and can be uploaded straight from the picker or from **Admin → Emojis**.
- Uploads up to 256 KB in PNG, GIF or **WebP**; images are re-encoded to WebP, scaled to fit 128×128 with transparency and animation preserved. Animated sources accept up to 512×512 and 300 frames.
- Referenced as `custom:<id>`, so renaming an emoji never breaks existing references.
- Usable in custom statuses, in room names (`:shortcode:` in the input, stored as `<:shortcode:id>` tokens, rendered everywhere via `EmojiText`), and as soundboard clip icons.
- **Animated emojis** are served as animated WebP; a still first frame is available from the image endpoint with `&still=1` (used by the reduce-motion setting).
- New **Reduce emoji motion** appearance setting pauses animated emojis in room names and user statuses until hovered.
- Search ranking improved: exact keyword matches rank first and custom emojis win ties against unicode emoji.

#### Lobby / welcome screen
- Redesigned start screen: greeting with live subtitle ("3 people are in voice"), **Active now** cards for occupied rooms, an **Online, not in voice** strip, and a compact list of empty rooms.
- Built-in **Mic check** card: pick an input device, watch a live level meter, and verify your mic without joining a room.
- User sidebar is grouped into **Online** / **Offline** sections and the user count was dropped from the header.

### Improvements
- Updated all dependencies (Electron 45.2, `vite-plugin-electron` 1.2, SQLite driver, frontend/electron toolchain).

### Fixes
- Fixed a WebSocket crash when the ping-check interval was zero or negative (e.g. partial config); it now falls back to 10 s and logs a warning.
- Fixed the user context menu being clipped inside translated/scrollable sidebars (it is now teleported to `<body>`).

### Breaking Changes & Migration
- **Account roles changed.** `users.role` now holds only `guest`, `user` or `super_admin` (the owner). The legacy `admin` account role is gone: migration 34 creates the RBAC tables, seeds `@everyone`, `Guest` and an `Admin` role that reproduces the old admin capabilities, moves existing admins into it and rewrites their account role to `user`. Anything consuming `"admin"` from the user objects must be updated.
- **Removed endpoints:** `POST /api/users/{id}/promote` and `POST /api/users/{id}/demote`. Role assignment is now `PUT /api/users/{id}/roles` with a role id list.
- **Read endpoints now require authentication:** `GET /api/rooms`, `/api/rooms/{id}`, `/api/rooms/{id}/users` and `GET /api/categories` return `401` without a token, and room results are filtered by `view_room`. Room responses gained a `permissions_synced` field.
- **LiveKit tokens are now permission-scoped.** Tokens carry only the track sources the user may publish; publishing anything else is rejected by the SFU with "insufficient permissions". Existing clients keep working (tokens are short-lived, 10 min), but custom integrations that mint their own tracks will notice.
- **Only the owner manages roles by default.** The migrated `Admin` role does *not* include `manage_roles`; grant it to a role if you want to delegate role management. `@everyone` can never be granted `administrator` and never carries deny bits.
- **New native dependencies:** the backend now needs `libopus`/`libopusfile` alongside libvips at build and runtime (Docker images and CI updated). Non-Docker builds must install them.
- **Database migrations 34–40** run automatically on startup: RBAC tables, Owner role, soundboard, emoji tables, the soundboard/emoji permission grants for existing roles, and the emoji `animated` column
- New data directories `data/soundboard/` and `data/emojis/` are created on first upload.
- Guests now have camera, screen share and sound uploads denied by default via the `Guest` role.

### Configuration
- Production deployments need **both** frontend origins in `SERVER_CORS_ORIGINS` (web + `orbital://app` for the desktop app); documented in the README.

### Internal
- New `internal/permissions` package (pure permission math) with exhaustive tests, `PermissionService` as the single authorization authority, `RBACRepository`, and migration test helpers (`RunMigrationsUpTo`).
- WebSocket hub gained room-scoped broadcasting, per-client permission subjects, live LiveKit grant updates and media-state coercion on join.
- Frontend permissions are mirrored in `usePermissionsStore` (UI hints only) with tests; every mutation is re-authorized by the backend.
- Backend tests added for denied paths (REST 403/404, rejected WS messages, missing LiveKit sources), role hierarchy, soundboard encoding and emoji validation; frontend unit tests for permissions, soundboard, emoji text/tokens, loudness and trim helpers.
- `AGENTS.md` documents the RBAC enforcement checklist and the emoji-in-plain-text rules.

[Compare with 2.57.0](https://github.com/kuleshov-aleksei/orbital/compare/2.57.0...3.0.0)

## 2.57.0 — 2026-11-07

### Highlights
- New user profile popup with custom statuses and emoji
- Reworked presence system with a camera indicator and consistent mute/deafen state
- Security hardening: rate limiting, upload quotas, OAuth PKCE, and an admin security self-check page

### New Features
- **User profile popup** — click any user to see their avatar, role, online status, member-since date, and current voice room. Edit your own nickname and custom status from the same popup
- **Custom statuses** — set a short status text (up to 128 characters) that is shown in the user list and profile popup, and is broadcast live to other clients
- **Emoji in statuses** — status emoji picker with search, categories, and recently used emoji; emoji are rendered next to the status text everywhere it appears
- **Camera presence indicator** — camera state is now part of room presence and shown in room cards alongside mute, deafen, and screen share
- **Security self-check** — super admins get a new **Admin → Security** tab that audits the running backend (JWT secret, server mode, CORS origins, external URL) with severity ratings and exact remediation steps
- **Rate limiting and upload quotas** — configurable per-IP limits for login, registration, guest login, OAuth, audio uploads, debug-log uploads, and QR pairing, plus per-user storage quotas for audio and debug logs. Rejected requests return `429` with `Retry-After`

### Improvements
- Presence is now one media-state snapshot per room member (mute, deafen, screen share, camera) instead of separate audio-only updates, so sidebar icons no longer drift out of sync
- Joining a room sends the client's current media state, so members never appear with stale defaults on join or reconnect
- Mute/deafen toggles no longer send duplicate WebSocket messages; state is broadcast once per change
- Reduced Vue reactivity overhead for media streams and screen/camera elements (shallow refs)
- Debug-log browser detection now correctly reports Edge, Opera, Firefox, and Chrome on iOS instead of mislabelling them as Chrome

### Fixes
- Fixed "silent" room joins where messages sent while the WebSocket was connecting or reconnecting (join, chat, presence) were dropped; outbound messages are now queued (bounded) and flushed in order after reconnect
- Fixed admin live stats sometimes not updating because only one of an admin's connections was subscribed; all connections now receive stats
- Fixed presence icons showing stale mute/deafen/screen-share state after a reconnect or room switch
- Fixed rejoin leaving stale presence by refreshing the member entry from the join payload

### Security
- OAuth now uses PKCE with a server-side, single-use, 5-minute state record, validated per provider and per web/desktop flow; login CSRF via a crafted callback URL is blocked
- Desktop OAuth callback verifies the returned `state` before accepting a token
- Post-login redirects are fixed to the configured frontend URL; user-supplied redirect targets are ignored
- Auth middleware reloads the user on every request, so role changes, account deletion, and logout take effect immediately instead of waiting for token expiry
- Logout now revokes all sessions issued for the account, not just the local token
- WebSocket upgrades now validate the `Origin` header against the configured CORS origins, enforce a 1 MB message limit, and reject chat, media-state, and stats messages from users who are not members of the room
- Stats batches are size-limited before and after decompression
- Hardened filesystem access: avatar paths are validated as UUIDs, uploaded files and asset paths cannot escape their directories, debug-log identity comes from the session instead of the request body, and log uploads are capped at 20 MB

### Configuration Changes
- `.env.example` and `docs/CONFIGURATION.md` now document the variable names the backend actually reads: `SERVER_PORT`, `SERVER_MODE` (`development`/`production`), and `SERVER_CORS_ORIGINS`. The previously documented `PORT`, `GIN_MODE`, and `CORS_ORIGINS` were ignored — update existing deployments if you relied on them
- New `RATE_LIMIT_*` settings for request limits and storage quotas (see `docs/CONFIGURATION.md`)
- The placeholder `JWT_SECRET` in `.env.example` is now recognized as an insecure default and will fail the security self-check

### Internal
- Resolved Go lint and TypeScript typecheck errors so the new quality gates pass
- Docker release builds now fail on frontend type errors and backend lint errors (`make check` runs the same gates locally)
- Frontend unit test suite (Vitest) added with coverage for stores, API, WebSocket, emoji, and system info; new `make test-unit` and `make test-backend` targets
- E2E tests run on pull requests; Playwright entrypoint and frontend Docker build fixed
- Toolchain updates: Node 26, Electron 45, livekit-client and protocol bumps
- Project skills added for agents (release ops, verification, log triage, dependency audit, LiveKit connection, retro)

[Compare with 2.56.10](https://github.com/kuleshov-aleksei/orbital/compare/2.56.10...2.57.0)

## 2.56.10 — 2026-10-29

### Highlights

- Reworked Dr. Dell's retirement so a capped Dell can no longer stall the round.
- Made PEARcer significantly more useful by doubling its piercing power.
- Added per-round ability damage scaling, keeping grenades and thorns relevant as slug health grows.
- Increased the duration of lasting field abilities.
- Added a 6× simulation speed option for faster testing and play.

### Balance Changes

#### Dr. Dell

- Dell now retires as soon as he has spawned his maximum of 20 Marvins.
- On retirement he always converts into a Gerald with 1.5× round-scaled health, Gerald speed and damage, keeping his shields and position.
- Removed the old spawn-queue, lane-defender, and held-card exceptions that could leave a capped Dell standing in an undefended lane forever.

#### PEARcer

- Increased seed piercing from 8 to 16 slugs per shot.

#### Ability Scaling

- Added `ability_damage_growth`, defaulting to `1.27` to match per-round slug health growth.
- Grenade damage now scales per round: `50 × growth^(round - 1)`.
- Thorn patch damage now scales per round: `8 DPS × growth^(round - 1)`.
- Round 1 remains at base damage, so the tutorial round is unchanged.
- Updated ability descriptions to note round scaling.

#### Ability Durations

- Beer puddle duration increased from 30s to 60s.
- Salt line duration increased from 30s to 60s.
- Thorn patch duration increased from 20s to 40s.

#### Simulation Speed

- Added a `6×` speed option (12× actual simulation speed).
- High-speed ticks are sub-stepped at 1/60s to avoid the engine's delta-time clamp capping the effective speed and to prevent projectiles tunnelling through slugs.

#### UI Fix

- Pumpkin tooltips now show the real health multiplier (for example `Health ×2.5`) instead of always displaying `Health ×2`.

### Technical Notes

- Backend `HalloweenGameConfig` now exposes `ability_damage_growth` with a default of `1.27`.
- Added unit coverage for ability damage scaling.
- Updated the Halloween balance drift checker and fixture to track `ability_damage_growth`.
- Also included dependency updates and CI/Playwright infrastructure improvements in this range.

[Compare with 2.56.6](https://github.com/kuleshov-aleksei/orbital/compare/2.56.6...2.56.10)

## 2.56.6 — 2026-10-16

### Highlights
- Fixed Halloween mini-game artwork not loading in the desktop app
- Fixed blocked API requests when cache headers are used

### Improvements
- Improved error reporting for QR login, Halloween asset loading, and rendering issues

### Fixes
- Fixed Halloween cards, items, backgrounds, and character art failing to load in the desktop app
- Fixed API requests with `Cache-Control` header being rejected by CORS

[Compare with 2.56.4](https://github.com/kuleshov-aleksei/orbital/compare/2.56.4...2.56.6)

## 2.56.4 — 2026-10-16

### Highlights
- Improved mobile room UX with compact user panel
- Fixed mobile vertical viewport sizing
- Added error logging for QR login failures

### Improvements
- Added compact user control panel to mobile room view: avatar, nickname, mute/deafen status, quick access to settings
- Fixed mobile layout height to use dynamic viewport (`dvh`) so content no longer jumps when browser chrome shows/hides

### Fixes
- Fixed mobile sidebar overflow in room view
- Added error logging when QR device linking fails to start

[Compare with 2.56.1](https://github.com/kuleshov-aleksei/orbital/compare/2.56.1...2.56.4)

## 2.56.1 — 2026-10-16

- Misc CI things

[Compare with 2.56.0](https://github.com/kuleshov-aleksei/orbital/compare/2.56.0...2.56.1)

## 2.56.0 — 2026-10-16

### Highlights
- Added new seasonal feature - halloween
- Added login with QR code
- Fixed audiosprite playback overlap and noise
- Improved screensharing quality handling

### Features
- Implemented login with QR code: new device shows QR code, approved from logged-in device via Settings -> Security -> Scan QR code
- Implemented end-to-end encrypted QR pairing with single-use challenges (~2 min TTL), sealed session payload, and guest restrictions
- Added QR login UI with auto-refresh, countdown, polling, mobile layout improvements, and rate limiting for fast refresh

### Fixes
- Fixed audiosprite playback overlap and noise: switched to Web Audio enforcement, increased voice pool, capped concurrent voices, added per-event throttling
- Improved screensharing degradation handling: adaptive mode holds framerate, text mode holds resolution, fullhd60 keeps default behavior
- Synced screenshare audio profiles with frontend
- Fixed Electron app start in dev mode

[Compare with 2.55.4](https://github.com/kuleshov-aleksei/orbital/compare/2.55.4...2.56.0)

## 2.55.4 — 2026-10-10

### Highlights

- Implemented Electron app version tracking in usage analytics.
- Updated backend and frontend dependencies.

### Analytics — Electron App Versions

- Implemented `app_version` tracking for user sessions: parsed from client system info on session start/join and persisted on the session row.
- Added DB migration v20: new `app_version` column on `user_sessions` with index, backfilled from existing `device_info` payloads.
- Implemented per-version aggregation in analytics report (`electron_versions`): user count, last used date, and nicknames per version.
- Implemented "Electron app versions" table in Usage Analytics admin view with version, user count (hover tooltip lists users), and last used date.

### Dependencies

- Updated `modernc.org/sqlite` to `v1.60.1` (backend).
- Updated `pixi.js` to `^8.22.0`, `electron` to `^44.5.1`, `eslint`/`typescript-eslint`, `dbus-native`, icon sets, and other frontend/electron patch releases.

[Compare with 2.55.3](https://github.com/kuleshov-aleksei/orbital/compare/2.55.3...2.55.4)

## 2.55.3 — 2026-10-10

### Highlights

- Fixed HIGH-severity auth bypass: unauthenticated WebSocket clients and room joins could impersonate any user and create ghost users.
- Migrated Electron auto-updater from GitHub Releases to self-hosted Garage S3 (generic provider), with dual-publish bridge, S3 retention pruning.

### Security [HIGH] — WebSocket / room-join auth bypass (2.54.1)

- Fixed unauthenticated clients connecting to the WebSocket without a JWT and adopting any `user_id` via ping body (`User authenticated via ping`) or `join_room` message.
- Impact: tokenless clients appeared online and in room lists, persisted as ghosts. No audio exposure — LiveKit token endpoint was already auth-protected, so ghosts got no voice token.

### Backend

- Implemented mandatory JWT authentication on WebSocket connect (rejects missing/invalid/empty-userID tokens); removed the "waiting for authentication via ping" path.
- Implemented server-side identity for `ping` and `join_room`: connection-time JWT `userID` is authoritative, mismatched IDs in the message body are rejected/ignored.
- Implemented auth on `POST /api/rooms/{id}/join` and `/leave`: wrapped in auth middleware, identity taken from JWT claims, mismatched `user_id` in body rejected with 403, nickname defaults from JWT; removed `generateUserID()` auto-ID creation.

### Electron & Release Infra

- Implemented S3-based auto-updates: updater provider switched from `github` to `generic` with feed URL baked in at build time (`UPDATE_URL`, `useMultipleRangeRequest: false` for Garage single-range support).
- Implemented dual-publish bridge release: every tagged build uploads binaries to the S3 bucket root, stages `latest.yml` / `latest-linux.yml` under `_staging/<version>/`, and still attaches all assets to the GitHub draft release for pre-migration clients; publishing the GitHub release promotes the staged manifests to the S3 root, making the update live.
- Implemented S3 retention: prune script keeps the newest 3 versions plus the live version referenced by `latest.yml`.
- Removed the standalone VirusTotal scan workflow; the scan now runs inside the publish workflow on release publish (informational, appends result link to the release body).

### Upgrade notes

- New required CI secrets/variable: `UPDATE_URL` (public feed URL baked into the app), `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `vars.AWS_CLI_VERSION`.
- This is the bridge release: delivered once via GitHub, it points the installed client at S3 for all future updates. Pre-bridge clients keep updating from GitHub; no action needed.

[Compare with 2.54.0](https://github.com/kuleshov-aleksei/orbital/compare/2.54.0...2.55.3)

## 2.54.0 — 2026-10-07

### Connection stability
- Implemented recovery of mic, mute state and noise suppression after network freeze / reconnect
- Implemented reconnect supervisor: detects stalled reconnect and forces fresh rejoin before showing connection lost
- Implemented reconnecting / reconnected sounds

### Desktop (Electron + linux)
- Implemented more robust app audio capture linking
- Implemented filtering of system apps from audio source picker
- Fixed screen share not stopping when shared app is closed

### Sounds
- Implemented reconnecting / reconnected sounds for all sound packs

### Dependencies
- Updated frontend and Electron dependencies

[Compare with 2.53.4](https://github.com/kuleshov-aleksei/orbital/compare/2.53.4...2.54.0)

## 2.53.4 — 2026-09-26

Finally working global hotkeys for wayland over DBus. Electron's global shortcut portal is a joke...

### Dependencies

- Updated frontend dependencies

[Compare with 2.53.3](https://github.com/kuleshov-aleksei/orbital/compare/2.53.3...2.53.4)

## 2.53.3 — 2026-09-21

Linux-only improvements: happy penguins, happy dev

### Improvements

- Improved app registration at startup (for global hotkey shortcut portal)
- Fixed re-registration of global app hotkeys

[Compare with 2.53.1](https://github.com/kuleshov-aleksei/orbital/compare/2.53.1...2.53.3)

## 2.53.1 — 2026-09-21

This release mutes remote presence sounds while deafened and fixes the Linux desktop entry name.
Also, it improves mobile camera handling with quick camera switching and correct preview for rear cameras.

### Improvements

- **Switch camera button**: Implemented in-call camera switching — a switch button now appears next to the camera button when multiple cameras are available.

### Fixes

- **Presence sounds while deafened**: Muted remote sounds (join/leave, mute/deafen, camera, etc.) when the local user is deafened.
- **Desktop app name**: Fixed Linux desktop entry naming (`com.orbital.app` with synced desktop name).
- **Rear camera mirroring**: Fixed mirrored self-view and settings preview when using the rear (environment-facing) camera; mirroring now applies to front camera only.

### Dependencies

- Updated LiveKit server to v1.13.7.
- Updated frontend dependencies (chartjs-chart-sankey, marked, autoprefixer, Vite Vue plugin, icons).

### What's Changed
* chore(deps): update all-dependencies by @renovate[bot] in https://github.com/kuleshov-aleksei/orbital/pull/88

[Compare with 2.52.0](https://github.com/kuleshov-aleksei/orbital/compare/2.52.0...2.53.1)

## 2.52.0 — 2026-09-14

This release unifies the mute/deafen flow so unmuting while deafened automatically undeafens, and fixes Electron screen share state propagation.

### Improvements

- **Auto-undeafen on unmute**: Unmuting while deafened now automatically undeafens so you can hear others again, with unified toggle logic across buttons, hotkeys, thumbar buttons, and fullscreen overlay.

### Fixes

- **Electron screen share state**: Fixed screen sharing state propagation in Electron — starting a share now plays the confirmation sound and syncs store state, matching the web flow.

### Package updates

* chore(deps): update all-dependencies by @renovate[bot] in https://github.com/kuleshov-aleksei/orbital/pull/84
* chore(deps): update dependency vitest to v5 by @renovate[bot] in https://github.com/kuleshov-aleksei/orbital/pull/85

[Compare with 2.51.1](https://github.com/kuleshov-aleksei/orbital/compare/2.51.1...2.52.0)

## 2.51.1 — 2026-09-09

### Improvements

- Remove venmic from windows release
- Remove unused language packs from electron build

#### Download size:
151 MB -> 128 MB for .exe
170 MB -> 167 MB for .AppImage

#### Install size:
621 MB -> 474 MB for .exe
536 MB -> 478 MB for .AppImage

[Compare with 2.51.0](https://github.com/kuleshov-aleksei/orbital/compare/2.51.0...2.51.1)

## 2.51.0 — 2026-09-09

This release adds a draggable floating self-view so you always see your own camera while watching others' streams, redesigns the call control buttons into grouped panels, and adds hotkey hints to mute/deafen tooltips in browser mode.

### Features

- **Floating self-view**: Implemented a draggable picture-in-picture self camera view shown when watching others' streams in focus layout

### Improvements

- **Redesigned control buttons**: Grouped call controls into panels (Mute + quick-settings caret + Deafen, Camera + Screen Share) with rectangular split-button styling and consistent `control-button` look across `AudioControls` and `UserControlPanel`, including wider Leave / Stop-watching buttons.
- **Hotkey hints in tooltips**: Mute button now shows `Mute (M)` and Deafen button shows `Deafen (D)` in web browser mode. Hints are hidden in Electron and in spatial rooms where the hotkey is disabled.

[Compare with 2.50.11](https://github.com/kuleshov-aleksei/orbital/compare/2.50.11...2.51.0)

## 2.50.11 — 2026-09-07

No features, just package updates

I wish to have more spare time...

[Compare with 2.50.7](https://github.com/kuleshov-aleksei/orbital/compare/2.50.7...2.50.11)

## 2.50.7 — 2026-09-01

### Features

- **Admin analytics: daily usage distribution** — Added day-to-day call time tracking to the admin analytics panel
- **Electron: new update animation** — Replaced the previous update overlay with a new animated GIF for a smoother update experience.

### Improvements

- **Reduced backend log noise** — Removed verbose logging from the WebSocket hub to keep production logs cleaner.
- **Dependency management: migrated to Renovate** — Replaced Dependabot with Renovate for automated dependency updates. Updated all backend and frontend dependencies.

[Compare with 2.49.1](https://github.com/kuleshov-aleksei/orbital/compare/2.49.1...2.50.7)

## 2.49.1 — 2026-08-13

Misc release for testing new update process

[Compare with 2.49.0](https://github.com/kuleshov-aleksei/orbital/compare/2.49.0...2.49.1)

## 2.49.0 — 2026-08-13

This release simplifies the screen sharing flow by removing the backend dependency for share-state tracking, improves the Electron auto-updater checksum verification, fixes the app window not appearing while an update check was running, and lowers the default sound pack volume.

### Fixes

- **App display during update**: Fixed the Electron app window staying hidden until an in-flight update check completed — the window now appears immediately on launch regardless of updater state.

### Improvements

- **Leaner screen sharing flow**: Screen share state is no longer synced through the backend and WebSocket — LiveKit handles all screen sharing signaling internally. The platform-specific capture path was unified into a single cross-platform flow, and the audio-source failure fallback to video-only sharing now works consistently on all platforms. Removed the now-unused backend status endpoint, `ScreenShareData` type, and quality plumbing through the UI.
- **Built-in update checksum verification**: The Electron updater now verifies downloaded installers using the built-in sha512 checksum from the release metadata instead of manually fetching a separate `.sha256` file from GitHub, removing the custom HTTP fetch code from the updater.
- **Quieter default sound packs**: Lowered the default sound pack volume from 70% to 25%, so notification sounds are less intrusive out of the box.

[Compare with 2.48.4](https://github.com/kuleshov-aleksei/orbital/compare/2.48.4...2.49.0)

## 2.48.4 — 2026-08-11

Small chore cleanup

[Compare with 2.48.3](https://github.com/kuleshov-aleksei/orbital/compare/2.48.3...2.48.4)

## 2.48.3 — 2026-08-11

This release brings mobile device detection to usage analytics, fixes missing taskbar icons in the Electron desktop app, and cleans up the frontend dependency tree.

### New Features

- **Mobile detection in analytics**: Web sessions are now classified as "Web Desktop" or "Web Mobile" in the admin usage analytics dashboard, giving a clearer picture of where users are connecting from

### Fixes

- **Electron taskbar icons**: Fixed the desktop app's taskbar (thumbar) icons not being included in packaged builds.

### Improvements

- **Analytics chart aggregation**: Platform pie chart now merges duplicate label entries, preventing misleading slices when multiple platform buckets share a display name.
- **Leaner production dependencies**: ESLint and TypeScript tooling packages moved from `dependencies` to `devDependencies`, reducing the production dependency footprint of the frontend.

[Compare with 2.48.2](https://github.com/kuleshov-aleksei/orbital/compare/2.48.2...2.48.3)

## 2.48.2 — 2026-08-11

### New Features

- **Debug Audio tab (Electron desktop app)**: New settings tab that captures 10 seconds of system (loopback) audio and plays it back, making it easy to verify system audio capture works — useful when screen share audio is missing or silent

### Improvements

- **Better system identification**: Windows build numbers are now mapped to their marketing revisions (e.g. 25H2, 24H2, 23H2) in system info and log reports. OS type names are normalized (`windows_nt` → Windows, `darwin` → macOS).
- **Usage analytics**: Platform names are now displayed properly (Web, Electron, Windows, macOS, Linux, Android, iOS) instead of raw keys; backend analytics now also recognizes `windows_nt` as Windows.
- **Screen share diagnostics**: Added audio output device logging before/after `getDisplayMedia`, tracking of `devicechange` events during capture attempts, and more detailed error reporting for capture failures.

### Chore

- Fixed a stray backtick in the LiveKit connection debug log message.
- Codebase-wide lint pass (formatting only, no behavior changes).

[Compare with 2.48.1](https://github.com/kuleshov-aleksei/orbital/compare/2.48.1...2.48.2)

## 2.48.1 — 2026-08-10

#### Features

Diagnostics & Admin Analytics
- Debug reports now include device info — when sending a bug report, your audio device details are attached automatically to help us diagnose issues faster
- Session data collection — the app now gathers anonymous session usage data for admins
- New admin analytics dashboard — added usage analytics with a session-flow Sankey diagram and a platform breakdown pie chart, so admins can see how the service is being used

#### Improvements

Desktop App (Electron):
- Hardened URL opening — external links are now opened more safely
- Hardened resource loading — stricter loading rules for local resources in the desktop app
- Added Content Security Policy
- Fixed license generation script running during desktop builds
- Internal refactor of the desktop app main process (no visible changes, but cleaner and more maintainable)

Core & Frontend

- Added PATCH to CORS — fixes API requests that use the PATCH method
- Reduced log noise in the client
- Sound pack settings now link to AudioSpriter — quick access to the sound pack editor

Dependencies & Docs

- Updated dompurify (frontend) and modernc.org/sqlite (backend)
- Updated README

#### Fixes

- Fixed virtual microphone (venmic) linking in the desktop app - the virtual mic now connects correctly on Linux

### What's Changed
* Bump the "backend" group with 1 update across multiple ecosystems by @dependabot[bot] in https://github.com/kuleshov-aleksei/orbital/pull/70
* build(deps): bump dompurify from 3.4.12 to 3.4.13 in /frontend by @dependabot[bot] in https://github.com/kuleshov-aleksei/orbital/pull/71
* build(deps): bump dompurify from 3.4.12 to 3.4.13 in /electron by @dependabot[bot] in https://github.com/kuleshov-aleksei/orbital/pull/72

[Compare with 2.47.0](https://github.com/kuleshov-aleksei/orbital/compare/2.47.0...2.48.1)

## 2.47.0 — 2026-08-05

### Features
- **New sound packs** — Added Destiny 2, Dota 2, and Kawkaw sound packs
- **Presence sounds for screen sharing** — Play presence sounds when remote participants join/leave your screen share stream
- **Presence sounds for chat messages** — Play notification when other users send messages

### Improvements
- **Updated audio sprites** — Normalized all sound packs to target perceived loudness of -23 LUFS
- **Docs**: Added documentation for the new presence events

[Compare with 2.46.0](https://github.com/kuleshov-aleksei/orbital/compare/2.46.0...2.47.0)

## 2.46.0 — 2026-07-30

### Improvements
- **Updated default hotkeys** — Mute, Deafen, and Push-to-Talk hotkeys now include Shift (`Ctrl+Shift+M`, `Ctrl+Shift+D`, `Ctrl+Shift+Space`) to avoid conflicts with KDE Plasma shortcuts
- **Venmic updated to 7.1.0** — Pipewire audio capture library updated
- **Chore**: Updated Electron packages

### Dependencies
- Bumped `modernc.org/sqlite` to 1.55.0 (backend)
- Bumped `postcss` to 8.5.23 (frontend)

[Compare with 2.45.6](https://github.com/kuleshov-aleksei/orbital/compare/2.45.6...2.46.0)

## 2.45.6 — 2026-07-24

### 🛠 Improvements
- Electron: Make app work on Steam OS (ea757f0)
- CI: Configure Dependabot cooldown to reduce PR noise (1c3ec46)
### ⬆️ Dependency Updates
- Backend: Bump livekit/protocol v1.46.6→v1.48.0, sqlite v1.52.0→v1.53.0 (9c36468)
- Frontend: Update JS packages (69d4cac):
- dompurify 3.4.10→3.4.12
- Electron: Update JS packages, dompurify 3.4.10→3.4.12 (69d4cac, 318bff8)

[Compare with 2.45.5](https://github.com/kuleshov-aleksei/orbital/compare/2.45.5...2.45.6)

## 2.45.5 — 2026-07-06

Minor release: show menu bar on linux

[Compare with 2.45.4](https://github.com/kuleshov-aleksei/orbital/compare/2.45.4...2.45.5)

## 2.45.4 — 2026-06-19

Temp build reverting 2.45.2

[Compare with 2.45.2](https://github.com/kuleshov-aleksei/orbital/compare/2.45.2...2.45.4)

## 2.45.2 — 2026-06-19 (pre-release)

**Spring Cleaning** — Major internal refactoring focused on code organization and removing dead code.

### Refactoring
- **Admin panel** split into modular tabs: Audio, Logs, Stats, Users
- **Screen sharing** decomposed into `useBrowserScreenShare`, `useElectronScreenShare`, `useScreenShareCore`
- **API client** split into domain modules: `admin`, `auth`, `categories`, `rooms`, `user`
- **WebSocket service** replaced with modular message bus (`connection.ts`, `messageBus.ts`, `index.ts`)
- **Large components** decomposed — `RoomSidebar`, `ParticipantCard`, `AdminPanel`, `SettingsModal`
- **Drag-and-drop logic** extracted into `useCategoryDragDrop`, `useRoomDragDrop`
- **Settings tabs** extracted into `useSettingsTabs`
- **Event handlers** extracted into dedicated composables for chat, room, sound pack, user

[Compare with 2.45.0](https://github.com/kuleshov-aleksei/orbital/compare/2.45.0...2.45.2)

## 2.45.0 — 2026-06-18

### Features
- **Admin stats dashboard** — New real-time statistics dashboard for administrators, featuring live bitrate display per user, line charts for connection quality metrics, and comprehensive stats collection infrastructure.

### Bug Fixes
- **Spatial: deafen not working** — Fixed the deafen toggle in spatial audio mode.
- **Screensharing letterboxing** — Fixed incorrect aspect ratio (letterboxing) when sharing screens.

### Improvements
- **Spatial view cleanup** — Hidden webcam and screensharing buttons in spatial audio worlds for a cleaner interface.

[Compare with 2.44.0](https://github.com/kuleshov-aleksei/orbital/compare/2.44.0...2.45.0)

## 2.44.0 — 2026-06-10

#### Features
- **Fullscreen overlay for screen sharing** —  Fullscreen video stream overlay. The overlay fades when idle and reappears on mouse movement.
- **Song title overlay in spatial worlds** — Proximity-based music now displays the currently playing song title on screen.
- **Frame rate consistency during screen sharing** — Changed degradation preference from `balanced` to `maintain-framerate` for smoother shared video playback.
- **Screen share audio fallback (Electron Windows)** — If audio capture fails during screen sharing (e.g., loopback not supported for window capture), the app now falls back gracefully to video-only sharing and displays a warning instead of failing entirely.

#### Bug Fixes
- **Electron spatial world loading** — Fixed spatial worlds not loading correctly in the Electron desktop app.
- **Stale WebSocket connections** — Enabled TCP keepalive with a 15-second interval and configurable ping timeout to detect half-open connections (power loss, network cut) and prevent stale connections from hanging.

#### Improvements
- **Windows audio capture guardrails** — Added platform-aware logic to skip audio loopback on Windows for window captures, preventing audio source errors.
- **WebSocket connection health** — Improved connection monitoring with explicit read deadlines and TCP keepalive configuration.

### What's Changed
* Bump the "backend" group with 1 update across multiple ecosystems by @dependabot[bot] in https://github.com/kuleshov-aleksei/orbital/pull/61

[Compare with 2.43.0](https://github.com/kuleshov-aleksei/orbital/compare/2.43.0...2.44.0)

## 2.43.0 — 2026-06-10

### Features
- **Per-world settings** — Worlds now support configurable settings including allowed character filters and movement systems (top-down walk vs. vehicle).
- **Vehicle controller** — Improved vehicle physics and controls with a dedicated handbrake system for sharper turns and drifting.
- **World loading screen** — Added a loading overlay that displays when entering spatial worlds, improving the transition experience.
- **Tileset reuse across layers** — Godot export now reuses a single tileset across multiple layers, reducing duplicate assets.
- **Character filter** — Per-world character restrictions (e.g., Monaco only allows the Red Bull character).

### Bug Fixes
- **Tile seam artifacts** — Fixed visible seams between adjacent tiles in the spatial world renderer.
- **Sub-pixel rendering** — Fixed rendering artifacts caused by sub-pixel positioning issues.
- **Layer offset** — Corrected layer offset calculations in the Godot export tool and spatial renderer.

### Improvements
- **Electron logging** — Enhanced logging for better debugging in the Electron desktop app.
- **Godot export workflow** — Improved layer offset handling and tileset management in the Godot export script.

### Dependencies
- Updated LiveKit protocol, server-sdk-go, sqlite, and various frontend packages.

[Compare with 2.42.0](https://github.com/kuleshov-aleksei/orbital/compare/2.42.0...2.43.0)

## 2.42.0 — 2026-06-02

🎮 **Spatial Maps v2** — This release introduces the Godot-powered spatial maps engine, bringing multi-world support, animated background decorations, and a rich tilemap system to room creation.

### Features
- **Multi-world support** — Worlds can now be exported from Godot and imported into the app. Room creation uses a world selection modal with tileset previews.
- **Multiple tilemaps per layer** — Layers can now contain multiple tilemaps, enabling richer compositing of foreground, background, and decoration elements.
- **New sky layer** — Added a sky layer to world rendering for more immersive spatial environments.
- **Per-tile-set collision layers** — Collision layers are now configurable per tile set, allowing fine-grained control over collision behavior.
- **Variable tile sizes** — Support for various tile sizes (16×16, 32×32, etc.) in the spatial maps system.
- **Random animation start frames** — Tile animations now begin at random frames for more organic, natural-looking motion.
- **Collision system overhaul** — Collision detection has been significantly improved with per-tile-set layer support and better overall accuracy.

[Compare with 2.41.5](https://github.com/kuleshov-aleksei/orbital/compare/2.41.5...2.42.0)

## 2.41.5 — 2026-05-31

### Features
- **Playlist system for Boombox** — Tracks can now be queued and will play sequentially. Playlists are synced across all participants in real-time. Added a "Queue" button alongside the existing "Play" action, plus a "Skip" button to advance to the next track.
- **Adjustable Boombox volume** — Added a volume control slider for boombox audio. Volume level is persisted to `localStorage` so preferences carry across sessions.

### Bug Fixes
- **Remote participant volume fix** — Fixed the maximum volume level for remote boombox listeners. Previously capped at a constant, now respects the user's adjusted volume setting.
- **Audio stops at end of track** — Removed infinite looping from boombox playback. Audio now naturally stops when a track finishes (or advances to the next queued track).

### Improvements
- **Media cache invalidation** — Added app version query parameter (`?v={version}`) to asset URLs, preventing stale cached media from being served after updates. Works correctly in both web and Electron runtimes.

[Compare with 2.41.4](https://github.com/kuleshov-aleksei/orbital/compare/2.41.4...2.41.5)

## 2.41.4 — 2026-05-31

### Bug Fixes
- Fixed Electron build pipeline in CI
- Added Windows audio debug logs to assist screenshare diagnostics
- Fixed WASD navigation in spatial audio world
- Fixed audio subscriptions not being properly managed in spatial mode
- Fixed boombox audio playback issues
- Fixed asset loading for Electron runtime in spatial mode

### Improvements
- Updated Go backend dependencies
- Updated Robert character sprites
- Optimized Electron build configuration for faster CI (19 min -> 4 min)

[Compare with 2.41.1](https://github.com/kuleshov-aleksei/orbital/compare/2.41.1...2.41.4)

## 2.41.1 — 2026-05-30

**Release 2.41.0 — Spatial Audio & Boombox**

### 🎵 Spatial Audio (Major Feature)

- Implementated of 2D spatial audio system
- PixiJS-powered WebGL map rendering
- Real-time position synchronization across connected clients
- Earshot radius visualization on the map
- Audio auto-mutes when outside earshot of another speaker
- Support for up/down animation directions

### 👥 Character System

- In-call character selector/picker UI
- **8 new characters**: sid, bonk, kusya, ricardo, elisabeth, robert, jeremy, kobold engineer
- Gray filter over muted users' characters
- Custom character scaling, improved restoration/syncing

### 🔊 Boombox

- Play audio in-room for everyone to hear
- Full CRUD management in admin panel
- Late-joining users sync to currently playing tracks

### 🛠 Dev & Tooling

- LiveKit now runs inside Docker for development
- Added pixiJS dependency
- Updated README

---

[Compare with 2.40.1](https://github.com/kuleshov-aleksei/orbital/compare/2.40.1...2.41.1)

## 2.40.1 — 2026-05-28

### Electron

- **Update system** — Add blockmaps for windows that allows to use differential updated
- **Url handling** — Open urls in external web browser

[Compare with 2.40.0](https://github.com/kuleshov-aleksei/orbital/compare/2.40.0...2.40.1)

## 2.40.0 — 2026-05-22

### Native Desktop Improvements

- **Windows taskbar integration** — Native app icons now display microphone and headphone status in the Windows taskbar, with thumbar buttons for quick mute/unmute control
- **Simplified Windows screen sharing** — Streamlined screen sharing implementation for a more reliable experience on Windows
- **Fixed app closure during active calls** — Electron app no longer closes when the user is in an active voice call
- **Silent updates** — Auto-updates now install silently without interrupting the user
- **Made venmic optional** — The venmic audio driver is no longer required, improving compatibility on systems without it

### Audio

- **Boosted audio volume** — Increased output volume for a better listening experience
- **UI tweaks** — Minor visual polish in room header and voice call view

### Infrastructure & Dependencies

- Updated LiveKit server version
- Updated Go version in Docker build
- Set minimum package age for pnpm in both frontend and Electron workspaces
- Updated backend Go dependencies

[Compare with 2.39.0](https://github.com/kuleshov-aleksei/orbital/compare/2.39.0...2.40.0)

## 2.39.0 — 2026-05-13

### New Features

**Ephemeral Chat System**
- In-call text chat that automatically clears when the last user leaves the room

**Markdown Rendering**
- Chat messages support Markdown formatting
- Basic formatting: bold, italic, strikethrough, code blocks, inline code
- Tooltip hints show available formatting syntax

**Keyboard Shortcuts for Text Formatting**
- `Ctrl+B` / `Cmd+B` — Bold
- `Ctrl+I` / `Cmd+I` — Italic

---

[Compare with 2.38.1](https://github.com/kuleshov-aleksei/orbital/compare/2.38.1...2.39.0)

## 2.38.1 — 2026-05-11

### Features
- Show alert to user when they close tab with an active call

### Bug Fixes
- Improved WebSocket connection handling to properly detect when user is leaving the page during an active call

[Compare with 2.38.0](https://github.com/kuleshov-aleksei/orbital/compare/2.38.0...2.38.1)

## 2.38.0 — 2026-05-11 (pre-release)

### Bug Fixes

- **Global WebSocket Reconnection** — Implemented robust global WebSocket reconnection handling for improved reliability
- **Windows Screen Share Rework** — Significantly improved screen sharing functionality on Windows with better audio capture support

[Compare with 2.37.0](https://github.com/kuleshov-aleksei/orbital/compare/2.37.0...2.38.0)

## 2.37.0 — 2026-05-10

### Features
- **Connection Quality Indicator** — New visual indicator showing connection quality status
- **Mic Selection** — Users can now select their preferred microphone from available audio input devices
- **Inline Audio Controls Dropdown** — Added a new `AudioControlsDropdown` component with streamlined audio device controls
- **"Stop Watching" Button** — Leave button changes to "Stop watching" when subscribed to remote screen shares

### Bug Fixes
- **Screen Share Controls** — Fixed issue where stopping your own screen share wasn't properly reflected in stream controls
- **Video Controls** — Disabled default video controls to prevent conflicting behavior

### Improvements
- **LiveKit Server** — Updated to latest LiveKit server version
- **Dependency Updates** — Multiple backend and frontend dependency updates

[Compare with 2.35.4](https://github.com/kuleshov-aleksei/orbital/compare/2.35.4...2.37.0)

## 2.35.4 — 2026-04-28

### Bug Fixes
- Attempt to fix Windows screen sharing

### Dependencies
- Updated web frontend dependencies
- Updated backend Go dependencies

[Compare with 2.35.3](https://github.com/kuleshov-aleksei/orbital/compare/2.35.3...2.35.4)

## 2.35.3 — 2026-04-20

Improve build pipeline

[Compare with 2.35.1](https://github.com/kuleshov-aleksei/orbital/compare/2.35.1...2.35.3)

## 2.35.1 — 2026-04-20

### Features

- **Windows Audio Loopback**: Fixed screen capturing on Windows

[Compare with 2.35.0](https://github.com/kuleshov-aleksei/orbital/compare/2.35.0...2.35.1)

## 2.35.0 — 2026-04-14 (pre-release)

### Features

- **Windows Audio Loopback**: Added experimental support for capturing system audio during screen share on Windows using audio loopback

### Improvements

- **Platform-Specific Handling**: Optimized screen share and audio capture for different platforms (Windows, Linux)
- **Venmic Integration**: Venmic module now properly loads only on Linux, skipping on Windows

[Compare with 2.34.8](https://github.com/kuleshov-aleksei/orbital/compare/2.34.8...2.35.0)

## 2.34.8 — 2026-04-13

### Features

- **Improved User Kicking**: Fixed user selection issue when kicking participants from a room

### Improvements

- **Package Manager Migration**: Migrated from npm to pnpm for faster and more efficient dependency management
- **CI/CD Improvements**: Fixed multiple CI workflow issues including pnpm installation, host configuration cleanup, and build process optimizations
- **Docker Support**: Added pnpm support to Docker builds for frontend and Electron
- **Build Pipeline**: Removed obsolete ARM build flags and simplified build configuration

### Bug Fixes

- **Electron Build**: Fixed venmic integration issues in Electron builds

[Compare with 2.33.0](https://github.com/kuleshov-aleksei/orbital/compare/2.33.0...2.34.8)

## 2.33.0 — 2026-04-10

### Features

- **Stream Availability Notice**: Added visual indicator on participant cards showing when a camera or screen share stream is available but not currently being viewed.

### Improvements

- **Media Stream Handling**: Unfroze media streams inside Participant Cards to ensure proper playback
- **Camera Stream UI**: Improved camera stream display with better visual presentation
- **Stream Controls**: Enhanced stream control interface for better usability
- **Video Quality**: Increased resolution of camera streams for clearer video
- **Event Propagation**: Refactored event propagation logic for cleaner code
- **Styling**: Small styling tweaks across the UI

### Bug Fixes

- **User Status**: Fixed issue with user status display

[Compare with 2.32.6](https://github.com/kuleshov-aleksei/orbital/compare/2.32.6...2.33.0)

## 2.32.6 — 2026-04-09

### Infrastructure

- Update packages
- Hopefully fixed electron auto updater
- Switch to semver for electron

[Compare with 2.32.5](https://github.com/kuleshov-aleksei/orbital/compare/2.32.5...2.32.6)

## 2.32.5 — 2026-04-09

Switch to semver for electron

[Compare with 2.32.0](https://github.com/kuleshov-aleksei/orbital/compare/2.32.0...2.32.5)

## 2.32.0 — 2026-04-07

### Features

- **Video Mirroring**: Added ability to mirror your local self-view in the camera preview. Default is ON (mirrored), with a toggle in video settings to disable. Setting persists in localStorage. Uses CSS transforms for optimal performance. Note: Only your local self-view is mirrored - remote participants see the normal, non-mirrored video.

### Infrastructure

- Added VirusTotal scanning action for security

[Compare with 2.31.1](https://github.com/kuleshov-aleksei/orbital/compare/2.31.1...2.32.0)

## 2.31.1 — 2026-04-07

**Release 2.30.1**

### Features
- Automatic updates of the Electron desktop app
- Added license generation for Electron desktop app with support for displaying third-party licenses

### Improvements
- Added latest.yml configuration for electron-updater to enable automatic updates
- Set Vite app version in Electron Dockerfile for proper versioning

[Compare with 2.30.0](https://github.com/kuleshov-aleksei/orbital/compare/2.30.0...2.31.1)

## 2.30.0 — 2026-04-06

### Desktop App Changes

#### Global Hotkeys
Implemented global hotkey system

- **Disabled by default**: Global hotkeys (mute, deafen, push-to-talk) are now disabled by default to avoid conflicts with system shortcuts
- **Wayland improvements**: Fixed global hotkey registration on Linux Wayland (KDE Plasma) - hotkeys now work immediately without requiring app restart

#### Known Issues
- On Linux + Wayland + KDE Plasma, Electron may fail to unregister global hotkeys properly. If you change hotkeys, you may need to manually clear old shortcuts in Settings > Keyboard > Shortcuts > Orbital

[Compare with 2.29.0](https://github.com/kuleshov-aleksei/orbital/compare/desktop-v2.29.0-e1059c4d...2.30.0)

## 2.29.0 — 2026-04-06

First release of the desktop app

# App downloads

https://orb.encamy.com/download
