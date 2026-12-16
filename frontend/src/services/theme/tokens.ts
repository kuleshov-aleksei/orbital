// Theme tokens: the colors a theme sets (docs/specs/THEMES.md "Tokens").
//
// Each token is a CSS custom property `--orb-<name>` on :root. Tailwind maps
// them to utilities in style.css (`bg-theme-bg-primary` → var(--orb-bg-primary))
// through `@theme inline`, so a subtree that sets `--orb-*` itself (a theme
// preview card) renders in that theme.
//
// Defaults are the Default theme and live in style.css (:root); keep the two
// in sync (tokens.test.ts checks it).

export type TokenGroup = "surfaces" | "text" | "accent" | "status" | "presence" | "misc"

export interface TokenInfo {
  name: string
  group: TokenGroup
  label: string
  description: string
  /** Default theme value. */
  default: string
}

export const TOKENS = [
  // Surfaces
  {
    name: "bg-app",
    group: "surfaces",
    label: "App background",
    description: "Behind everything: server rail and the window backdrop.",
    default: "#030712",
  },
  {
    name: "bg-primary",
    group: "surfaces",
    label: "Primary background",
    description: "Main panes: chat, voice grid, pages.",
    default: "#111827",
  },
  {
    name: "bg-secondary",
    group: "surfaces",
    label: "Secondary background",
    description: "Sidebars, headers, cards, modals.",
    default: "#1f2937",
  },
  {
    name: "bg-tertiary",
    group: "surfaces",
    label: "Tertiary background",
    description: "Inputs, list rows, nested cards.",
    default: "#374151",
  },
  {
    name: "bg-hover",
    group: "surfaces",
    label: "Hover",
    description: "Hovered rows and buttons.",
    default: "#4b5563",
  },
  {
    name: "bg-strong",
    group: "surfaces",
    label: "Strong surface",
    description: "Neutral buttons, badges and slider tracks.",
    default: "#6b7280",
  },
  {
    name: "bg-elevated",
    group: "surfaces",
    label: "Popovers",
    description: "Menus, popovers and tooltips.",
    default: "#1f2937",
  },
  {
    name: "bg-input",
    group: "surfaces",
    label: "Inputs",
    description: "Text fields and the message composer.",
    default: "#374151",
  },
  {
    name: "bg-selected",
    group: "surfaces",
    label: "Selected row",
    description: "The current room, channel or DM in a list.",
    default: "#4b5563",
  },
  {
    name: "border-subtle",
    group: "surfaces",
    label: "Subtle border",
    description: "Dividers between panes and rows.",
    default: "#374151",
  },
  {
    name: "border",
    group: "surfaces",
    label: "Border",
    description: "Inputs, cards and buttons.",
    default: "#4b5563",
  },
  {
    name: "border-strong",
    group: "surfaces",
    label: "Strong border",
    description: "Emphasised outlines.",
    default: "#6b7280",
  },
  {
    name: "backdrop",
    group: "surfaces",
    label: "Modal backdrop",
    description: "Dims the app behind dialogs.",
    default: "rgba(0, 0, 0, 0.7)",
  },
  // Text
  {
    name: "text-primary",
    group: "text",
    label: "Primary text",
    description: "Names, headings and message text.",
    default: "#ffffff",
  },
  {
    name: "text-secondary",
    group: "text",
    label: "Secondary text",
    description: "Descriptions and less important text.",
    default: "#d1d5db",
  },
  {
    name: "text-muted",
    group: "text",
    label: "Muted text",
    description: "Hints, timestamps and icons.",
    default: "#9ca3af",
  },
  {
    name: "text-faint",
    group: "text",
    label: "Faint text",
    description: "Placeholders and disabled text.",
    default: "#6b7280",
  },
  {
    name: "text-link",
    group: "text",
    label: "Links",
    description: "Links and accent-colored text.",
    default: "#818cf8",
  },
  {
    name: "text-on-accent",
    group: "text",
    label: "Text on accent",
    description: "Text on accent buttons and badges.",
    default: "#ffffff",
  },
  {
    name: "text-on-fill",
    group: "text",
    label: "Text on status colors",
    description: "Text on danger, success, warning and info buttons.",
    default: "#ffffff",
  },
  // Accent
  {
    name: "accent",
    group: "accent",
    label: "Accent",
    description: "Primary buttons, toggles, focus and selection.",
    default: "#4f46e5",
  },
  {
    name: "accent-hover",
    group: "accent",
    label: "Accent hover",
    description: "Hovered accent buttons.",
    default: "#6366f1",
  },
  {
    name: "accent-tint",
    group: "accent",
    label: "Accent tint",
    description: "Soft accent backgrounds (selected chips, highlights).",
    default: "#312e81",
  },
  {
    name: "focus",
    group: "accent",
    label: "Focus ring",
    description: "Keyboard focus outline.",
    default: "#4f46e5",
  },
  {
    name: "selection",
    group: "accent",
    label: "Text selection",
    description: "Selected text background.",
    default: "rgba(79, 70, 229, 0.45)",
  },
  {
    name: "mention-bg",
    group: "accent",
    label: "Mention highlight",
    description: "Background of messages that mention you.",
    default: "rgba(240, 178, 50, 0.09)",
  },
  {
    name: "mention-border",
    group: "accent",
    label: "Mention bar",
    description: "Bar beside messages that mention you.",
    default: "#f0b232",
  },
  // Status
  {
    name: "danger",
    group: "status",
    label: "Danger",
    description: "Errors and destructive text and icons.",
    default: "#f87171",
  },
  {
    name: "danger-fill",
    group: "status",
    label: "Danger button",
    description: "Delete, leave and disconnect buttons.",
    default: "#dc2626",
  },
  {
    name: "danger-fill-hover",
    group: "status",
    label: "Danger button hover",
    description: "Hovered danger buttons.",
    default: "#b91c1c",
  },
  {
    name: "danger-tint",
    group: "status",
    label: "Danger background",
    description: "Error boxes (used with transparency).",
    default: "#7f1d1d",
  },
  {
    name: "success",
    group: "status",
    label: "Success",
    description: "Confirmations and positive text.",
    default: "#4ade80",
  },
  {
    name: "success-fill",
    group: "status",
    label: "Success button",
    description: "Positive buttons and badges.",
    default: "#16a34a",
  },
  {
    name: "success-fill-hover",
    group: "status",
    label: "Success button hover",
    description: "Hovered success buttons.",
    default: "#15803d",
  },
  {
    name: "success-tint",
    group: "status",
    label: "Success background",
    description: "Success boxes (used with transparency).",
    default: "#14532d",
  },
  {
    name: "warning",
    group: "status",
    label: "Warning",
    description: "Warnings and caution text.",
    default: "#fbbf24",
  },
  {
    name: "warning-fill",
    group: "status",
    label: "Warning button",
    description: "Warning buttons and badges.",
    default: "#d97706",
  },
  {
    name: "warning-fill-hover",
    group: "status",
    label: "Warning button hover",
    description: "Hovered warning buttons.",
    default: "#b45309",
  },
  {
    name: "warning-tint",
    group: "status",
    label: "Warning background",
    description: "Warning boxes (used with transparency).",
    default: "#78350f",
  },
  {
    name: "info",
    group: "status",
    label: "Info",
    description: "Informational text and icons.",
    default: "#60a5fa",
  },
  {
    name: "info-fill",
    group: "status",
    label: "Info button",
    description: "Informational buttons and badges.",
    default: "#2563eb",
  },
  {
    name: "info-fill-hover",
    group: "status",
    label: "Info button hover",
    description: "Hovered info buttons.",
    default: "#1d4ed8",
  },
  {
    name: "info-tint",
    group: "status",
    label: "Info background",
    description: "Info boxes (used with transparency).",
    default: "#1e3a8a",
  },
  // Presence
  {
    name: "online",
    group: "presence",
    label: "Online",
    description: "Online status dot.",
    default: "#22c55e",
  },
  {
    name: "idle",
    group: "presence",
    label: "Idle",
    description: "Idle status dot.",
    default: "#eab308",
  },
  {
    name: "dnd",
    group: "presence",
    label: "Do not disturb",
    description: "Do-not-disturb status dot.",
    default: "#ef4444",
  },
  {
    name: "offline",
    group: "presence",
    label: "Offline",
    description: "Offline status dot.",
    default: "#6b7280",
  },
  {
    name: "speaking",
    group: "presence",
    label: "Speaking",
    description: "Ring around someone who is talking.",
    default: "#22c55e",
  },
  {
    name: "soundboard",
    group: "presence",
    label: "Soundboard",
    description: "Glow around someone playing a soundboard sound.",
    default: "#a855f7",
  },
  // Misc
  {
    name: "scrollbar-thumb",
    group: "misc",
    label: "Scrollbar",
    description: "Scrollbar handle.",
    default: "#4b5563",
  },
  {
    name: "scrollbar-track",
    group: "misc",
    label: "Scrollbar track",
    description: "Behind the scrollbar handle.",
    default: "#1f2937",
  },
] as const satisfies readonly TokenInfo[]

export type TokenName = (typeof TOKENS)[number]["name"]

export const TOKEN_NAMES: readonly TokenName[] = TOKENS.map((t) => t.name)

export function isTokenName(name: string): name is TokenName {
  return (TOKEN_NAMES as readonly string[]).includes(name)
}

export const TOKEN_GROUPS: { id: TokenGroup; label: string }[] = [
  { id: "surfaces", label: "Surfaces" },
  { id: "text", label: "Text" },
  { id: "accent", label: "Accent" },
  { id: "status", label: "Status" },
  { id: "presence", label: "Presence" },
  { id: "misc", label: "Other" },
]
