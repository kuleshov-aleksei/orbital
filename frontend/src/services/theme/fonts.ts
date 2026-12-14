// Font choices a theme may pick (types.ts FontId). Only stacks of fonts that
// are bundled or commonly installed: themes cannot load fonts (@font-face is
// stripped, font-src is 'self'), so a missing font falls back down the stack.
import type { FontId } from "./types"

export const FONT_STACKS: Record<FontId, string> = {
  system:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "Roboto", "Oxygen", "Ubuntu", "Cantarell", "Fira Sans", "Droid Sans", "Helvetica Neue", sans-serif',
  classic: 'Tahoma, Verdana, "Segoe UI", Geneva, sans-serif',
  verdana: "Verdana, Tahoma, Geneva, sans-serif",
  serif: 'Georgia, "Times New Roman", Times, serif',
  mono: 'ui-monospace, "Cascadia Code", "JetBrains Mono", "Fira Code", Consolas, "Lucida Console", "Courier New", monospace',
  pixel: '"Pixelify Sans", "Lucida Console", monospace',
  rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", "Segoe UI", sans-serif',
}

export const FONT_LABELS: Record<FontId, string> = {
  system: "System",
  classic: "Tahoma (classic)",
  verdana: "Verdana",
  serif: "Serif",
  mono: "Monospace",
  pixel: "Pixel",
  rounded: "Rounded",
}

/** Default monospace stack (code blocks) when the theme sets none. */
export const DEFAULT_MONO_STACK =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace'
