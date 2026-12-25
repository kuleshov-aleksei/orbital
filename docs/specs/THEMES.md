# Themes

Users pick a built-in theme, build their own (colors, gradients, fonts, corners, a background image, custom CSS), and share them through a gallery that members with Manage Themes moderate. This file is also the spec for theme authors: it is complete enough to hand to an LLM with a Fluxer/BetterDiscord theme and ask for an Orbital one.

## Format

A theme is JSON (`frontend/src/services/theme/types.ts`, validated by `parse.ts` on the client and `service/themedef.go` on the server; unknown fields are dropped):

```json
{
  "schema": 1,
  "name": "VGUI Olive",
  "description": "Early-2000s olive game launcher",
  "author": "optional credit",
  "base": "dark",
  "tokens": { "bg-primary": "#3e4637", "accent": "#958831" },
  "gradients": { "header": "linear-gradient(90deg, #000080, #1084d0)" },
  "background": { "asset": "<uuid>", "portrait_asset": "<uuid>", "fit": "cover", "position": "center", "blur": 0, "dim": 0.2, "surface_opacity": 0.7 },
  "radius": "square",
  "fonts": { "sans": "classic", "heading": "verdana", "mono": "mono" },
  "css": ".orb-header { box-shadow: inset 0 -1px 0 #282e22; }"
}
```

| Field | Values |
|---|---|
| `base` | `dark` or `light`. Sets `color-scheme` and the defaults of unset status colors. |
| `tokens` | Token name → color: `#rgb`, `#rrggbb(aa)`, `rgb()/rgba()/hsl()/hwb()/lab()/lch()/oklab()/oklch()` with plain numbers, or `transparent`. No named colors, no `var()`. |
| `gradients` | Slots `app`, `sidebar`, `header`, `accent` → `linear-/radial-/conic-gradient(...)` built from colors, stops, angles and positions (one layer, ≤ 600 chars). Painted over the slot's surface color. |
| `background` | An uploaded theme image (`asset` id), optionally a second one (`portrait_asset`, an uploaded id only) shown instead when the window is taller than wide (phones), with `fit` (`cover`/`contain`/`tile`), `position` (`center`/`top`/`bottom`/`left`/`right`), `blur` 0–20 px, `dim` 0–0.9, `surface_opacity` 0.1–1 (the app, primary and secondary surfaces become see-through so the image shows; `.orb-menu`, `.orb-popover`, `.orb-tooltip`, `.orb-toast`, `.orb-modal-backdrop > *` and `.orb-cover` get the opaque values back, since they float over (or cover) the app's text rather than the image, and `.orb-settings` gets an opaque `bg-primary` base under its copy of the image). The image is drawn as `.orb-app::before` inside the app's own stacking context (and again as `.orb-settings::before`, so the editor shows it), above the app gradient, which it replaces. `asset` can also be `builtin:<name>`, an image bundled with the app (no upload, no S3; copies of a built-in theme keep it, gallery themes may use it): the list is `services/theme/backgrounds.ts`, mirrored in `ThemeBuiltinBackgrounds` (`backend/internal/service/themedef.go`, a test checks they match), files in `frontend/public/assets/themes/<name>/`. An entry can have a `portrait` variant, used when the window is taller than wide (phones), and `large` copies (e.g. 2560×1440) used when the window is bigger than the 1080p base image in device pixels (big monitors, HiDPI laptops, most phones); each window downloads only the file it shows. Bundled images ship in the OTA bundle, so adding one needs no `shell-api` bump. |
| `radius` | `default`, `square` (all corners 0) or `round`. Avatars and dots stay round. |
| `fonts` | `sans`, `heading`, `mono` → `system`, `classic` (Tahoma), `verdana`, `serif`, `mono`, `pixel` (bundled Pixelify Sans), `rounded`. Themes cannot load fonts. |
| `css` | Custom CSS, ≤ 64 KB, see Rules. |

Limits: name 48, description 200, author 48 characters; whole theme 128 KB.

## Tokens

Each token is a CSS variable `--orb-<name>` on `:root`; Tailwind utilities read them through `@theme inline` in `frontend/src/style.css` (`bg-theme-bg-primary` → `var(--orb-bg-primary)`). The full list with labels and Default values is `services/theme/tokens.ts` (the backend copy in `themedef.go` is checked by a test).

| Group | Tokens |
|---|---|
| Surfaces | `bg-app` (window backdrop), `bg-primary` (chat, voice grid, pages), `bg-secondary` (sidebars, headers, cards, modals), `bg-tertiary` (inputs, rows), `bg-hover`, `bg-strong` (neutral buttons, badges), `bg-elevated` (menus, popovers), `bg-input`, `bg-selected` (current room/DM), `border-subtle`, `border`, `border-strong`, `backdrop` (behind dialogs) |
| Text | `text-primary`, `text-secondary`, `text-muted`, `text-faint`, `text-link`, `text-on-accent`, `text-on-fill` (on danger/success/warning/info buttons) |
| Accent | `accent`, `accent-hover`, `accent-tint`, `focus`, `selection`, `mention-bg`, `mention-border` |
| Status | `danger`, `success`, `warning`, `info` (text/icons), each with `-fill` (buttons), `-fill-hover` and `-tint` (soft backgrounds) |
| Presence | `online`, `idle`, `dnd`, `offline`, `speaking`, `soundboard` (tile glow while someone plays a soundboard sound) |
| Other | `scrollbar-thumb`, `scrollbar-track` |

Unset tokens are derived (`services/theme/resolve.ts`): `bg-elevated` = `bg-secondary`, `bg-input` = `bg-tertiary`, `bg-selected` = `bg-hover`, `border-subtle` = `bg-tertiary`, `focus` = `accent`, `selection` = `accent` at 45 %, `text-link` = `accent-hover` (dark) / `accent` (light), `accent-tint`, `bg-app`, `bg-strong`, `border-strong`, `text-faint` are mixes; other unset tokens use Default's value (readable light variants for status colors when `base` is `light`). Theme CSS can also read the font variables `--orb-font-sans/-heading/-mono`, `--orb-gradient-<slot>` and Tailwind's `--radius-*`. `--orb-dock-height` (default `4rem`) is the desktop bottom row: the user panel under the room list and the composer row are both at least this tall, so the two columns end on the same lines; a theme may change it, and both follow.

**Rule for app code:** never hard-code `gray-*`, `indigo-*`, `red-*`… or `text-white` on themed surfaces; use the `theme-*` utilities. Brand colors (Discord blurple) and media letterboxing (`bg-black`) are the exceptions.

## Hooks

Theme CSS targets stable `orb-*` classes (`services/theme/hooks.ts`, the canonical list with descriptions; a unit test checks each is used). Tailwind classes change between versions and must not be targeted. **Never rename or remove a hook**: published themes depend on them. Add new ones instead.

| Hook | What | State attributes |
|---|---|---|
| `orb-app`, `orb-layout` | App root, main layout | |
| `orb-room-list`, `orb-category`, `orb-room-item` | Left sidebar, category heading, room/channel row | `data-selected`, `data-unread`, `data-locked` |
| `orb-dm-list`, `orb-dm-item` | Direct messages | `data-selected` |
| `orb-user-panel` | Your name and controls under the room list | |
| `orb-header` | Top bar of a room/channel | |
| `orb-pane-header` | Top bar of the other panes: room list (server/DM tabs or the brand), member list, in-call chat, search and pinned-message panels, settings on phones. Unpainted by default; paint `var(--orb-gradient-header)` to match `orb-header` | |
| `orb-member-list`, `orb-member` | Right sidebar and its rows | |
| `orb-chat`, `orb-message`, `orb-reaction`, `orb-composer`, `orb-typing` | Message list, a message, a reaction chip, the input bar, the "… is typing" line (floats just above the composer row; empty while nobody types) | `orb-message[data-mention]` |
| `orb-bot-components`, `orb-bot-container`, `orb-bot-button` | A bot message's components, a panel in them (the bot may colour its left edge), a button on them (also `orb-button` and `orb-button-primary` / `-secondary` / `-danger`) | `orb-bot-button[data-style]` |
| `orb-voice-grid`, `orb-voice-tile`, `orb-control-bar` | Call grid, participant tile, call controls | `data-speaking`, `data-muted`, `data-soundboard` |
| `orb-voice-stage`, `orb-voice-strip` | Call with video: the area holding the stream tiles (also the fullscreen element), and the bar along its bottom with stream thumbnails and the avatar cards (`orb-voice-tile`) of people without a camera | `orb-voice-strip[data-collapsed]` |
| `orb-control-group` | A group of buttons in the desktop control bar (mute + audio settings + deafen, camera + share, soundboard); leave sits directly in the bar. The phone sheet is an `orb-control-bar` without groups, so `.orb-control-bar:has(> .orb-control-group)` is the desktop bar | |
| `orb-settings`, `orb-menu`, `orb-popover`, `orb-modal-backdrop` | Settings window (phones too), context or dropdown menu (also suggestion lists and mobile action sheets), floating panel (profile card, emoji/GIF pickers, audio and soundboard panels, date picker, formatting bar), dialog backdrop (the dialog is `.orb-modal-backdrop > *`) | |
| `orb-menu-item` | A row in an `orb-menu`. Its highlight is `:hover` plus `[data-active]` (keyboard-highlighted suggestion); menu rows otherwise share `bg-hover` with list rows, so restyle the highlight here | `data-active`, `data-checked`, `data-danger` |
| `orb-tooltip` | A hover card that can't be clicked (emoji preview, participant stats, password rules). Plain `title` tooltips are drawn by the browser and can't be styled | |
| `orb-toast` | A floating notice card: install the app, update ready, keep this theme, verify your email | |
| `orb-cover` | A screen covering the whole app until dealt with: accept the terms, app outdated | |
| `orb-button` + `orb-button-primary/-secondary/-danger/-danger-outline/-warning/-ghost` | Filled buttons | |
| `orb-input`, `orb-switch` | Text fields/selects (on fields with chips or icons, the visible frame; the message composer has its own hook), on/off switch | `orb-switch[data-checked]` |

New components: put the matching hook on new rows, panels and buttons. A new hook also goes into `HOOK_SPECIMEN` (`services/theme/specimens.ts`) and onto the mock it names; a new token into `TOKEN_SPECIMEN` (see Editor below). `scripts`-free: hooks are plain classes in templates. A unit test (`theme.test.ts`) fails when a `role="menu"`/`"listbox"` has no `orb-menu`, or its items no `orb-menu-item`; set `data-active` / `data-checked` / `data-danger` on items where they apply.

Every button with a filled or bordered look gets `orb-button` plus the variant that matches its current colour, toggles included: idle `orb-button-secondary`, on `orb-button-primary`, muted/deafened `orb-button-danger` (`MicMuteButton.vue`), amber "stop watching" `orb-button-warning`. A button without the hook stays flat while its neighbours get the theme's bevel or shape. Icon-only buttons with no background of their own (close ×, toolbar icons) need no hook.

## Rules (custom CSS)

Checked on the client (`parse.ts`, instant feedback) and on the server (`service/themecss`, token-based, the authority):

- No `@import`, `@font-face`, `@namespace`; no `image()`, `image-set()`, `cross-fade()`, `element()`, `src()`, `paint()`, `expression()`; no `attr()` (it reads attribute values, such as an input's `value`, into styles); no `behavior`, `-moz-binding`; no `</style`. Escapes and comments are decoded first, and custom property values (`--x: url(...)`) are checked too. An escaped unquoted url (`u\72l(...)`) is refused.
- `url()` must be a theme asset (`/api/themes/assets/<uuid>`) or an `https://` URL. Drafts may keep https URLs (the browser won't load them, see CSP); **submitting copies them into theme images and rewrites the CSS**, so a published theme never references another host. The editor's "Copy images now" does the same early.

## CSP

`index.html` ships a broad bootstrap policy. Once `/api/config` is known, `services/csp.ts` adds a second `<meta>` policy limiting `img-src`/`media-src` to the app, the backend origin, the S3 public endpoint and the GIF CDNs (`*.klipy.com`, `*.giphy.com`, always both). The list comes from the server (`csp` in `/api/config`, `RoomHandler.cspConfig`). A theme's background and custom CSS are applied only after this policy is in place (`apply.ts`). New features that show outside images must go through the backend or add their host there. A changed S3 endpoint applies on the next start. `connect-src` is not narrowed yet (LiveKit, uploads, GIF search).

## How a theme is applied

`stores/theme.ts` keeps the active theme and local drafts in `orbital_theme_v2` (a snapshot, so drafts and gallery themes render before login and offline) and is created in `main.ts` before mount. `apply.ts` writes three `<style>` elements after the app CSS: `#orb-theme-vars` (tokens, fonts, gradients, radii), `#orb-theme-background`, `#orb-theme-css`. They are unlayered, and the defaults in `style.css` (`:root` tokens, `html`/`body`) sit in `@layer base`, so a theme wins whatever order the stylesheets load in. Keep new global defaults that a theme should override in a layer too.

Editor (`components/themes/ThemeEditor.vue`): every valid edit is previewed on the whole app (`themeStore.preview`) until saved or closed. On desktop it opens as a floating, draggable panel over the app (`FloatingThemeEditor.vue`, mounted in `App.vue`, state in `stores/themeEditor.ts`): settings closes so the preview shows on the real app. The panel sits below settings and dialogs (z-40), and its close button, Escape and opening another draft ask about unsaved changes (`themeEditorStore.setGuard`). On phones it stays inside settings, guarded by the settings leave guard (docs/specs/SETTINGS.md).

"Where is this used?": each color row, gradient row and hook in the editor's reference list has a locate button (hover, focus or tap). It opens a hover card (`ThemeSpecimenCard`) with a mock of the part of the app that uses it (`components/themes/specimens/`, one per `SpecimenId`), drawn in the draft's colors with the token swapped for a highlight color, or the hooks outlined. In the floating editor the real app shows it too: a token pulses a few times (steady with reduced motion) through the normal preview while the panel keeps the draft's colors (`themeEditorStore.pinnedVars`), and hooks and gradient slots are outlined with an on-screen count (`ThemeLocateOverlay`). Mocks use the real settings components where those stand alone (`SettingsButton`, `ToggleSwitch`) and copies with the same `orb-*` hooks otherwise, so custom CSS styles them too; `.orb-app` and `.orb-settings` are replaced by stand-ins (`SPECIMEN_STAND_INS`), since their background layer is `position: fixed`. `theme.test.ts` checks every token, hook and gradient slot appears in its mock, and leaves the mocks out of "every hook is used by a component".

"Make it with an AI agent" (`ThemeAgentPrompt.vue`, in the Custom CSS section) copies a prompt for any AI agent: the user attaches a screenshot and pastes the returned CSS into the field. `services/theme/agentPrompt.ts` generates it from the token, hook, font and contrast lists, so new entries appear by themselves; a new CSS rule in `parse.ts` must be added to its "Rules" by hand. It asks for the colors in a `:root` rule, which the color fields, readability warnings and theme cards can't read, so the editor offers "Move to the fields" (`services/theme/rootTokens.ts`) whenever the custom CSS sets tokens, gradients or `color-scheme` in a top-level `:root`. Values the fields can't hold (`var()`, `!important`, fonts, corners) stay in the CSS. If nothing else is left, the theme has no custom CSS and publishes without review.

Safety net: a non-built-in theme with CSS must be confirmed in 15 s (`ThemeKeepDialog`, drawn in Default colors; hiding it only undoes the theme), and is saved only when kept. `Ctrl+Shift+Alt+X` or `?safe-theme=1` resets to Default and turns custom CSS off until restart.

**A full-window view that must look the same in every theme** (Orbital Wrapped, `components/wrapped/WrappedDeck.vue`) sets the Default theme's `themeVariables()` as inline style on its root, and calls `suspendThemeCss(true)` (`apply.ts`) while it is open and `suspendThemeCss(false)` when it closes: custom CSS can match any element, so pinned tokens alone are not enough. Only for views that cover the whole window, because the app behind loses its custom CSS and background meanwhile. Everything else follows the theme.

## Sharing

- **Submit** (`POST /api/themes`, `PUT /api/themes/{id}` for a new version; needs `submit_themes`, not granted to guests): validated, external images copied. A version with custom CSS is stored as `pending` and waits for review; one without custom CSS (colors, gradients, fonts, radius, background images only) is published at once, replacing any version still pending (`ThemeService.Submit`); a reviewer can still take it down. Limits: 10 themes, 3 pending (CSS-free submissions don't count), 50 images per user (at the cap the oldest image no stored theme uses is replaced), 10 submissions a day.
- **Review** (`manage_themes`, Admin panel → Themes; `/api/admin/themes...`; only versions with custom CSS): preview in the app, a one-line summary and a review report, approve / deny with a note / take down. The report (`services/theme/review.ts`) is one copyable Markdown text built from what `GET /api/admin/themes/pending` already returns: a short review prompt, then the changes against the published version (settings, tokens, gradients), a unified diff of the CSS and the full CSS, each image with the URL it was copied from, and any outside URL left in the CSS. Admins can paste it into an LLM; the prompt tells it everything below the Submission heading is untrusted author content. Keep it deterministic (sorted, fixed section order): its tests compare exact text. The owner is told live (`theme_review_updated`). A published theme stays live while a new version is reviewed.
- **Gallery** (Settings → Appearance → Gallery, `GET /api/themes`): lists approved themes (without CSS); "Use" loads the full theme and counts an install. Links `<server>/themes/<id>` show as a theme card in chat and open the gallery elsewhere.
- **Images**: `POST /api/themes/assets` (upload), `/assets/import` (from an https URL), `GET /api/themes/assets/{id}` (public, like emoji images: CSS can't send auth headers; 302 to a presigned S3 URL). Need S3 (`themes.assets` in `/api/config`).
- Account deletion removes the user's themes, image rows and S3 objects.

## Presets

`services/theme/builtins.ts`: Default, True Black, Retrowave, Catppuccin, Solarized, **VGUI Olive** (dark, bevels, mustard selection), **Classic 95** (light, grey 3D, navy title bars) **Classic XP** (light, glossy blue title bars, beige controls, task-pane sidebars) and **Android Archive** (light, sand and ink, line-art wallpaper, inverted selection, square frames, hard offset shadows). The last four are the reference examples of tokens + fonts + hook CSS. Android Archive is the example of a built-in with a bundled background (`builtin:android-archive`, landscape and portrait wallpapers) under very see-through panes (`surface_opacity` 0.3, fine because the panes are the wallpaper's own colour). Classic XP also shows how to re-scope `--orb-*` tokens on a hook (dark text on the blue panes, white on the title bar) and give the normal values back to rows, menus and fields nested inside.

**Terminal** is the example family (see Variants below). It has nine variants:
- Dark and Light;
- Catppuccin Mocha and Macchiato;
- Rosé Pine and Rosé Pine Moon;
- Everforest, Tokyo Night and Nord;
- plus Auto (Light/Dark).

How it is built:
- **One stylesheet:** every member shares `TERMINAL_CSS`, which reads only `var(--orb-*)` tokens. A variant is a small palette that `terminalTokens()` expands into every token.
- **Look:** mono fonts and square corners. All panes share one background colour, and boxes come from 2px rules with gaps between them. The pane's name is cut into the top rule with `::before` (only on panes that don't scroll themselves), and the hovered or focused box turns the accent colour.
- **Grid:** the composer box (its frame, `:has(> .orb-composer)`) fills the `--orb-dock-height` row edge to edge, so it matches the user panel box, and the message box ends level with the room list. Who's typing (`orb-typing`) is a label in the composer's top rule.

### Variants

A built-in can come in several colour sets (dark, light, Nord…) without one card each:
- **Family:** a `BuiltinFamily` in `BUILTIN_FAMILIES` (`builtins.ts`) is one card in Settings → Appearance.
- **Swatches:** a row of swatches under the card name (`ThemeVariantSwatches.vue`) picks the variant. Clicking the card applies the active variant, or the first.
- **Members:** each variant is still a full `BuiltinTheme` with its own id, `name`, tokens and CSS, plus `family` and a `variant` swatch label. So the saved active id, copies ("New theme") and the editor treat it as any built-in.
- **Auto:** a family can name an `auto` light/dark pair. Its extra swatch saves the id `<family>-auto`, and the store resolves it through `prefers-color-scheme` (`resolveBuiltin`), re-rendering when the system setting changes. A copy made under Auto copies the member shown at that moment.
- **Adding a family:** add the members to `BUILTIN_THEMES` with `family`/`variant` and list them in the family. The "theme families" test in `theme.test.ts` checks that every member is listed exactly once, has a label, and that the Auto pair has the right bases.
- **Built-in only:** user and gallery themes have no variants, and the theme format doesn't change.

## Translating a Fluxer / BetterDiscord theme

Map variables, then rewrite selectors against the hooks above. Drop rules that only target the other app's class names.

| Fluxer | Orbital |
|---|---|
| `--background-primary` (page) / `--background-secondary-lighter` (chat) | `bg-primary` |
| `--background-secondary` (rail, channel list) | `bg-secondary` (and `bg-app`) |
| `--background-tertiary`, `--background-textarea` | `bg-tertiary`, `bg-input` |
| `--background-modifier-hover` / `-selected` | `bg-hover` / `bg-selected` |
| `--text-primary/-secondary/-tertiary`, `--text-link` | `text-primary/-secondary/-muted`, `text-link` |
| `--brand-primary`, `--brand-primary-light` | `accent`, `accent-hover` |
| `--status-online/-idle/-dnd/-offline` | `online`, `idle`, `dnd`, `offline` |
| `--status-danger`, `--accent-success/-warning/-info` | `danger`, `success`, `warning`, `info` |
| `--border-color`, `--focus-primary` | `border`, `focus` |
| `--markup-mention-fill/-border` | `mention-bg`, `mention-border` |
| `--radius-*: 0` | `"radius": "square"` |
| `--font-sans` | `fonts.sans` (closest preset) |
| `ChannelItem…Selected` / `DirectMessageList…dmItemSelected` | `.orb-room-item[data-selected]` / `.orb-dm-item[data-selected]` |
| `GuildHeader…`, `ChannelHeader…` | `.orb-header` |
| `Button.module__…` | `.orb-button` (+ variant) |
| `ContextMenu…`, `PopoverPopout…`, `Modal.module__root` | `.orb-menu`, `.orb-popover`, `.orb-modal-backdrop > *` |
| `ContextMenu…item`, `…focused` / `…selected` | `.orb-menu-item`, `.orb-menu-item:hover, .orb-menu-item[data-active]` |
| `Tooltip…` | `.orb-tooltip` |
| `VoiceCallView…lkParticipantTile`, `[data-speaking]` | `.orb-voice-tile[data-speaking]` |
