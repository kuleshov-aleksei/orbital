// Puts a theme into the document (docs/specs/THEMES.md "How a theme is
// applied"). Three <style> elements, appended after the app stylesheet and
// unlayered, so they win over Tailwind's layered utilities:
//
//   #orb-theme-vars        --orb-* tokens, fonts, gradients, radii (always)
//   #orb-theme-background  the background image layer
//   #orb-theme-css         the theme's custom CSS
//
// The last two can load images, so they are only written once the strict
// CSP is in the document (services/csp.ts); until then a url() could reach
// any host.
import { BACKEND_BASE } from "../api"
import { cspInstalled, whenCspInstalled } from "../csp"
import { ASSET_PATH_PREFIX } from "./parse"
import { themeVariables } from "./resolve"
import type { ThemeBackground, ThemeDefinition } from "./types"

const VARS_ID = "orb-theme-vars"
const BACKGROUND_ID = "orb-theme-background"
const CSS_ID = "orb-theme-css"

/** Surfaces made see-through over a background image. */
const SEE_THROUGH = ["bg-app", "bg-primary", "bg-secondary"] as const

function styleElement(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null
  if (!el) {
    el = document.createElement("style")
    el.id = id
    document.head.appendChild(el)
  }
  return el
}

/** Absolute URL of a theme asset (packaged apps run on orbital:/localhost). */
export function themeAssetUrl(id: string): string {
  return `${BACKEND_BASE}${ASSET_PATH_PREFIX}${encodeURIComponent(id)}`
}

/** Points asset url()s at the backend in packaged apps. */
export function rewriteAssetUrls(css: string): string {
  if (!BACKEND_BASE) return css
  return css.replace(
    /(url\(\s*["']?)\/api\/themes\/assets\//gi,
    `$1${BACKEND_BASE}${ASSET_PATH_PREFIX}`,
  )
}

export function backgroundCss(bg: ThemeBackground): string {
  const tile = bg.fit === "tile"
  const pad = bg.blur * 2
  const dim = Math.min(Math.max(bg.dim, 0), 0.9)
  const layer = (tint: string) =>
    [
      `content:"";position:fixed;inset:-${pad}px;z-index:-1;pointer-events:none;`,
      `background-image:${tint}linear-gradient(rgba(0,0,0,${dim}),rgba(0,0,0,${dim})),url("${themeAssetUrl(bg.asset)}");`,
      `background-size:${tile ? "auto" : bg.fit};background-repeat:${tile ? "repeat" : "no-repeat"};`,
      `background-position:${bg.position};${bg.blur > 0 ? `filter:blur(${bg.blur}px);` : ""}`,
    ].join("")
  // The image sits inside the app's own stacking context, above the app's
  // background and below its content, so no html/body background (another
  // stylesheet, a browser extension) can paint over it.
  return [
    `.orb-app{isolation:isolate}`,
    `.orb-layout{background-color:transparent}`,
    `.orb-app::before{${layer("")}}`,
    // Settings cover the app: they get their own copy of the image (with
    // the see-through primary surface on top, as the chat has), so the
    // editor previews the background as it will look instead of showing
    // the app through the settings.
    `.orb-settings{isolation:isolate}`,
    `.orb-settings::before{${layer("linear-gradient(var(--orb-bg-primary),var(--orb-bg-primary)),")}}`,
  ].join("")
}

/** The :root rule with every token (and see-through surfaces over an image). */
export function variablesCss(theme: ThemeDefinition): string {
  const vars = themeVariables(theme)
  const opacity = theme.background ? Math.round(theme.background.surface_opacity * 100) : 100
  if (opacity < 100) {
    for (const name of SEE_THROUGH) {
      vars[`--orb-${name}`] =
        `color-mix(in srgb, ${vars[`--orb-${name}`]} ${opacity}%, transparent)`
    }
  }
  const body = Object.entries(vars)
    .map(([k, v]) => `${k}:${v};`)
    .join("")
  return `:root{${body}color-scheme:${theme.base};}`
}

let generation = 0

/**
 * Applies a theme. `customCss: false` (safe mode) skips the custom CSS but
 * keeps colors and the background.
 */
export function applyTheme(theme: ThemeDefinition, options: { customCss: boolean }): void {
  if (typeof document === "undefined") return
  const gen = ++generation
  styleElement(VARS_ID).textContent = variablesCss(theme)
  document.documentElement.dataset.themeBase = theme.base

  const background = theme.background ? backgroundCss(theme.background) : ""
  const css = options.customCss && theme.css ? rewriteAssetUrls(theme.css) : ""
  // Never leave the previous theme's CSS or image behind while waiting.
  styleElement(BACKGROUND_ID).textContent = ""
  styleElement(CSS_ID).textContent = ""
  if (!background && !css) return

  const write = () => {
    if (gen !== generation) return
    styleElement(BACKGROUND_ID).textContent = background
    styleElement(CSS_ID).textContent = css
  }
  if (cspInstalled.value) write()
  else void whenCspInstalled().then(write)
}
