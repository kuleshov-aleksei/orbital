// Background images bundled with the app (docs/specs/THEMES.md "Format",
// `background`). A theme points at one with `background.asset:
// "builtin:<name>"` instead of an uploaded asset id, so built-in themes need
// no server storage and copies of them keep the picture.
//
// The files live in frontend/public/assets/themes/<name>/ and ship in every
// bundle (web, OTA, packaged apps). Keep the paths root-relative: never pass
// them through resolveUrl(). The names are mirrored in
// backend/internal/service/themedef.go (ThemeBuiltinBackgrounds) so gallery
// themes can use them too; themedef_test.go checks the two lists match.

export const BUILTIN_BACKGROUND_PREFIX = "builtin:"

export interface BuiltinBackground {
  /** Used in landscape windows (and when there is no portrait variant). */
  landscape: string
  /** Used when the window is taller than wide (phones). */
  portrait?: string
}

export const BUILTIN_BACKGROUNDS: Readonly<Record<string, BuiltinBackground>> = {
  "android-archive": {
    landscape: "/assets/themes/android-archive/light-theme-horizontal-1080.png",
    portrait: "/assets/themes/android-archive/light-theme-vertical-1080.png",
  },
}

/** The bundled image a `background.asset` refers to, if it is a built-in one. */
export function builtinBackground(asset: string): BuiltinBackground | undefined {
  if (!asset.startsWith(BUILTIN_BACKGROUND_PREFIX)) return undefined
  const name = asset.slice(BUILTIN_BACKGROUND_PREFIX.length)
  return Object.prototype.hasOwnProperty.call(BUILTIN_BACKGROUNDS, name)
    ? BUILTIN_BACKGROUNDS[name]
    : undefined
}
