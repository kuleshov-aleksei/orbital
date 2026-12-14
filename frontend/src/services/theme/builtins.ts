// Themes that ship with the app. Also the reference examples in
// docs/specs/THEMES.md: VGUI Olive and Classic 95 show tokens, fonts and
// custom CSS against the orb-* hooks (hooks.ts).
import { TOKENS } from "./tokens"
import type { ThemeDefinition } from "./types"

export interface BuiltinTheme {
  id: string
  theme: ThemeDefinition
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
]

export const DEFAULT_BUILTIN = BUILTIN_THEMES[0]

export function builtinById(id: string): BuiltinTheme | undefined {
  return BUILTIN_THEMES.find((b) => b.id === id)
}
