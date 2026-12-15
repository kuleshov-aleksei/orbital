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
        "scrollbar-thumb": "#9c9781",
        "scrollbar-track": "#c8c2a9",
      },
      css: ANDROID_ARCHIVE_CSS,
    },
  },
]

export const DEFAULT_BUILTIN = BUILTIN_THEMES[0]

/** Theme families; their members carry `family`/`variant` in BUILTIN_THEMES. */
export const BUILTIN_FAMILIES: readonly BuiltinFamily[] = []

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
