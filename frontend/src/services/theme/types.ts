// Theme format (docs/specs/THEMES.md "Format"). Shared with the backend
// (service/themeservice.go validates the same shape): keep field names
// snake_case-free and in sync.
import type { TokenName } from "./tokens"

export const THEME_SCHEMA = 1

/** Where a gradient is painted (each slot has an orb-* hook, see hooks.ts). */
export const GRADIENT_SLOTS = ["app", "sidebar", "header", "accent"] as const
export type GradientSlot = (typeof GRADIENT_SLOTS)[number]

export const FONT_IDS = [
  "system",
  "classic",
  "verdana",
  "serif",
  "mono",
  "pixel",
  "rounded",
] as const
export type FontId = (typeof FONT_IDS)[number]

export const RADIUS_PRESETS = ["default", "square", "round"] as const
export type RadiusPreset = (typeof RADIUS_PRESETS)[number]

export const BACKGROUND_FITS = ["cover", "contain", "tile"] as const
export type BackgroundFit = (typeof BACKGROUND_FITS)[number]

export const BACKGROUND_POSITIONS = ["center", "top", "bottom", "left", "right"] as const
export type BackgroundPosition = (typeof BACKGROUND_POSITIONS)[number]

export interface ThemeBackground {
  /** Theme asset id (GET /api/themes/assets/{id}). */
  asset: string
  /**
   * Optional uploaded image shown instead of `asset` when the window is
   * taller than wide (phones). Built-in images have their own portrait variant.
   */
  portrait_asset?: string
  fit: BackgroundFit
  position: BackgroundPosition
  /** Blur in px, 0–20. */
  blur: number
  /** Darkening overlay, 0–0.9. */
  dim: number
  /** Opacity of the main surfaces over the image, 0.1–1 (1 = opaque, hides it). */
  surface_opacity: number
}

export interface ThemeDefinition {
  schema: typeof THEME_SCHEMA
  name: string
  description?: string
  /** Credit shown in the gallery; the uploader is recorded separately. */
  author?: string
  /** Sets color-scheme (native controls, scrollbars) and contrast checks. */
  base: "dark" | "light"
  tokens: Partial<Record<TokenName, string>>
  gradients?: Partial<Record<GradientSlot, string>>
  background?: ThemeBackground
  radius?: RadiusPreset
  fonts?: { sans?: FontId; mono?: FontId; heading?: FontId }
  /** Custom CSS; see THEMES.md for the hooks and what is allowed. */
  css?: string
}
