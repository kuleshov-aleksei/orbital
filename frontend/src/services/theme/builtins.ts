// Themes that ship with the app. Also the reference examples in
// docs/specs/THEMES.md: VGUI Olive and Classic 95 show tokens, fonts and
// custom CSS against the orb-* hooks (hooks.ts).
import { TOKENS } from "./tokens"
import type { ThemeDefinition } from "./types"

export interface BuiltinTheme {
  id: string
  theme: ThemeDefinition
  /** The BuiltinFamily this theme is a variant of: a swatch on its card, not a card of its own. */
  family?: string
  /** Swatch label inside the family, e.g. "Nord". */
  variant?: string
}

/**
 * Variants of one theme (docs/specs/THEMES.md "Variants"): one card in
 * Settings with a swatch per member. Each member is a full BuiltinTheme
 * with its own id, so storage, copies and the editor treat it as any
 * built-in.
 */
export interface BuiltinFamily {
  id: string
  name: string
  description: string
  /** Member ids in swatch order; the first is used when the card is clicked. */
  variants: readonly string[]
  /** An "Auto" swatch (id `<family>-auto`) following the system light/dark setting. */
  auto?: { light: string; dark: string }
}

/** A card in the Settings theme list. */
export type BuiltinCard =
  | { kind: "single"; builtin: BuiltinTheme }
  | { kind: "family"; family: BuiltinFamily; members: BuiltinTheme[] }

const AUTO_SUFFIX = "-auto"

/** Id of a family's Auto swatch. */
export function autoId(family: BuiltinFamily): string {
  return `${family.id}${AUTO_SUFFIX}`
}

const DEFAULT_TOKENS = Object.fromEntries(TOKENS.map((t) => [t.name, t.default]))

const VGUI_CSS = `/* Bevels on controls: light top-left edge, dark bottom-right edge. */
:root {
  --vg-hi: #8c9284;
  --vg-lo: #282e22;
  --vg-outset: inset 1px 1px 0 var(--vg-hi), inset -1px -1px 0 var(--vg-lo);
  --vg-inset: inset 1px 1px 0 var(--vg-lo), inset -1px -1px 0 var(--vg-hi);
}

/* Panes are flat and split by one dark line, like the borders under the
   top bars: bevelled panes side by side give lines that change shade. */
@media (min-width: 1024px) {
  .orb-room-list,
  .orb-user-panel {
    box-shadow: inset -1px 0 0 var(--vg-lo);
  }
  .orb-member-list {
    box-shadow: inset 1px 0 0 var(--vg-lo);
  }
}
.orb-header,
.orb-user-panel {
  border-color: var(--vg-lo);
}
.orb-header h1,
.orb-header h2 {
  color: #c4b550;
  font-weight: 700;
}

.orb-category {
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.orb-room-item[data-selected],
.orb-dm-item[data-selected] {
  background: #958831;
  color: #ffffff;
}

.orb-button {
  box-shadow: var(--vg-outset);
}
.orb-button:active {
  box-shadow: var(--vg-inset);
}

.orb-input,
.orb-composer {
  box-shadow: var(--vg-inset);
}

.orb-menu,
.orb-popover,
.orb-modal-backdrop > * {
  border: 1px solid var(--vg-lo);
  box-shadow: var(--vg-outset), 3px 3px 0 rgba(0, 0, 0, 0.4);
}

.orb-reaction {
  box-shadow: var(--vg-outset);
}

.orb-voice-tile {
  box-shadow: var(--vg-inset);
}
.orb-voice-tile[data-speaking] {
  outline: 2px solid #9cc43e;
}

::-webkit-scrollbar {
  width: 14px;
  height: 14px;
}
::-webkit-scrollbar-track {
  box-shadow: var(--vg-inset);
}
::-webkit-scrollbar-thumb {
  border-radius: 0;
  box-shadow: var(--vg-outset);
}
`

const CLASSIC95_CSS = `/* Raised and sunken 2px bevels of a classic desktop. */
:root {
  --w95-raised: inset -1px -1px #0a0a0a, inset 1px 1px #ffffff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
  --w95-sunken: inset -1px -1px #ffffff, inset 1px 1px #0a0a0a, inset -2px -2px #dfdfdf, inset 2px 2px #808080;
}

/* Title bars: navy gradient (gradient slot "header") with white text. */
.orb-header {
  color: #ffffff;
  border-color: #808080;
}
/* Only the bar itself: menus and the search field open inside it. */
.orb-header :is(h1, h2, button, svg):not(:is(.orb-menu, .orb-popover, .orb-input) *) {
  color: #ffffff;
}

.orb-room-item[data-selected],
.orb-dm-item[data-selected] {
  background: #000080;
}
.orb-room-item[data-selected] *,
.orb-dm-item[data-selected] * {
  color: #ffffff;
}

.orb-button,
.orb-reaction,
.orb-user-panel,
.orb-menu,
.orb-popover,
.orb-modal-backdrop > * {
  box-shadow: var(--w95-raised);
}
.orb-button:active {
  box-shadow: var(--w95-sunken);
}
.orb-button-secondary,
.orb-button-ghost {
  background-color: #c0c0c0;
  color: #000000;
}

.orb-input,
.orb-composer,
.orb-chat,
.orb-voice-tile {
  box-shadow: var(--w95-sunken);
}
.orb-voice-tile[data-speaking] {
  outline: 2px solid #008000;
}

.orb-switch {
  box-shadow: var(--w95-sunken);
}

/* Text fields show focus with the caret, as on the classic desktop. */
*:focus-visible:not(input, textarea) {
  outline: 1px dotted #000000;
  outline-offset: -4px;
}

::-webkit-scrollbar {
  width: 16px;
  height: 16px;
}
::-webkit-scrollbar-track {
  background: #dfdfdf;
}
::-webkit-scrollbar-thumb {
  background: #c0c0c0;
  border-radius: 0;
  box-shadow: var(--w95-raised);
}
`

// Classic XP. The title bar, the taskbar and
// the blue task panes re-scope the text and surface tokens, so the app's own
// state colours keep working on them; rows, menus, fields and buttons nested
// inside get the normal light values back (the "reset" rule).
const CLASSIC_XP_CSS = `/* Light, glossy blue desktop: blue title bars, beige window faces,
   task-pane sidebars with light group boxes. */
:root {
  --xp-face: linear-gradient(180deg, #ffffff 0%, #f0f0ea 60%, #d6d0c5 100%);
  --xp-pressed: linear-gradient(180deg, #e3e2da, #e5e4dd);
  --xp-edge: inset 0 0 0 1px #003c74;
  --xp-glow: inset 0 0 0 1px #003c74, inset 0 0 0 2px #f8b330, inset 0 0 0 3px #fdd889;
  --xp-ring: inset 0 0 0 1px #003c74, inset 0 0 0 2px #98b8ea;
  --xp-field: #7f9db9;
}

/* Title bars: the room's bar (gradient slot "header") and the top bars of
   the side panes. */
.orb-header,
.orb-pane-header {
  --orb-text-primary: #ffffff;
  --orb-text-secondary: #ffffff;
  --orb-text-muted: #dce6ff;
  --orb-text-faint: #b8cbf5;
  --orb-bg-primary: rgba(255, 255, 255, 0.22);
  --orb-bg-secondary: #0058ee;
  --orb-bg-tertiary: rgba(255, 255, 255, 0.14);
  --orb-bg-hover: rgba(255, 255, 255, 0.22);
  --orb-border: #003db8;
  --orb-accent: #ffffff;
  --orb-text-on-accent: #0054e3;
  color: #ffffff;
  border-color: #003db8;
  text-shadow: 0 1px 0 #002a8c;
}
.orb-pane-header {
  background-color: #0058ee;
  background-image: var(--orb-gradient-header);
}
:is(.orb-header, .orb-pane-header) :is(h1, h2) {
  font-weight: 700;
}

/* Taskbar. */
.orb-user-panel {
  --orb-text-primary: #ffffff;
  --orb-text-secondary: #ffffff;
  --orb-text-muted: #dce6ff;
  --orb-text-faint: #b8cbf5;
  --orb-bg-secondary: #245edc;
  --orb-bg-tertiary: transparent;
  --orb-bg-hover: rgba(255, 255, 255, 0.2);
  --orb-border: #1941a5;
  background-color: #245edc;
  border-top-color: #3f8cf3;
  box-shadow: inset 0 -1px 0 #1941a5;
  color: #ffffff;
}
/* Your name keeps its role colour elsewhere; on the bar it would vanish. */
.orb-user-panel [style*="color"] {
  color: #ffffff !important;
}

/* Explorer task pane: gradient slot "sidebar". Text sitting on the pane is
   dark enough for both ends of the gradient. */
.orb-room-list,
.orb-member-list {
  --orb-text-primary: #000000;
  --orb-text-secondary: #0a1633;
  --orb-text-muted: #0d1c42;
  --orb-text-faint: #1a2d5e;
  --orb-border: rgba(255, 255, 255, 0.45);
  --orb-accent: #ffffff;
}

/* Back to the light window values inside the bars and panes. */
:is(.orb-header, .orb-pane-header, .orb-user-panel, .orb-room-list, .orb-member-list)
  :is(.orb-menu, .orb-popover, .orb-input, .orb-tooltip, .orb-modal-backdrop),
:is(.orb-room-list, .orb-member-list)
  :is(.orb-category, .orb-room-item, .orb-dm-item, .orb-member, .orb-button:not(.orb-pane-header *)) {
  --orb-text-primary: #000000;
  --orb-text-secondary: #333333;
  --orb-text-muted: #5f5e57;
  --orb-text-faint: #8c8a80;
  --orb-bg-primary: #ffffff;
  --orb-bg-secondary: #ece9d8;
  --orb-bg-tertiary: #f5f4ea;
  --orb-bg-hover: #c1d2ee;
  --orb-border: #aca899;
  --orb-accent: #316ac5;
  --orb-text-on-accent: #ffffff;
  text-shadow: none;
}
:is(.orb-header, .orb-pane-header, .orb-user-panel)
  :is(.orb-menu, .orb-popover, .orb-input, .orb-tooltip) {
  color: #000000;
}

/* Group boxes: the category is the header, its rows the body. */
.orb-category {
  margin-bottom: -4px;
  border-radius: 3px 3px 0 0;
  background-image: linear-gradient(90deg, #ffffff, #c6d3f7);
  color: #215dc6;
  font-weight: 700;
}
.orb-category:hover {
  color: #428eff;
}
.orb-room-item,
.orb-dm-item,
.orb-member {
  border-radius: 0;
  background-color: var(--orb-accent-tint);
  box-shadow: inset 1px 0 0 #ffffff, inset -1px 0 0 #ffffff;
}
/* DM and member groups have no header box: their first row rounds the top. */
:is(.orb-dm-item, .orb-member):first-of-type {
  border-radius: 3px 3px 0 0;
  box-shadow: inset 1px 0 0 #ffffff, inset -1px 0 0 #ffffff, inset 0 1px 0 #ffffff;
}
:is(.orb-room-item, .orb-dm-item, .orb-member):last-child {
  border-radius: 0 0 3px 3px;
  box-shadow: inset 1px 0 0 #ffffff, inset -1px 0 0 #ffffff, inset 0 -1px 0 #ffffff;
}
:is(.orb-dm-item, .orb-member):first-of-type:last-child {
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px #ffffff;
}
:is(.orb-room-item, .orb-dm-item, .orb-member):not([data-selected]):hover {
  background-color: var(--orb-bg-hover);
}
.orb-room-item[data-unread] {
  font-weight: 700;
}
.orb-room-item[data-selected],
.orb-dm-item[data-selected] {
  background-color: #316ac5;
}
.orb-room-item[data-selected] *,
.orb-dm-item[data-selected] * {
  color: #ffffff;
}
/* Role-coloured names of the people in a selected voice room. */
:is(.orb-room-item, .orb-dm-item)[data-selected] [style*="color"] {
  color: #ffffff !important;
}

/* Buttons in the title bars and taskbar sit flat on the bar. */
:is(.orb-header, .orb-pane-header, .orb-user-panel) :is(.orb-button-secondary, .orb-button-ghost) {
  background-image: none;
  background-color: transparent;
  box-shadow: none;
  color: #ffffff;
}
:is(.orb-header, .orb-pane-header, .orb-user-panel)
  :is(.orb-button-secondary, .orb-button-ghost):is(:hover, :active, :focus-visible):not(:disabled) {
  background-color: rgba(255, 255, 255, 0.2);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.35);
}
:is(.orb-header, .orb-pane-header, .orb-user-panel)
  :is(.orb-button-secondary, .orb-button-ghost):active:not(:disabled) {
  background-image: none;
  background-color: rgba(0, 0, 0, 0.15);
}

/* Push buttons. */
.orb-button,
.orb-reaction {
  border-radius: 3px;
}
.orb-button-secondary,
.orb-button-danger-outline {
  background-image: var(--xp-face);
  box-shadow: var(--xp-edge);
  color: #000000;
}
.orb-button-danger-outline {
  box-shadow: inset 0 0 0 1px #c8401f;
  color: #b33a1c;
}
.orb-button-secondary:hover:not(:disabled),
.orb-button-danger-outline:hover:not(:disabled) {
  box-shadow: var(--xp-glow);
}
.orb-button-secondary:focus-visible {
  box-shadow: var(--xp-ring);
}
.orb-button-secondary:active:not(:disabled),
.orb-button-danger-outline:active:not(:disabled) {
  background-image: var(--xp-pressed);
  box-shadow: var(--xp-edge);
}
.orb-button-secondary:disabled {
  background-image: none;
  background-color: #f5f4ea;
  box-shadow: inset 0 0 0 1px #c9c7ba;
  color: #aca899;
}
/* Start-button green (gradient slot "accent"); "on" toggles use it too. */
.orb-button-primary {
  box-shadow: inset 0 0 0 1px #1f5e1f, inset 0 2px 0 rgba(255, 255, 255, 0.25);
  color: #ffffff;
  font-weight: 700;
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.4);
}
.orb-button-primary:hover:not(:disabled) {
  filter: brightness(1.08);
}
.orb-button-primary:active:not(:disabled) {
  filter: brightness(0.92);
}
/* Close-button red. */
.orb-button-danger {
  background-image: linear-gradient(180deg, #d9481f 0%, #c23d1d 50%, #a8341a 100%);
  box-shadow: inset 0 0 0 1px #8a2a12, inset 0 0 0 2px rgba(255, 255, 255, 0.85);
  color: #ffffff;
}
.orb-button-danger:hover:not(:disabled) {
  filter: brightness(1.08);
}
.orb-button-danger:active:not(:disabled) {
  filter: brightness(0.92);
}
.orb-button-ghost {
  background-image: none;
  box-shadow: none;
}

.orb-reaction {
  background-image: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.9),
    rgba(240, 240, 234, 0.6) 60%,
    rgba(214, 208, 197, 0.6)
  );
  box-shadow: inset 0 0 0 1px rgba(0, 60, 116, 0.55);
}
.orb-reaction:hover {
  box-shadow: inset 0 0 0 1px #f8b330, inset 0 0 0 2px #fdd889;
}

/* Text fields: white, flat 1px blue-grey edge. */
.orb-input,
.orb-composer {
  background-color: #ffffff;
  border-color: var(--xp-field);
  border-radius: 3px;
}
.orb-input:is(:focus, :focus-within) {
  border-color: #316ac5;
}
.orb-composer {
  box-shadow: inset 0 0 0 1px var(--xp-field);
}
.orb-composer:focus-within {
  box-shadow: inset 0 0 0 1px #316ac5;
}

/* Checkbox-like switch. */
.orb-switch {
  border-radius: 3px;
  background-color: #ffffff;
  box-shadow: inset 0 0 0 1px #1c5180;
}
.orb-switch[data-checked] {
  background-color: #2f7a2f;
}
.orb-switch > * {
  border-radius: 2px;
  background-image: var(--xp-face);
  box-shadow: inset 0 0 0 1px #1c5180;
}

/* List view. */
.orb-chat {
  background-color: #ffffff;
  box-shadow: inset 0 0 0 1px var(--xp-field);
}

/* Menus, popovers, info balloons. */
.orb-menu,
.orb-popover {
  background-color: #ffffff;
  border-color: #aca899;
  border-radius: 2px;
  box-shadow: 2px 2px 3px rgba(0, 0, 0, 0.3);
}
.orb-menu-item:is(:hover, [data-active]):not(:disabled) {
  background-color: #316ac5;
  color: #ffffff;
}
.orb-menu-item:is(:hover, [data-active]):not(:disabled) * {
  color: #ffffff;
}
.orb-menu-item:disabled {
  background-color: transparent;
}
.orb-menu-item:disabled,
.orb-menu-item:disabled * {
  color: #aca899;
}
.orb-tooltip {
  background-color: #ffffe1;
  border-color: #000000;
  border-radius: 0;
  box-shadow: 2px 2px 3px rgba(0, 0, 0, 0.25);
  color: #000000;
}

/* Windows: blue frame, rounded top corners. */
.orb-modal-backdrop > * {
  border-radius: 8px 8px 0 0;
  box-shadow: 0 0 0 3px #0831d9, 4px 6px 16px rgba(0, 0, 0, 0.35);
}
@media (min-width: 1024px) {
  .orb-settings {
    border: 3px solid #0831d9;
    border-radius: 8px 8px 0 0;
  }
}

/* Voice. */
.orb-voice-tile {
  --orb-border: var(--xp-field);
  border-radius: 3px;
}
.orb-voice-tile[data-speaking] {
  outline: 2px solid #3bb43b;
  outline-offset: 1px;
}
/* Desktop call controls: a small floating player panel. Each group is a
   strip of square tiles sharing their edges, like an old media player's
   transport buttons. (The phone sheet is an orb-control-bar without groups.) */
.orb-control-bar:has(> .orb-control-group) {
  gap: 6px;
  padding: 6px;
  border-radius: 3px;
  background-color: #ece9d8;
  background-image: linear-gradient(180deg, #f5f4ea, #e3e0cd);
  box-shadow:
    inset 1px 1px 0 #ffffff,
    inset -1px -1px 0 #aca899,
    0 0 0 1px #716f64,
    2px 3px 8px rgba(0, 0, 0, 0.3);
}
.orb-control-group {
  gap: 0;
  padding: 0 0 0 1px;
  border-radius: 0;
  background-color: transparent;
}
/* Tiles: the bar's own buttons, not those in its pop-up panels. */
.orb-control-bar:has(> .orb-control-group) .orb-button:not(:is(.orb-popover, .orb-menu) *) {
  position: relative;
  height: 2.5rem;
  border-radius: 0;
}
.orb-control-group .orb-button:not(:is(.orb-popover, .orb-menu) *) {
  margin-left: -1px;
}
.orb-control-group .orb-button:not(:is(.orb-popover, .orb-menu) *):is(:hover, :focus-visible) {
  z-index: 1;
}
.orb-control-bar > .orb-button {
  width: 3.5rem;
}
/* Raised tile: the push-button edge plus a 1px light/dark bevel inside. */
.orb-control-group .orb-button-secondary:not(:is(.orb-popover, .orb-menu) *) {
  box-shadow:
    inset 0 0 0 1px #003c74,
    inset 2px 2px 0 #ffffff,
    inset -2px -2px 0 #c9c4b3;
}
.orb-control-group .orb-button-secondary:not(:is(.orb-popover, .orb-menu) *):hover:not(:disabled) {
  box-shadow: var(--xp-glow);
}
.orb-control-group .orb-button-secondary:not(:is(.orb-popover, .orb-menu) *):active:not(:disabled) {
  box-shadow:
    inset 0 0 0 1px #003c74,
    inset 2px 2px 0 #c9c4b3;
}
.orb-control-group :is(.orb-button-danger, .orb-button-primary):not(:is(.orb-popover, .orb-menu) *) {
  box-shadow:
    inset 0 0 0 1px #003c74,
    inset 2px 2px 0 rgba(255, 255, 255, 0.35),
    inset -2px -2px 0 rgba(0, 0, 0, 0.2);
}
.orb-button-warning {
  background-image: linear-gradient(180deg, #b87a10 0%, #9e6400 50%, #855400 100%);
  box-shadow: inset 0 0 0 1px #5c3a00, inset 0 0 0 2px rgba(255, 255, 255, 0.5);
  color: #ffffff;
}
.orb-button-warning:hover:not(:disabled) {
  filter: brightness(1.08);
}

/* Dotted keyboard focus drawn inside the control; fields show it with
   their blue edge. */
*:focus-visible:not(input, textarea, select) {
  outline: 1px dotted #000000;
  outline-offset: -4px;
}
:is(.orb-header, .orb-pane-header, .orb-user-panel) :focus-visible:not(input, textarea, select) {
  outline-color: #ffffff;
}

::-webkit-scrollbar {
  width: 16px;
  height: 16px;
}
::-webkit-scrollbar-track {
  background: #f2f1ea;
}
::-webkit-scrollbar-thumb {
  background: linear-gradient(90deg, #c8d7f7, #b1c6f2);
  border: 1px solid #9cb4ed;
  border-radius: 3px;
}
::-webkit-scrollbar-thumb:hover {
  background: linear-gradient(90deg, #d4e0f9, #bccff5);
}
`

const ANDROID_ARCHIVE_CSS = `/* Sand paper and ink. The bundled wallpaper (background
   "builtin:android-archive") shows through the see-through panes; frames are
   square ink rules, and whatever is hovered or chosen inverts to ink. */
:root {
  --aa-ink: #4e4b42;
  --aa-ink-deep: #3f3c33;
  --aa-sand: #dad4bb;
  --aa-sand-dim: #c9c3aa;
  --aa-paper: #d9d4be;
  --aa-mid: #9c9781;
  --aa-shadow: 4px 4px 0 rgba(78, 75, 66, 0.35);
}

/* Title bars: a stepped double rule underneath (a 3px band, a gap, a line)
   and uppercase, letter-spaced titles behind a small ink square. */
.orb-header,
.orb-pane-header {
  border-bottom-color: transparent;
  background-color: rgba(218, 212, 187, 0.35);
  background-image:
    linear-gradient(var(--aa-ink), var(--aa-ink)),
    linear-gradient(var(--aa-mid), var(--aa-mid));
  background-size: 100% 1px, 100% 3px;
  background-position: left bottom, left bottom 3px;
  background-repeat: no-repeat;
}
:is(.orb-header, .orb-pane-header) :is(h1, h2, h3),
.orb-pane-header {
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.orb-pane-header :is(input, textarea, .orb-input) {
  text-transform: none;
  letter-spacing: normal;
}
.orb-header h1::before {
  content: "";
  display: inline-block;
  flex: none;
  width: 0.5em;
  height: 0.5em;
  margin-right: 0.6em;
  vertical-align: middle;
  background-color: var(--aa-ink);
}

/* Categories: small caps over a thin rule. */
.orb-category {
  text-transform: uppercase;
  letter-spacing: 0.08em;
  box-shadow: inset 0 -1px 0 var(--aa-mid);
}

/* Inverted rows: hovered or chosen rows, highlighted menu items. Text and
   icons follow through the re-scoped tokens; role-coloured names too. */
:is(.orb-room-item, .orb-dm-item, .orb-member):is(:hover, [data-selected]),
.orb-menu-item:is(:hover, [data-active]):not(:disabled) {
  --orb-text-primary: var(--aa-sand);
  --orb-text-secondary: var(--aa-sand);
  --orb-text-muted: var(--aa-sand-dim);
  --orb-text-faint: var(--aa-sand-dim);
  --orb-bg-hover: rgba(218, 212, 187, 0.15);
  --orb-border: var(--aa-mid);
  background-color: var(--aa-ink);
  color: var(--aa-sand);
}
:is(.orb-room-item, .orb-dm-item, .orb-member):is(:hover, [data-selected]) [style*="color"],
.orb-menu-item:is(:hover, [data-active]):not(:disabled) [style*="color"] {
  color: var(--aa-sand) !important;
}
.orb-room-item[data-unread] {
  font-weight: 700;
}
/* The chosen row's cursor: a small ink square in the left gutter. */
:is(.orb-room-item, .orb-dm-item)[data-selected] {
  position: relative;
}
:is(.orb-room-item, .orb-dm-item)[data-selected]::before {
  content: "";
  position: absolute;
  left: -7px;
  top: 12px;
  width: 5px;
  height: 5px;
  background-color: var(--aa-ink);
}
.orb-menu-item:disabled,
.orb-menu-item:disabled * {
  color: var(--aa-mid);
}

/* Name strip under the room list: ink with sand text. */
.orb-user-panel {
  --orb-text-primary: var(--aa-sand);
  --orb-text-secondary: var(--aa-sand);
  --orb-text-muted: var(--aa-sand-dim);
  --orb-text-faint: var(--aa-sand-dim);
  --orb-bg-secondary: var(--aa-ink);
  --orb-bg-tertiary: transparent;
  --orb-bg-hover: rgba(218, 212, 187, 0.15);
  --orb-border: var(--aa-ink-deep);
  background-color: var(--aa-ink);
  color: var(--aa-sand);
}
.orb-user-panel [style*="color"] {
  color: var(--aa-sand) !important;
}
.orb-user-panel :is(.orb-button-secondary, .orb-button-ghost) {
  background-color: transparent;
  box-shadow: none;
  color: var(--aa-sand);
}
.orb-user-panel :is(.orb-button-secondary, .orb-button-ghost):hover:not(:disabled) {
  background-color: rgba(218, 212, 187, 0.15);
  box-shadow: inset 0 0 0 1px var(--aa-sand-dim);
  color: var(--aa-sand);
}
/* Back to the paper values for anything that pops out of a re-scoped strip. */
:is(.orb-user-panel, .orb-room-item, .orb-dm-item, .orb-member)
  :is(.orb-menu, .orb-popover, .orb-input, .orb-tooltip, .orb-modal-backdrop) {
  --orb-text-primary: #3f3c33;
  --orb-text-secondary: #4a473d;
  --orb-text-muted: #5e5a4e;
  --orb-text-faint: #7a7564;
  --orb-bg-tertiary: #bfb99f;
  --orb-bg-hover: #c3bda3;
  --orb-border: var(--aa-mid);
  color: #3f3c33;
}

/* Buttons: paper face in an ink frame; hover inverts. */
.orb-button-secondary {
  background-color: var(--aa-paper);
  box-shadow: inset 0 0 0 1px var(--aa-ink);
  color: var(--aa-ink);
}
.orb-button-secondary:hover:not(:disabled) {
  --orb-text-primary: var(--aa-sand);
  --orb-text-secondary: var(--aa-sand);
  --orb-text-muted: var(--aa-sand-dim);
  background-color: var(--aa-ink);
  color: var(--aa-sand);
}
.orb-button-secondary:disabled {
  background-color: transparent;
  box-shadow: inset 0 0 0 1px var(--aa-mid);
  color: var(--aa-mid);
}
/* Filled buttons carry a thin inner line, like a stamped label. */
.orb-button-primary {
  background-color: var(--aa-ink);
  box-shadow: inset 0 0 0 1px var(--aa-ink), inset 0 0 0 2px var(--aa-sand-dim);
  color: var(--aa-sand);
}
.orb-button-primary:hover:not(:disabled) {
  background-color: var(--aa-ink-deep);
}
.orb-button-danger {
  box-shadow: inset 0 0 0 1px #7d321f, inset 0 0 0 2px rgba(244, 241, 230, 0.55);
}
.orb-button-warning {
  background-color: #8a5e12;
  box-shadow: inset 0 0 0 1px #5e3f0a, inset 0 0 0 2px rgba(244, 241, 230, 0.55);
  color: #f4f1e6;
}
.orb-button-warning:hover:not(:disabled) {
  background-color: #734e0e;
}
.orb-button-danger-outline {
  background-color: transparent;
  box-shadow: inset 0 0 0 1px #a8452d;
  color: #9a3a22;
}
.orb-button-danger-outline:hover:not(:disabled) {
  background-color: #a8452d;
  color: #f4f1e6;
}
.orb-button-ghost:hover:not(:disabled) {
  background-color: rgba(78, 75, 66, 0.12);
}

.orb-reaction {
  background-color: rgba(217, 212, 190, 0.7);
  box-shadow: inset 0 0 0 1px var(--aa-mid);
}
.orb-reaction:hover {
  box-shadow: inset 0 0 0 1px var(--aa-ink);
}

/* Fields: light paper with a thin rule; ink when focused. */
.orb-input,
.orb-composer {
  border-color: var(--aa-mid);
}
.orb-input:is(:focus, :focus-within) {
  border-color: var(--aa-ink);
}
.orb-composer {
  box-shadow: inset 0 0 0 1px var(--aa-mid), var(--aa-shadow);
}
.orb-composer:focus-within {
  box-shadow: inset 0 0 0 1px var(--aa-ink), var(--aa-shadow);
}

/* Square switch: ink track when on. */
.orb-switch,
.orb-switch > * {
  border-radius: 0;
}
.orb-switch {
  background-color: var(--aa-sand-dim);
  box-shadow: inset 0 0 0 1px var(--aa-ink);
}
.orb-switch[data-checked] {
  background-color: var(--aa-ink);
}
.orb-switch > * {
  background-color: var(--aa-paper);
  box-shadow: inset 0 0 0 1px var(--aa-ink);
}

/* Floating paper: an ink frame and a hard offset shadow, no blur. */
.orb-menu,
.orb-popover {
  border-color: var(--aa-ink);
  box-shadow: var(--aa-shadow);
}
.orb-tooltip {
  --orb-text-primary: var(--aa-sand);
  --orb-text-secondary: var(--aa-sand);
  --orb-text-muted: var(--aa-sand-dim);
  border-color: var(--aa-ink);
  background-color: var(--aa-ink);
  box-shadow: var(--aa-shadow);
  color: var(--aa-sand);
}
.orb-modal-backdrop > * {
  box-shadow: 0 0 0 1px var(--aa-ink), 6px 6px 0 rgba(78, 75, 66, 0.4);
}

/* Voice: square tiles in ink frames. */
.orb-voice-tile {
  --orb-border: var(--aa-ink);
  box-shadow: var(--aa-shadow);
}
/* Desktop call controls: a paper panel holding strips of square tiles that
   share their edges. (The phone sheet is an orb-control-bar without groups.) */
.orb-control-bar:has(> .orb-control-group) {
  gap: 6px;
  padding: 6px;
  background-color: var(--aa-paper);
  box-shadow: 0 0 0 1px var(--aa-ink), var(--aa-shadow);
}
.orb-control-group {
  gap: 0;
  padding: 0 0 0 1px;
  background-color: transparent;
}
.orb-control-bar:has(> .orb-control-group) .orb-button:not(:is(.orb-popover, .orb-menu) *) {
  position: relative;
  height: 2.5rem;
}
.orb-control-group .orb-button:not(:is(.orb-popover, .orb-menu) *) {
  margin-left: -1px;
}
.orb-control-group .orb-button:not(:is(.orb-popover, .orb-menu) *):is(:hover, :focus-visible) {
  z-index: 1;
}
.orb-control-bar > .orb-button {
  width: 3.5rem;
}

::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: var(--aa-mid);
  border-radius: 0;
}
::-webkit-scrollbar-thumb:hover {
  background: var(--aa-ink);
}
`

// Terminal: a family (one card, a swatch per colour set). Every member
// shares TERMINAL_CSS, which only reads tokens, so a variant is just a
// palette; terminalTokens() turns one into the full token set.

const TERMINAL_CSS = `/* A terminal UI: every pane is a box of 2px rules on one shared
   background, its name cut into the top edge. The box under the pointer or
   holding focus lights up in the accent. Colours come from the tokens only,
   so all variants share this sheet. */
:root {
  --tm-rule: 2px;
  --tm-gap: 8px;
}

/* Desktop: boxes with gaps between them. */
@media (min-width: 1024px) {
  /* No top padding: the panes' wrapper clips, so the top gap is the boxes'
     own margin, which leaves room for their labels inside it. */
  .orb-layout {
    padding: 0 var(--tm-gap) var(--tm-gap);
    background-color: var(--orb-bg-app);
  }
  .orb-room-list,
  .orb-member-list,
  .orb-header {
    margin-top: calc(var(--tm-gap) + 2px);
  }
  .orb-room-list,
  .orb-user-panel,
  .orb-member-list,
  .orb-header,
  .orb-chat,
  .orb-voice-grid {
    border: var(--tm-rule) solid var(--orb-border);
  }
  .orb-room-list,
  .orb-user-panel {
    margin-right: var(--tm-gap);
  }
  .orb-room-list {
    margin-bottom: var(--tm-gap);
  }
  .orb-member-list {
    margin-left: var(--tm-gap);
  }
  .orb-chat,
  .orb-voice-grid {
    margin-top: var(--tm-gap);
  }
  :is(.orb-room-list, .orb-user-panel, .orb-member-list, .orb-header, .orb-chat, .orb-voice-grid):is(
      :hover,
      :focus-within
    ) {
    border-color: var(--orb-accent);
  }

  /* Labels in the top rule (only on boxes that don't scroll themselves). */
  .orb-user-panel,
  .orb-chat {
    position: relative;
  }
  :is(.orb-room-list, .orb-user-panel, .orb-member-list, .orb-chat)::before {
    position: absolute;
    z-index: 2;
    top: calc(var(--tm-rule) / -2 - 0.5rem - 1px);
    left: 0.75rem;
    padding: 0 0.4rem;
    background-color: var(--orb-bg-primary);
    color: var(--orb-text-muted);
    font: 500 0.75rem/1rem var(--orb-font-mono);
    pointer-events: none;
  }
  .orb-room-list::before {
    content: "rooms";
  }
  .orb-user-panel::before {
    content: "you";
  }
  .orb-member-list::before {
    content: "members";
  }
  .orb-chat::before {
    content: "messages";
  }
  :is(.orb-room-list, .orb-user-panel, .orb-member-list, .orb-chat):is(:hover, :focus-within)::before {
    color: var(--orb-accent);
  }

  /* The composer row is already as tall as the user panel
     (--orb-dock-height): the composer box fills it edge to edge, a gap
     under the message box as under the room list. */
  .orb-chat {
    margin-bottom: var(--tm-gap);
  }
  :has(> * > .orb-composer) {
    padding: 0;
  }
  .orb-composer {
    padding-block: calc((var(--orb-dock-height) - 2 * var(--tm-rule) - 2rem) / 2);
  }
  /* Who's typing: a label in the composer box's top rule. */
  .orb-typing {
    z-index: 2;
    top: calc(var(--tm-rule) / 2 - 0.5rem);
    bottom: auto;
    left: 0.75rem;
    max-width: calc(100% - 1.5rem);
    padding: 0;
    font: 500 0.75rem/1rem var(--orb-font-mono);
  }
  .orb-typing:has(span) {
    padding: 0 0.4rem;
    background-color: var(--orb-bg-primary);
  }
}

/* Bars inside the boxes: a thin rule instead of a filled strip. */
.orb-pane-header {
  border-bottom-color: var(--orb-border-subtle);
}
.orb-header,
.orb-pane-header {
  background-color: var(--orb-bg-primary);
}
@media (max-width: 1023.98px) {
  .orb-header {
    border-bottom: var(--tm-rule) solid var(--orb-border);
  }
}

/* Categories read as comments. */
.orb-category {
  text-transform: lowercase;
}
.orb-category > span:first-child::before {
  content: "// ";
  color: var(--orb-text-faint);
}

/* The chosen row: a prompt marker in the left gutter. */
:is(.orb-room-item, .orb-dm-item)[data-selected] {
  position: relative;
  background-color: var(--orb-bg-selected);
}
:is(.orb-room-item, .orb-dm-item)[data-selected]::before {
  content: ">";
  position: absolute;
  top: 50%;
  left: -0.05rem;
  transform: translateY(-50%);
  color: var(--orb-accent);
  font: 700 0.75rem/1 var(--orb-font-mono);
}
.orb-room-item[data-unread] {
  font-weight: 700;
}

/* Highlighted menu rows invert to the accent. */
.orb-menu-item:is(:hover, [data-active]):not(:disabled) {
  --orb-text-primary: var(--orb-text-on-accent);
  --orb-text-secondary: var(--orb-text-on-accent);
  --orb-text-muted: var(--orb-text-on-accent);
  --orb-text-faint: var(--orb-text-on-accent);
  background-color: var(--orb-accent);
  color: var(--orb-text-on-accent);
}
.orb-menu-item:is(:hover, [data-active]):not(:disabled) [style*="color"] {
  color: var(--orb-text-on-accent) !important;
}

/* Buttons: outlined boxes; hover fills with the accent. */
.orb-button-secondary {
  background-color: transparent;
  box-shadow: inset 0 0 0 1px var(--orb-border-strong);
  color: var(--orb-text-secondary);
}
.orb-button-secondary:hover:not(:disabled) {
  --orb-text-primary: var(--orb-text-on-accent);
  --orb-text-secondary: var(--orb-text-on-accent);
  --orb-text-muted: var(--orb-text-on-accent);
  background-color: var(--orb-accent);
  box-shadow: inset 0 0 0 1px var(--orb-accent);
  color: var(--orb-text-on-accent);
}
.orb-button-secondary:disabled {
  box-shadow: inset 0 0 0 1px var(--orb-border);
  color: var(--orb-text-faint);
}
.orb-button-danger-outline {
  background-color: transparent;
  box-shadow: inset 0 0 0 1px var(--orb-danger);
  color: var(--orb-danger);
}
.orb-button-danger-outline:hover:not(:disabled) {
  background-color: var(--orb-danger-fill);
  color: var(--orb-text-on-fill);
}

.orb-reaction {
  box-shadow: inset 0 0 0 1px var(--orb-border);
}
.orb-reaction:hover {
  box-shadow: inset 0 0 0 1px var(--orb-accent);
}

/* Fields: a rule that lights up when focused. */
.orb-input {
  border-color: var(--orb-border);
}
.orb-input:is(:focus, :focus-within) {
  border-color: var(--orb-accent);
}
/* The composer's frame is the box (it also holds uploads); its own classes
   colour the rule: accent on focus, dashed while a file is dragged over. */
:has(> .orb-composer) {
  border-width: var(--tm-rule);
  background-color: var(--orb-bg-primary);
}

.orb-switch,
.orb-switch > * {
  border-radius: 0;
}

/* Floating boxes: a strong rule, no soft shadow. */
.orb-menu,
.orb-popover {
  border: var(--tm-rule) solid var(--orb-border-strong);
  box-shadow: none;
}
.orb-tooltip {
  border-color: var(--orb-border-strong);
  box-shadow: none;
}
.orb-modal-backdrop > * {
  box-shadow: 0 0 0 var(--tm-rule) var(--orb-border-strong);
}

/* Voice: tiles are boxes; a speaker's box turns the speaking colour. */
.orb-voice-tile {
  box-shadow: 0 0 0 1px var(--orb-border);
}
.orb-voice-tile[data-speaking] {
  box-shadow: 0 0 0 var(--tm-rule) var(--orb-speaking);
}
/* Desktop call controls: a box of square tiles sharing their edges. */
.orb-control-bar:has(> .orb-control-group) {
  gap: 6px;
  padding: 6px;
  border: var(--tm-rule) solid var(--orb-border);
  background-color: var(--orb-bg-primary);
}
.orb-control-group {
  gap: 0;
  padding: 0 0 0 1px;
  background-color: transparent;
}
.orb-control-bar:has(> .orb-control-group) .orb-button:not(:is(.orb-popover, .orb-menu) *) {
  position: relative;
  height: 2.5rem;
}
.orb-control-group .orb-button:not(:is(.orb-popover, .orb-menu) *) {
  margin-left: -1px;
}
.orb-control-group .orb-button:not(:is(.orb-popover, .orb-menu) *):is(:hover, :focus-visible) {
  z-index: 1;
}
.orb-control-bar > .orb-button {
  width: 3.5rem;
}

::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: var(--orb-border);
  border-radius: 0;
}
::-webkit-scrollbar-thumb:hover {
  background: var(--orb-accent);
}
`

/** The colours a Terminal variant is made of (from each palette's public spec). */
interface TerminalPalette {
  base: "dark" | "light"
  /** Every pane: the app, the boxes, menus. */
  bg: string
  /** Fields, hovered rows, chips. */
  raised: string
  /** Box rules, and the strong rule of floating boxes. */
  line: string
  strong: string
  text: string
  text2: string
  muted: string
  faint: string
  accent: string
  link: string
  red: string
  green: string
  yellow: string
  blue: string
  /** Text on the accent and on status fills. */
  onAccent: string
  onFill: string
}

function rgbOf(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
}

/** `a` mixed with `b`, `t` of the way towards `b` (#rrggbb). */
function mixHex(a: string, b: string, t: number): string {
  const [x, y] = [rgbOf(a), rgbOf(b)]
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i] - v) * t)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`
}

function alphaHex(hex: string, alpha: number): string {
  return `rgba(${rgbOf(hex).join(", ")}, ${alpha})`
}

function terminalTokens(p: TerminalPalette): Record<string, string> {
  const dark = p.base === "dark"
  // Hover: lighter on dark themes, darker on light ones.
  const hover = (c: string) => (dark ? mixHex(c, p.text, 0.2) : mixHex(c, "#000000", 0.15))
  const tint = (c: string) => mixHex(p.bg, c, 0.2)
  const status = (name: string, c: string) => ({
    [name]: c,
    [`${name}-fill`]: c,
    [`${name}-fill-hover`]: hover(c),
    [`${name}-tint`]: tint(c),
  })
  return {
    "bg-app": p.bg,
    "bg-primary": p.bg,
    "bg-secondary": p.bg,
    "bg-tertiary": p.raised,
    "bg-hover": p.raised,
    "bg-strong": p.line,
    "bg-elevated": p.bg,
    "bg-input": mixHex(p.bg, p.raised, 0.5),
    "bg-selected": mixHex(p.bg, p.accent, 0.18),
    "border-subtle": mixHex(p.bg, p.line, 0.5),
    border: p.line,
    "border-strong": p.strong,
    backdrop: dark ? "rgba(0, 0, 0, 0.6)" : "rgba(0, 0, 0, 0.35)",
    "text-primary": p.text,
    "text-secondary": p.text2,
    "text-muted": p.muted,
    "text-faint": p.faint,
    "text-link": p.link,
    "text-on-accent": p.onAccent,
    "text-on-fill": p.onFill,
    accent: p.accent,
    "accent-hover": hover(p.accent),
    "accent-tint": alphaHex(p.accent, 0.16),
    focus: p.accent,
    selection: alphaHex(p.accent, 0.3),
    "mention-bg": alphaHex(p.yellow, 0.12),
    "mention-border": p.yellow,
    ...status("danger", p.red),
    ...status("success", p.green),
    ...status("warning", p.yellow),
    ...status("info", p.blue),
    online: p.green,
    idle: p.yellow,
    dnd: p.red,
    offline: p.faint,
    speaking: p.green,
    soundboard: p.accent,
    "scrollbar-thumb": p.line,
    "scrollbar-track": p.bg,
  }
}

const TERMINAL_FAMILY = "terminal"

function terminal(id: string, variant: string, palette: TerminalPalette): BuiltinTheme {
  return {
    id,
    family: TERMINAL_FAMILY,
    variant,
    theme: {
      schema: 1,
      name: `Terminal ${variant}`,
      description: "Monospace panes in labelled boxes, like a terminal UI",
      author: "Inspired by refact0r's system24",
      base: palette.base,
      radius: "square",
      fonts: { sans: "mono", heading: "mono", mono: "mono" },
      tokens: terminalTokens(palette),
      css: TERMINAL_CSS,
    },
  }
}

// Dark and Light are Orbital's own greys; the rest follow the published
// palettes (Catppuccin, Rosé Pine, Everforest, Tokyo Night, Nord), with
// Nord's red lightened so dark text on a danger button stays readable.
const TERMINAL_THEMES: BuiltinTheme[] = [
  terminal("terminal", "Dark", {
    base: "dark",
    bg: "#161616",
    raised: "#242424",
    line: "#3a3a3a",
    strong: "#5c5c5c",
    text: "#e8e8e8",
    text2: "#c8c8c8",
    muted: "#8e8e8e",
    faint: "#6b6b6b",
    accent: "#c4a7e7",
    link: "#9fc4ec",
    red: "#f0a0a0",
    green: "#9fd8bf",
    yellow: "#e8d08f",
    blue: "#9fc4ec",
    onAccent: "#161616",
    onFill: "#161616",
  }),
  terminal("terminal-light", "Light", {
    base: "light",
    bg: "#f3f3f1",
    raised: "#e6e6e3",
    line: "#c9c9c5",
    strong: "#7c7c77",
    text: "#1c1c1c",
    text2: "#383838",
    muted: "#5f5f5b",
    faint: "#85857f",
    accent: "#5d3f94",
    link: "#2a5a99",
    red: "#a8302f",
    green: "#25704f",
    yellow: "#7d5a0c",
    blue: "#2a5a99",
    onAccent: "#ffffff",
    onFill: "#ffffff",
  }),
  terminal("terminal-mocha", "Catppuccin Mocha", {
    base: "dark",
    bg: "#1e1e2e",
    raised: "#313244",
    line: "#45475a",
    strong: "#6c7086",
    text: "#cdd6f4",
    text2: "#bac2de",
    muted: "#a6adc8",
    faint: "#7f849c",
    accent: "#cba6f7",
    link: "#89b4fa",
    red: "#f38ba8",
    green: "#a6e3a1",
    yellow: "#f9e2af",
    blue: "#89b4fa",
    onAccent: "#1e1e2e",
    onFill: "#1e1e2e",
  }),
  terminal("terminal-macchiato", "Catppuccin Macchiato", {
    base: "dark",
    bg: "#24273a",
    raised: "#363a4f",
    line: "#494d64",
    strong: "#6e738d",
    text: "#cad3f5",
    text2: "#b8c0e0",
    muted: "#a5adcb",
    faint: "#8087a2",
    accent: "#c6a0f6",
    link: "#8aadf4",
    red: "#ed8796",
    green: "#a6da95",
    yellow: "#eed49f",
    blue: "#8aadf4",
    onAccent: "#24273a",
    onFill: "#24273a",
  }),
  terminal("terminal-rose-pine", "Rosé Pine", {
    base: "dark",
    bg: "#191724",
    raised: "#26233a",
    line: "#403d52",
    strong: "#6e6a86",
    text: "#e0def4",
    text2: "#c9c6e0",
    muted: "#908caa",
    faint: "#6e6a86",
    accent: "#c4a7e7",
    link: "#9ccfd8",
    red: "#eb6f92",
    green: "#9ccfd8",
    yellow: "#f6c177",
    blue: "#ebbcba",
    onAccent: "#191724",
    onFill: "#191724",
  }),
  terminal("terminal-rose-pine-moon", "Rosé Pine Moon", {
    base: "dark",
    bg: "#232136",
    raised: "#393552",
    line: "#44415a",
    strong: "#6e6a86",
    text: "#e0def4",
    text2: "#c9c6e0",
    muted: "#908caa",
    faint: "#6e6a86",
    accent: "#c4a7e7",
    link: "#9ccfd8",
    red: "#eb6f92",
    green: "#9ccfd8",
    yellow: "#f6c177",
    blue: "#ea9a97",
    onAccent: "#232136",
    onFill: "#232136",
  }),
  terminal("terminal-everforest", "Everforest", {
    base: "dark",
    bg: "#2d353b",
    raised: "#3d484d",
    line: "#475258",
    strong: "#7a8478",
    text: "#d3c6aa",
    text2: "#c5b99d",
    muted: "#9da9a0",
    faint: "#859289",
    accent: "#a7c080",
    link: "#7fbbb3",
    red: "#e67e80",
    green: "#a7c080",
    yellow: "#dbbc7f",
    blue: "#7fbbb3",
    onAccent: "#2d353b",
    onFill: "#2d353b",
  }),
  terminal("terminal-tokyo-night", "Tokyo Night", {
    base: "dark",
    bg: "#1a1b26",
    raised: "#292e42",
    line: "#3b4261",
    strong: "#565f89",
    text: "#c0caf5",
    text2: "#a9b1d6",
    muted: "#8e95b8",
    faint: "#737aa2",
    accent: "#7aa2f7",
    link: "#7dcfff",
    red: "#f7768e",
    green: "#9ece6a",
    yellow: "#e0af68",
    blue: "#7dcfff",
    onAccent: "#1a1b26",
    onFill: "#1a1b26",
  }),
  terminal("terminal-nord", "Nord", {
    base: "dark",
    bg: "#2e3440",
    raised: "#3b4252",
    line: "#434c5e",
    strong: "#4c566a",
    text: "#eceff4",
    text2: "#e5e9f0",
    muted: "#a3abba",
    faint: "#7b8496",
    accent: "#88c0d0",
    link: "#88c0d0",
    red: "#d98890",
    green: "#a3be8c",
    yellow: "#ebcb8b",
    blue: "#81a1c1",
    onAccent: "#2e3440",
    onFill: "#2e3440",
  }),
]

export const BUILTIN_THEMES: readonly BuiltinTheme[] = [
  {
    id: "default",
    theme: {
      schema: 1,
      name: "Default",
      description: "Classic dark gray",
      base: "dark",
      tokens: DEFAULT_TOKENS,
    },
  },
  {
    id: "true-black",
    theme: {
      schema: 1,
      name: "True Black",
      description: "Pure black for OLED",
      base: "dark",
      tokens: {
        "bg-app": "#000000",
        "bg-primary": "#000000",
        "bg-secondary": "#0a0a0a",
        "bg-tertiary": "#171717",
        "bg-hover": "#262626",
        "bg-strong": "#404040",
        border: "#262626",
        "border-strong": "#404040",
        "text-primary": "#ffffff",
        "text-secondary": "#e5e5e5",
        "text-muted": "#a3a3a3",
        "text-faint": "#737373",
        accent: "#4f46e5",
        "accent-hover": "#6366f1",
        "text-on-accent": "#ffffff",
        backdrop: "rgba(0, 0, 0, 0.85)",
      },
    },
  },
  {
    id: "retrowave",
    theme: {
      schema: 1,
      name: "Retrowave",
      description: "Sunset orange",
      base: "dark",
      tokens: {
        "bg-primary": "#0d0221",
        "bg-secondary": "#190a33",
        "bg-tertiary": "#291447",
        "bg-hover": "#3a1d5e",
        border: "#5a3085",
        "text-primary": "#fff4e6",
        "text-secondary": "#e8d4c4",
        "text-muted": "#b8a090",
        accent: "#ff6b35",
        "accent-hover": "#ff8c5a",
        "text-on-accent": "#ffffff",
        backdrop: "rgba(0, 0, 0, 0.75)",
      },
    },
  },
  {
    id: "catppuccin",
    theme: {
      schema: 1,
      name: "Catppuccin",
      description: "Soft pastel pink",
      base: "dark",
      tokens: {
        "bg-primary": "#181926",
        "bg-secondary": "#1e2030",
        "bg-tertiary": "#313244",
        "bg-hover": "#45475a",
        border: "#585b70",
        "text-primary": "#cad3f5",
        "text-secondary": "#a5adcb",
        "text-muted": "#7f849c",
        accent: "#f5bde6",
        "accent-hover": "#f0b0dc",
        "text-on-accent": "#1e2030",
        backdrop: "rgba(0, 0, 0, 0.7)",
      },
    },
  },
  {
    id: "solarized",
    theme: {
      schema: 1,
      name: "Solarized",
      description: "Warm earth tones",
      base: "dark",
      tokens: {
        "bg-primary": "#001a21",
        "bg-secondary": "#002b36",
        "bg-tertiary": "#073642",
        "bg-hover": "#094050",
        border: "#0b5260",
        "text-primary": "#eee8d5",
        "text-secondary": "#d3cbb8",
        "text-muted": "#93a1a1",
        accent: "#cb4b16",
        "accent-hover": "#e85d04",
        "text-on-accent": "#ffffff",
        backdrop: "rgba(0, 20, 30, 0.8)",
      },
    },
  },
  {
    id: "vgui-olive",
    theme: {
      schema: 1,
      name: "VGUI Olive",
      description: "Early-2000s olive game launcher: bevels, mustard selection, square corners",
      author: "Inspired by Ghostq's VGUI Classic",
      base: "dark",
      radius: "square",
      fonts: { sans: "classic", heading: "verdana", mono: "mono" },
      tokens: {
        "bg-app": "#4c5844",
        "bg-primary": "#3e4637",
        "bg-secondary": "#4c5844",
        "bg-tertiary": "#343b2e",
        "bg-hover": "#5a6a50",
        "bg-strong": "#66755b",
        "bg-elevated": "#4c5844",
        "bg-input": "#343b2e",
        "bg-selected": "#958831",
        "border-subtle": "#31372a",
        border: "#282e22",
        "border-strong": "#8c9284",
        backdrop: "rgba(20, 24, 16, 0.7)",
        "text-primary": "#dee5d7",
        "text-secondary": "#b8c2ac",
        "text-muted": "#98a38c",
        "text-faint": "#7e8a72",
        "text-link": "#c4b550",
        "text-on-accent": "#ffffff",
        "text-on-fill": "#ffffff",
        accent: "#958831",
        "accent-hover": "#a99b3b",
        "accent-tint": "rgba(149, 136, 49, 0.28)",
        focus: "#c4b550",
        selection: "rgba(149, 136, 49, 0.6)",
        "mention-bg": "rgba(196, 181, 80, 0.12)",
        "mention-border": "#c4b550",
        danger: "#e08a76",
        "danger-fill": "#9a3f2c",
        "danger-fill-hover": "#7d3324",
        "danger-tint": "#5a2a20",
        success: "#9cc43e",
        "success-fill": "#6f8f2a",
        "success-fill-hover": "#5c7723",
        "success-tint": "#3c4a22",
        warning: "#c4b550",
        "warning-fill": "#958831",
        "warning-fill-hover": "#82762a",
        "warning-tint": "#4d4620",
        info: "#7fa8c9",
        "info-fill": "#4f7393",
        "info-fill-hover": "#3f5f7a",
        "info-tint": "#2c3d4c",
        online: "#9cc43e",
        idle: "#c4b550",
        dnd: "#c0543c",
        offline: "#98a38c",
        speaking: "#9cc43e",
        soundboard: "#c4b550",
        "scrollbar-thumb": "#5a6a50",
        "scrollbar-track": "#343b2e",
      },
      css: VGUI_CSS,
    },
  },
  {
    id: "classic-95",
    theme: {
      schema: 1,
      name: "Classic 95",
      description: "Grey 3D desktop: raised buttons, navy title bars, teal backdrop",
      base: "light",
      radius: "square",
      fonts: { sans: "classic", heading: "classic", mono: "mono" },
      gradients: { header: "linear-gradient(90deg, #000080, #1084d0)" },
      tokens: {
        "bg-app": "#008080",
        "bg-primary": "#ffffff",
        "bg-secondary": "#c0c0c0",
        "bg-tertiary": "#dfdfdf",
        "bg-hover": "#d4d0c8",
        "bg-strong": "#808080",
        "bg-elevated": "#c0c0c0",
        "bg-input": "#ffffff",
        "bg-selected": "#000080",
        "border-subtle": "#808080",
        border: "#808080",
        "border-strong": "#000000",
        backdrop: "rgba(0, 0, 0, 0.3)",
        "text-primary": "#000000",
        "text-secondary": "#222222",
        "text-muted": "#404040",
        "text-faint": "#808080",
        "text-link": "#0000ee",
        "text-on-accent": "#ffffff",
        "text-on-fill": "#ffffff",
        accent: "#000080",
        "accent-hover": "#1084d0",
        "accent-tint": "#c6c6f0",
        focus: "#000000",
        selection: "rgba(0, 0, 128, 0.3)",
        "mention-bg": "rgba(255, 255, 0, 0.25)",
        "mention-border": "#808000",
        danger: "#aa0000",
        "danger-fill": "#c00000",
        "danger-fill-hover": "#a00000",
        "danger-tint": "#ffd8d8",
        success: "#006400",
        "success-fill": "#008000",
        "success-fill-hover": "#006000",
        "success-tint": "#d8f0d8",
        warning: "#806000",
        "warning-fill": "#a07800",
        "warning-fill-hover": "#806000",
        "warning-tint": "#fff4c0",
        info: "#000080",
        "info-fill": "#000080",
        "info-fill-hover": "#1084d0",
        "info-tint": "#d8e4f8",
        online: "#008000",
        idle: "#c0a000",
        dnd: "#c00000",
        offline: "#808080",
        speaking: "#00a000",
        soundboard: "#800080",
        "scrollbar-thumb": "#c0c0c0",
        "scrollbar-track": "#dfdfdf",
      },
      css: CLASSIC95_CSS,
    },
  },
  {
    id: "classic-xp",
    theme: {
      schema: 1,
      name: "Classic XP",
      description: "Blue desktop: glossy title bars, beige controls, Explorer-style sidebars",
      base: "light",
      radius: "default",
      fonts: { sans: "classic", heading: "classic", mono: "mono" },
      gradients: {
        header:
          "linear-gradient(180deg, #3d95ff 0%, #0a5cf0 10%, #0058ee 50%, #0054e3 88%, #003db8 100%)",
        // Bottom slightly lighter than the reference #6375d6 so dark text on
        // the pane passes 4.5:1 at both ends.
        sidebar: "linear-gradient(180deg, #7ba2e7, #6b84dc)",
        accent: "linear-gradient(180deg, #5eac56 0%, #3c8f3c 15%, #2f7a2f 55%, #276b27 100%)",
        app: "linear-gradient(180deg, #5a8fe0, #2e62c4)",
      },
      tokens: {
        "bg-app": "#3a6ea5",
        "bg-primary": "#ffffff",
        "bg-secondary": "#ece9d8",
        "bg-tertiary": "#f5f4ea",
        "bg-hover": "#c1d2ee",
        "bg-strong": "#d6d0c5",
        "bg-elevated": "#ffffff",
        "bg-input": "#ffffff",
        "bg-selected": "#316ac5",
        "border-subtle": "#d6d0c5",
        border: "#aca899",
        "border-strong": "#003c74",
        backdrop: "rgba(0, 0, 0, 0.35)",
        "text-primary": "#000000",
        "text-secondary": "#333333",
        "text-muted": "#5f5e57",
        "text-faint": "#8c8a80",
        "text-link": "#0066cc",
        "text-on-accent": "#ffffff",
        "text-on-fill": "#ffffff",
        accent: "#316ac5",
        "accent-hover": "#0054e3",
        "accent-tint": "#d6dff7",
        focus: "#000000",
        selection: "rgba(49, 106, 197, 0.35)",
        "mention-bg": "#ffffe1",
        "mention-border": "#c8a400",
        // Fills are a shade darker than the reference reds, greens and amber
        // so white text on them passes 4.5:1.
        danger: "#b33a1c",
        "danger-fill": "#c8401f",
        "danger-fill-hover": "#a8341a",
        "danger-tint": "#fce3da",
        success: "#2c7a2c",
        "success-fill": "#2f7a2f",
        "success-fill-hover": "#276b27",
        "success-tint": "#dff2da",
        warning: "#8a5a00",
        "warning-fill": "#9e6400",
        "warning-fill-hover": "#855400",
        "warning-tint": "#fff4c8",
        info: "#0054e3",
        "info-fill": "#316ac5",
        "info-fill-hover": "#0054e3",
        "info-tint": "#e1eafa",
        online: "#3bb43b",
        idle: "#f7a828",
        dnd: "#d52b1e",
        offline: "#8c8c8c",
        speaking: "#3bb43b",
        soundboard: "#7b3fa0",
        "scrollbar-thumb": "#b9cbf3",
        "scrollbar-track": "#f2f1ea",
      },
      css: CLASSIC_XP_CSS,
    },
  },
  {
    id: "android-archive",
    theme: {
      schema: 1,
      name: "Android Archive",
      description: "Sand paper and ink: line-art wallpaper, inverted selection, square frames",
      author: "Inspired by AccraZed's YoRHA UI",
      base: "light",
      radius: "square",
      fonts: { sans: "system", heading: "system", mono: "mono" },
      // The panes are the wallpaper's own sand, so they can be very
      // see-through without hurting the text on them.
      background: {
        asset: "builtin:android-archive",
        fit: "cover",
        position: "center",
        blur: 0,
        dim: 0,
        surface_opacity: 0.3,
      },
      tokens: {
        "bg-app": "#cec8b0",
        "bg-primary": "#d4ceb6",
        "bg-secondary": "#c8c2a9",
        "bg-tertiary": "#bfb99f",
        "bg-hover": "#c3bda3",
        "bg-strong": "#a9a389",
        "bg-elevated": "#d9d4be",
        "bg-input": "#e0dbc7",
        "bg-selected": "#4e4b42",
        "border-subtle": "#b3ad94",
        border: "#9c9781",
        "border-strong": "#4e4b42",
        backdrop: "rgba(52, 49, 42, 0.45)",
        "text-primary": "#3f3c33",
        "text-secondary": "#4a473d",
        "text-muted": "#5e5a4e",
        "text-faint": "#7a7564",
        "text-link": "#8c3b25",
        "text-on-accent": "#dad4bb",
        "text-on-fill": "#f4f1e6",
        accent: "#4e4b42",
        "accent-hover": "#3f3c33",
        "accent-tint": "rgba(78, 75, 66, 0.14)",
        focus: "#4e4b42",
        selection: "rgba(78, 75, 66, 0.3)",
        "mention-bg": "rgba(181, 83, 60, 0.14)",
        "mention-border": "#b5533c",
        danger: "#9a3a22",
        "danger-fill": "#a8452d",
        "danger-fill-hover": "#8e3824",
        "danger-tint": "#e3c2b2",
        success: "#4a6a2a",
        "success-fill": "#4d6b2c",
        "success-fill-hover": "#3f5a23",
        "success-tint": "#c9d0a8",
        warning: "#7a5410",
        "warning-fill": "#8a5e12",
        "warning-fill-hover": "#734e0e",
        "warning-tint": "#e0cfa0",
        info: "#3d5566",
        "info-fill": "#46606f",
        "info-fill-hover": "#3a5060",
        "info-tint": "#c2c8c2",
        online: "#5b7f35",
        idle: "#b08a2e",
        dnd: "#b5533c",
        offline: "#8f8a76",
        speaking: "#5b7f35",
        soundboard: "#7d4f73",
        "scrollbar-thumb": "#9c9781",
        "scrollbar-track": "#c8c2a9",
      },
      css: ANDROID_ARCHIVE_CSS,
    },
  },
  ...TERMINAL_THEMES,
]

export const DEFAULT_BUILTIN = BUILTIN_THEMES[0]

/** Theme families; their members carry `family`/`variant` in BUILTIN_THEMES. */
export const BUILTIN_FAMILIES: readonly BuiltinFamily[] = [
  {
    id: TERMINAL_FAMILY,
    name: "Terminal",
    description: "Monospace panes in labelled boxes, like a terminal UI",
    variants: TERMINAL_THEMES.map((t) => t.id),
    auto: { light: "terminal-light", dark: "terminal" },
  },
]

export function builtinById(id: string): BuiltinTheme | undefined {
  return BUILTIN_THEMES.find((b) => b.id === id)
}

/**
 * The family a built-in id (a member or the family's Auto id) belongs to.
 * Pure helpers take the lists as arguments so tests can use fixtures.
 */
export function familyOf(
  id: string,
  families: readonly BuiltinFamily[] = BUILTIN_FAMILIES,
): BuiltinFamily | undefined {
  return families.find((f) => f.variants.includes(id) || (f.auto && autoId(f) === id))
}

/**
 * The concrete theme for a built-in id: an Auto id picks its family's light
 * or dark member.
 */
export function resolveBuiltin(
  id: string,
  prefersDark: boolean,
  themes: readonly BuiltinTheme[] = BUILTIN_THEMES,
  families: readonly BuiltinFamily[] = BUILTIN_FAMILIES,
): BuiltinTheme | undefined {
  const auto = families.find((f) => f.auto && autoId(f) === id)?.auto
  const concrete = auto ? (prefersDark ? auto.dark : auto.light) : id
  return themes.find((b) => b.id === concrete)
}

/** A saved built-in id this version knows (a theme or an Auto swatch). */
export function isBuiltinId(id: string): boolean {
  return !!resolveBuiltin(id, false)
}

/** Settings cards: one per theme, one per family at its first member's place. */
export function builtinCards(
  themes: readonly BuiltinTheme[] = BUILTIN_THEMES,
  families: readonly BuiltinFamily[] = BUILTIN_FAMILIES,
): BuiltinCard[] {
  const out: BuiltinCard[] = []
  const placed = new Set<string>()
  for (const b of themes) {
    const family = b.family ? families.find((f) => f.id === b.family) : undefined
    if (!family) {
      out.push({ kind: "single", builtin: b })
      continue
    }
    if (placed.has(family.id)) continue
    placed.add(family.id)
    const members = family.variants
      .map((id) => themes.find((t) => t.id === id))
      .filter((t): t is BuiltinTheme => !!t)
    out.push({ kind: "family", family, members })
  }
  return out
}
