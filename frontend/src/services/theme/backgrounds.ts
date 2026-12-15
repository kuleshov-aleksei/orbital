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

interface BackgroundFiles {
  /** Used in landscape windows (and when there is no portrait variant). */
  landscape: string
  /** Used when the window is taller than wide (phones). */
  portrait?: string
}

export interface BuiltinBackground extends BackgroundFiles {
  /**
   * Sharper copies (e.g. 2560×1440) for windows bigger than the base images
   * in device pixels: large monitors, HiDPI laptops, most phones.
   */
  large?: BackgroundFiles
}

/** Base images are 1080p: 1920×1080 landscape, 1080×1920 portrait. */
export const BASE_BACKGROUND_SIZE = { long: 1920, short: 1080 } as const

export const BUILTIN_BACKGROUNDS: Readonly<Record<string, BuiltinBackground>> = {
  "android-archive": {
    landscape: "/assets/themes/android-archive/light-theme-horizontal-1080.png",
    portrait: "/assets/themes/android-archive/light-theme-vertical-1080.png",
    large: {
      landscape: "/assets/themes/android-archive/light-theme-horizontal-1440.png",
      portrait: "/assets/themes/android-archive/light-theme-vertical-1440.png",
    },
  },
}

/** Pixel ratios the "bigger than the base image" query distinguishes. */
const PIXEL_RATIOS = [1, 1.25, 1.5, 2, 3] as const

/**
 * Media query list matching windows of the given orientation that are
 * bigger than a base image in device pixels along either side (so a `cover`
 * image would be scaled up). Media queries can't multiply size by pixel
 * ratio, so it lists the common ratios.
 */
export function largerThanBaseQuery(orientation: "landscape" | "portrait"): string {
  const { long, short } = BASE_BACKGROUND_SIZE
  const sides =
    orientation === "landscape" ? { width: long, height: short } : { width: short, height: long }
  const out: string[] = []
  for (const ratio of PIXEL_RATIOS) {
    const res = ratio > 1 ? ` and (min-resolution:${ratio}dppx)` : ""
    for (const [side, px] of Object.entries(sides)) {
      out.push(
        `(orientation:${orientation}) and (min-${side}:${Math.floor(px / ratio) + 1}px)${res}`,
      )
    }
  }
  return out.join(",")
}

/** The bundled image a `background.asset` refers to, if it is a built-in one. */
export function builtinBackground(asset: string): BuiltinBackground | undefined {
  if (!asset.startsWith(BUILTIN_BACKGROUND_PREFIX)) return undefined
  const name = asset.slice(BUILTIN_BACKGROUND_PREFIX.length)
  return Object.prototype.hasOwnProperty.call(BUILTIN_BACKGROUNDS, name)
    ? BUILTIN_BACKGROUNDS[name]
    : undefined
}
