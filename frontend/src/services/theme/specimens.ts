// "Where is this used?" for the theme editor (docs/specs/THEMES.md "Editor").
//
// Each token, hook and gradient slot points at a specimen: a small mock of
// the part of the app that uses it (components/themes/specimens/). The editor
// shows it in a hover card, with the hovered token swapped for a highlight
// color, or the hovered hook outlined, so authors see what a setting changes
// even when that part of the app isn't on screen. theme.test.ts checks every
// specimen really uses the tokens and hooks mapped to it.
import type { TokenName } from "./tokens"
import type { GradientSlot, ThemeDefinition } from "./types"

export const SPECIMEN_IDS = [
  "layout",
  "chat",
  "controls",
  "status",
  "menus",
  "dialog",
  "voice",
  "notices",
  "settings",
] as const

export type SpecimenId = (typeof SPECIMEN_IDS)[number]

export const TOKEN_SPECIMEN: Record<TokenName, SpecimenId> = {
  "bg-app": "layout",
  "bg-primary": "layout",
  "bg-secondary": "layout",
  "bg-tertiary": "layout",
  "bg-hover": "layout",
  "bg-strong": "controls",
  "bg-elevated": "menus",
  "bg-input": "controls",
  "bg-selected": "layout",
  "border-subtle": "layout",
  border: "controls",
  "border-strong": "controls",
  backdrop: "dialog",
  "text-primary": "layout",
  "text-secondary": "layout",
  "text-muted": "layout",
  "text-faint": "controls",
  "text-link": "chat",
  "text-on-accent": "controls",
  "text-on-fill": "status",
  accent: "controls",
  "accent-hover": "controls",
  "accent-tint": "chat",
  focus: "controls",
  selection: "chat",
  "mention-bg": "chat",
  "mention-border": "chat",
  danger: "status",
  "danger-fill": "status",
  "danger-fill-hover": "status",
  "danger-tint": "status",
  success: "status",
  "success-fill": "status",
  "success-fill-hover": "status",
  "success-tint": "status",
  warning: "status",
  "warning-fill": "status",
  "warning-fill-hover": "status",
  "warning-tint": "status",
  info: "status",
  "info-fill": "status",
  "info-fill-hover": "status",
  "info-tint": "status",
  online: "layout",
  idle: "layout",
  dnd: "layout",
  offline: "layout",
  speaking: "voice",
  soundboard: "voice",
  "scrollbar-thumb": "chat",
  "scrollbar-track": "chat",
}

/** Hook → specimen. Every hook in HOOKS must be here (theme.test.ts). */
export const HOOK_SPECIMEN: Record<string, SpecimenId> = {
  "orb-app": "layout",
  "orb-layout": "layout",
  "orb-room-list": "layout",
  "orb-category": "layout",
  "orb-room-item": "layout",
  "orb-dm-list": "chat",
  "orb-dm-item": "chat",
  "orb-user-panel": "layout",
  "orb-header": "layout",
  "orb-pane-header": "layout",
  "orb-member-list": "layout",
  "orb-member": "layout",
  "orb-chat": "chat",
  "orb-message": "chat",
  "orb-reaction": "chat",
  "orb-bot-components": "chat",
  "orb-bot-container": "chat",
  "orb-bot-button": "chat",
  "orb-composer": "chat",
  "orb-typing": "chat",
  "orb-voice-grid": "voice",
  "orb-voice-tile": "voice",
  "orb-control-bar": "voice",
  "orb-control-group": "voice",
  "orb-settings": "settings",
  "orb-menu": "menus",
  "orb-menu-item": "menus",
  "orb-popover": "menus",
  "orb-tooltip": "menus",
  "orb-toast": "notices",
  "orb-cover": "notices",
  "orb-modal-backdrop": "dialog",
  "orb-button": "controls",
  "orb-button-primary": "controls",
  "orb-button-secondary": "controls",
  "orb-button-danger": "controls",
  "orb-button-warning": "controls",
  "orb-button-danger-outline": "controls",
  "orb-button-ghost": "controls",
  "orb-input": "controls",
  "orb-switch": "controls",
}

/**
 * Hooks a specimen can't carry, and the stand-in class it uses instead.
 * `.orb-app` and `.orb-settings` draw the theme's background image as a
 * `position: fixed` layer, which would cover the whole window from a card.
 */
export const SPECIMEN_STAND_INS: Record<string, string> = {
  "orb-app": "specimen-app",
  "orb-settings": "specimen-settings",
}

export const GRADIENT_SLOT_LABELS: Record<GradientSlot, string> = {
  app: "App",
  sidebar: "Sidebars",
  header: "Headers",
  accent: "Primary buttons",
}

/** Where each gradient slot is painted: hooks to outline, and a specimen. */
export const GRADIENT_LOCATE: Record<GradientSlot, { hooks: string[]; specimen: SpecimenId }> = {
  app: { hooks: ["orb-app"], specimen: "layout" },
  sidebar: { hooks: ["orb-room-list", "orb-member-list"], specimen: "layout" },
  header: { hooks: ["orb-header"], specimen: "layout" },
  accent: { hooks: ["orb-button-primary"], specimen: "controls" },
}

/** What the editor is pointing at. */
export type LocateTarget =
  | { kind: "token"; name: TokenName }
  | { kind: "hook"; name: string }
  | { kind: "gradient"; slot: GradientSlot }

export function specimenFor(target: LocateTarget): SpecimenId {
  switch (target.kind) {
    case "token":
      return TOKEN_SPECIMEN[target.name]
    case "hook":
      return HOOK_SPECIMEN[target.name] ?? "layout"
    case "gradient":
      return GRADIENT_LOCATE[target.slot].specimen
  }
}

/** Hooks to outline for a target (none for a token: it is highlighted instead). */
export function hooksFor(target: LocateTarget): string[] {
  if (target.kind === "hook") return [target.name]
  if (target.kind === "gradient") return GRADIENT_LOCATE[target.slot].hooks
  return []
}

/** Not a theme color: it must stand out against any theme. */
export const HIGHLIGHT = "#ff00d4"
/** Used instead when the token is already magenta-ish. */
export const HIGHLIGHT_ALT = "#00e676"

/** Hue (0–360) and saturation (0–1) of an rgb triple in 0–255. */
function hueSat(r: number, g: number, b: number): [number, number] {
  const max = Math.max(r, g, b) / 255
  const min = Math.min(r, g, b) / 255
  const d = max - min
  if (d === 0) return [0, 0]
  const sat = max === 0 ? 0 : d / max
  let h: number
  if (max === r / 255) h = ((g - b) / 255 / d) % 6
  else if (max === g / 255) h = (b - r) / 255 / d + 2
  else h = (r - g) / 255 / d + 4
  return [(h * 60 + 360) % 360, sat]
}

/** A highlight that differs from `rgb` (the token's current color, if known). */
export function highlightFor(rgb: readonly number[] | null): string {
  if (!rgb) return HIGHLIGHT
  const [hue, sat] = hueSat(rgb[0], rgb[1], rgb[2])
  return sat > 0.35 && hue >= 280 && hue <= 340 ? HIGHLIGHT_ALT : HIGHLIGHT
}

/** The theme with one token swapped for `color`. */
export function withTokenHighlight(
  theme: ThemeDefinition,
  token: TokenName,
  color: string,
): ThemeDefinition {
  return { ...theme, tokens: { ...theme.tokens, [token]: color } }
}
