import { BUILTIN_THEMES } from "@/services/theme/builtins"
import { themeVariables } from "@/services/theme/resolve"

const DEFAULT_THEME = BUILTIN_THEMES.find((b) => b.id === "default")!.theme

/**
 * Inline style that renders a subtree in the Default theme, whatever theme is
 * active: Wrapped is tuned for one palette so its text is always readable.
 * Corner sizes are Tailwind's own, which a theme may have changed on :root.
 */
export const PINNED_THEME_STYLE: Record<string, string> = {
  ...themeVariables(DEFAULT_THEME),
  "--radius-sm": "0.25rem",
  "--radius-md": "0.375rem",
  "--radius-lg": "0.5rem",
  "--radius-xl": "0.75rem",
  "--radius-2xl": "1rem",
  colorScheme: DEFAULT_THEME.base,
}
