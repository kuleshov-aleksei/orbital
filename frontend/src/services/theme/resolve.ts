// Turns a ThemeDefinition into the full set of --orb-* values. Tokens a theme
// leaves out are derived from the ones it sets (an elevated surface follows
// the secondary one, focus follows the accent…), so a theme with a handful of
// colors still looks coherent. Base tokens it leaves out take the Default
// theme's value (or the light defaults for `base: "light"`).
import { TOKENS, type TokenName } from "./tokens"
import { DEFAULT_MONO_STACK, FONT_STACKS } from "./fonts"
import type { ThemeDefinition } from "./types"

export type ResolvedTokens = Record<TokenName, string>

const DEFAULTS = Object.fromEntries(TOKENS.map((t) => [t.name, t.default])) as ResolvedTokens

/** Status colors readable on light surfaces (used when a light theme sets none). */
const LIGHT_DEFAULTS: Partial<ResolvedTokens> = {
  backdrop: "rgba(0, 0, 0, 0.4)",
  "text-link": "#4338ca",
  danger: "#b91c1c",
  "danger-tint": "#fee2e2",
  success: "#15803d",
  "success-tint": "#dcfce7",
  warning: "#a16207",
  "warning-tint": "#fef9c3",
  info: "#1d4ed8",
  "info-tint": "#dbeafe",
  "mention-bg": "rgba(234, 179, 8, 0.15)",
  "mention-border": "#ca8a04",
}

const mix = (a: string, b: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, ${b})`
const alpha = (a: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, transparent)`

/** Derivations for tokens a theme does not set, applied in this order. */
const DERIVED: [TokenName, (t: ResolvedTokens, light: boolean) => string][] = [
  ["bg-app", (t, light) => mix(t["bg-primary"], light ? "#ffffff" : "#000000", 65)],
  ["bg-elevated", (t) => t["bg-secondary"]],
  ["bg-input", (t) => t["bg-tertiary"]],
  ["bg-selected", (t) => t["bg-hover"]],
  ["bg-strong", (t) => mix(t["bg-hover"], t["text-muted"], 70)],
  ["border-subtle", (t) => t["bg-tertiary"]],
  ["border-strong", (t) => mix(t.border, t["text-muted"], 60)],
  ["text-faint", (t) => mix(t["text-muted"], t["bg-primary"], 70)],
  ["text-link", (t, light) => (light ? t.accent : t["accent-hover"])],
  ["accent-tint", (t) => mix(t.accent, t["bg-primary"], 35)],
  ["focus", (t) => t.accent],
  ["selection", (t) => alpha(t.accent, 45)],
  ["offline", (t) => t["text-faint"]],
  ["scrollbar-thumb", (t) => t["bg-hover"]],
  ["scrollbar-track", (t) => t["bg-secondary"]],
]

const DERIVED_NAMES = new Set(DERIVED.map(([name]) => name))

/** Tokens that follow others when a theme leaves them out. */
export const DERIVED_TOKEN_NAMES: ReadonlySet<TokenName> = DERIVED_NAMES

export function resolveTokens(theme: ThemeDefinition): ResolvedTokens {
  const light = theme.base === "light"
  const out = {} as ResolvedTokens
  for (const { name } of TOKENS) {
    if (DERIVED_NAMES.has(name) && theme.tokens[name] === undefined) continue
    out[name] = theme.tokens[name] ?? (light ? LIGHT_DEFAULTS[name] : undefined) ?? DEFAULTS[name]
  }
  for (const [name, derive] of DERIVED) {
    if (out[name] === undefined) out[name] = derive(out, light)
  }
  return out
}

/** `--radius-*` values of the non-default corner presets. */
export const RADII: Record<"square" | "round", Record<string, string>> = {
  square: {
    xs: "0px",
    sm: "0px",
    md: "0px",
    lg: "0px",
    xl: "0px",
    "2xl": "0px",
    "3xl": "0px",
    "4xl": "0px",
  },
  round: {
    xs: "0.25rem",
    sm: "0.375rem",
    md: "0.5rem",
    lg: "0.75rem",
    xl: "1rem",
    "2xl": "1.25rem",
    "3xl": "1.75rem",
    "4xl": "2.5rem",
  },
}

/**
 * Every CSS custom property the theme sets (no background image, no custom
 * CSS: those wait for the strict CSP, see apply.ts). Usable as an inline
 * style to render a subtree in this theme (previews).
 */
export function themeVariables(theme: ThemeDefinition): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const [name, value] of Object.entries(resolveTokens(theme))) vars[`--orb-${name}`] = value
  vars["--orb-font-sans"] = FONT_STACKS[theme.fonts?.sans ?? "system"]
  vars["--orb-font-mono"] = theme.fonts?.mono ? FONT_STACKS[theme.fonts.mono] : DEFAULT_MONO_STACK
  vars["--orb-font-heading"] = theme.fonts?.heading
    ? FONT_STACKS[theme.fonts.heading]
    : "var(--orb-font-sans)"
  for (const slot of ["app", "sidebar", "header", "accent"] as const) {
    vars[`--orb-gradient-${slot}`] = theme.gradients?.[slot] ?? "none"
  }
  if (theme.radius === "square" || theme.radius === "round") {
    for (const [k, v] of Object.entries(RADII[theme.radius])) vars[`--radius-${k}`] = v
  }
  return vars
}
