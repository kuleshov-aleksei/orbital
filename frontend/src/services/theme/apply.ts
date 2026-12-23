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
import { builtinBackground, largerThanBaseQuery } from "./backgrounds"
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

/**
 * URL of a background image: a bundled one for `builtin:<name>`
 * (backgrounds.ts, its portrait variant when asked and present), otherwise
 * the uploaded theme asset.
 */
export function backgroundImageUrl(
  asset: string,
  orientation: "landscape" | "portrait" = "landscape",
): string {
  const builtin = builtinBackground(asset)
  if (!builtin) return themeAssetUrl(asset)
  return (orientation === "portrait" && builtin.portrait) || builtin.landscape
}

export function backgroundCss(bg: ThemeBackground): string {
  const tile = bg.fit === "tile"
  const pad = bg.blur * 2
  const dim = Math.min(Math.max(bg.dim, 0), 0.9)
  const image = (tint: string, url: string) =>
    `background-image:${tint}linear-gradient(rgba(0,0,0,${dim}),rgba(0,0,0,${dim})),url("${url}");`
  const layer = (tint: string, url: string) =>
    [
      `content:"";position:fixed;inset:-${pad}px;z-index:-1;pointer-events:none;`,
      image(tint, url),
      `background-size:${tile ? "auto" : bg.fit};background-repeat:${tile ? "repeat" : "no-repeat"};`,
      `background-position:${bg.position};${bg.blur > 0 ? `filter:blur(${bg.blur}px);` : ""}`,
    ].join("")
  const settingsTint = "linear-gradient(var(--orb-bg-primary),var(--orb-bg-primary)),"
  const url = backgroundImageUrl(bg.asset)
  // The image sits inside the app's own stacking context, above the app's
  // background and below its content, so no html/body background (another
  // stylesheet, a browser extension) can paint over it.
  const rules = [
    `.orb-app{isolation:isolate}`,
    `.orb-layout{background-color:transparent}`,
    `.orb-app::before{${layer("", url)}}`,
    // Settings cover the app: they get their own copy of the image (with
    // the see-through primary surface on top, as the chat has), so the
    // editor previews the background as it will look instead of showing
    // the app through the settings.
    `.orb-settings{isolation:isolate}`,
    `.orb-settings::before{${layer(settingsTint, url)}}`,
  ]
  // A bundled or uploaded image can have a tall variant for portrait windows
  // (phones), and a bundled one sharper copies for windows bigger than the
  // base images; later matching rules win.
  const swap = (query: string, next: string | undefined, current: string) => {
    if (!next || next === current) return
    rules.push(
      `@media ${query}{`,
      `.orb-app::before{${image("", next)}}`,
      `.orb-settings::before{${image(settingsTint, next)}}`,
      `}`,
    )
  }
  const builtin = builtinBackground(bg.asset)
  if (!builtin && bg.portrait_asset) {
    // An uploaded theme can bring its own tall image. Uploads are kept at up
    // to 3840 px, so there are no separate large copies.
    swap("(orientation:portrait)", themeAssetUrl(bg.portrait_asset), url)
  } else if (builtin) {
    const portrait = builtin.portrait ?? builtin.landscape
    swap("(orientation:portrait)", portrait, url)
    swap(largerThanBaseQuery("landscape"), builtin.large?.landscape, url)
    swap(
      largerThanBaseQuery("portrait"),
      builtin.large?.portrait ?? (builtin.portrait ? undefined : builtin.large?.landscape),
      portrait,
    )
  }
  return rules.join("")
}

/**
 * Surfaces that float above the app (menus, popovers, tooltips, toasts,
 * dialogs) or cover it (terms gate, app outdated). They keep
 * opaque surfaces over a background image: see-through, they would show the
 * app's text behind them instead of the image.
 */
const FLOATING = ".orb-menu,.orb-popover,.orb-tooltip,.orb-toast,.orb-modal-backdrop>*,.orb-cover"

/** The :root rule with every token (and see-through surfaces over an image). */
export function variablesCss(theme: ThemeDefinition): string {
  const vars = themeVariables(theme)
  const opacity = theme.background ? Math.round(theme.background.surface_opacity * 100) : 100
  const solid = { ...vars }
  if (opacity < 100) {
    for (const name of SEE_THROUGH) {
      vars[`--orb-${name}`] =
        `color-mix(in srgb, ${vars[`--orb-${name}`]} ${opacity}%, transparent)`
    }
  }
  const body = Object.entries(vars)
    .map(([k, v]) => `${k}:${v};`)
    .join("")
  const root = `:root{${body}color-scheme:${theme.base};}`
  if (opacity >= 100) return root
  const opaque = SEE_THROUGH.map((name) => `--orb-${name}:${solid[`--orb-${name}`]};`).join("")
  // Settings cover the app and draw their own copy of the image (backgroundCss)
  // with see-through panes on top. An opaque base under that copy keeps the
  // app from showing through before the image loads, or around one that
  // doesn't cover the window (contain, transparent pixels).
  return `${root}${FLOATING}{${opaque}}.orb-settings{background-color:${solid["--orb-bg-primary"]};}`
}

/**
 * Turns the active theme's custom CSS and background image off (and on again)
 * without changing the theme, for a full-window view that must look the same
 * in every theme (Orbital Wrapped). Pin the tokens with themeVariables().
 */
export function suspendThemeCss(suspended: boolean): void {
  for (const id of [BACKGROUND_ID, CSS_ID]) {
    const element = document.getElementById(id)
    if (element instanceof HTMLStyleElement) element.disabled = suspended
  }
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
