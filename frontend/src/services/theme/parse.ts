// Theme validation (docs/specs/THEMES.md "Rules"). The backend
// (service/themeservice.go) is the authority for shared themes; this gives
// the editor instant feedback and guards local drafts and imports. The CSP
// (services/csp.ts) is the last line: even a url() that slipped through
// cannot reach another host.
import { builtinBackground } from "./backgrounds"
import { isTokenName, type TokenName } from "./tokens"
import {
  BACKGROUND_FITS,
  BACKGROUND_POSITIONS,
  FONT_IDS,
  GRADIENT_SLOTS,
  RADIUS_PRESETS,
  THEME_SCHEMA,
  type GradientSlot,
  type ThemeBackground,
  type ThemeDefinition,
} from "./types"

export const MAX_NAME_CHARS = 48
export const MAX_DESCRIPTION_CHARS = 200
export const MAX_AUTHOR_CHARS = 48
export const MAX_CSS_BYTES = 64 * 1024
export const MAX_GRADIENT_CHARS = 600

/** Theme asset ids are server-generated UUIDs. */
const ASSET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const ASSET_PATH_PREFIX = "/api/themes/assets/"

const HEX_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
// Color functions with plain numeric arguments: no nested parens, so no
// url(), var() or anything else can hide inside.
const COLOR_FN_RE = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[-+0-9.%\s,/a-z]*\)$/i
const COLOR_FN_ARG_WORDS = new Set(["none", "deg", "rad", "grad", "turn", "from"])

export function isColor(value: string): boolean {
  const v = value.trim()
  if (v.length > 120) return false
  if (v.toLowerCase() === "transparent") return true
  if (HEX_RE.test(v)) return true
  if (!COLOR_FN_RE.test(v)) return false
  const inner = v.slice(v.indexOf("(") + 1, -1)
  return wordsOf(inner).every((w) => COLOR_FN_ARG_WORDS.has(w))
}

/**
 * Identifiers in a value. Units glued to numbers (12deg) and hex digits
 * (#fff) are not words: a word starts after a non-word character.
 */
function wordsOf(s: string): string[] {
  return s.toLowerCase().match(/(?<![0-9a-z.#_-])[a-z][a-z0-9-]*/g) ?? []
}

const GRADIENT_WORDS = new Set([
  "linear-gradient",
  "radial-gradient",
  "conic-gradient",
  "repeating-linear-gradient",
  "repeating-radial-gradient",
  "repeating-conic-gradient",
  "to",
  "top",
  "bottom",
  "left",
  "right",
  "center",
  "at",
  "from",
  "in",
  "circle",
  "ellipse",
  "closest-side",
  "closest-corner",
  "farthest-side",
  "farthest-corner",
  "deg",
  "rad",
  "grad",
  "turn",
  "px",
  "em",
  "rem",
  "vw",
  "vh",
  "srgb",
  "srgb-linear",
  "oklab",
  "oklch",
  "hsl",
  "hwb",
  "lab",
  "lch",
  "longer",
  "shorter",
  "hue",
  "rgb",
  "rgba",
  "hsla",
  "transparent",
  "none",
])

/**
 * A gradient built only from colors, stops, angles and positions. Several
 * layers may be separated by top-level commas.
 */
export function isGradient(value: string): boolean {
  const v = value.trim()
  if (!v || v.length > MAX_GRADIENT_CHARS) return false
  if (!/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(v)) return false
  if (!/^[-a-z0-9#.,%()\s/+]+$/i.test(v)) return false
  let depth = 0
  for (const ch of v) {
    if (ch === "(") depth++
    else if (ch === ")" && --depth < 0) return false
  }
  if (depth !== 0) return false
  return wordsOf(v).every((w) => GRADIENT_WORDS.has(w))
}

export interface CssIssue {
  message: string
}

/** Lower-cased CSS with comments removed and escapes decoded, for checks. */
export function normalizeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, " ")
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) => {
      const cp = parseInt(hex, 16)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "�"
    })
    .replace(/\\\r?\n/g, "")
    .replace(/\\(.)/g, "$1")
    .toLowerCase()
}

const FORBIDDEN: { re: RegExp; message: string }[] = [
  { re: /@import\b/, message: "@import is not allowed" },
  {
    re: /@font-face\b/,
    message: "@font-face is not allowed; use the font options or a font installed on the device",
  },
  { re: /@namespace\b/, message: "@namespace is not allowed" },
  { re: /\bexpression\s*\(/, message: "expression() is not allowed" },
  { re: /-moz-binding/, message: "-moz-binding is not allowed" },
  { re: /\bbehavior\s*:/, message: "behavior is not allowed" },
  { re: /javascript:/, message: "javascript: URLs are not allowed" },
  { re: /<\/?style/, message: "</style> is not allowed" },
  { re: /\bsrc\s*\(/, message: "src() is not allowed" },
  // Reads attribute values (an input's value) into styles.
  { re: /(?<![\w-])attr\s*\(/, message: "attr() is not allowed" },
]

const URL_FN_RE = /\burl\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/g
const IMAGE_FN_RE = /\b(?:-webkit-)?image(?:-set)?\s*\(|\belement\s*\(|\bcross-fade\s*\(/

/**
 * An absolute https URL. Allowed in drafts: the strict CSP keeps the browser
 * from loading it, and submitting copies it into theme images (the server
 * rewrites the CSS), so published themes never contain one.
 */
export function isExternalUrl(url: string): boolean {
  return /^https:\/\/[^\s/?#@"'()\\]+(?:[/?#][^\s"'()\\]*)?$/i.test(url)
}

/** External https URLs a stylesheet uses (shown in the editor, copied on submit). */
export function cssExternalUrls(css: string): string[] {
  const urls = new Set<string>()
  for (const m of normalizeCss(css).matchAll(URL_FN_RE)) {
    const url = (m[1] ?? m[2] ?? m[3] ?? "").trim()
    if (isExternalUrl(url)) urls.add(url)
  }
  return [...urls]
}

export function isAssetUrl(url: string): boolean {
  if (!url.startsWith(ASSET_PATH_PREFIX)) return false
  return ASSET_ID_RE.test(url.slice(ASSET_PATH_PREFIX.length))
}

/** Asset ids a stylesheet references (to keep them alive and to re-host). */
export function cssAssetIds(css: string): string[] {
  const ids = new Set<string>()
  for (const m of normalizeCss(css).matchAll(URL_FN_RE)) {
    const url = (m[1] ?? m[2] ?? m[3] ?? "").trim()
    if (isAssetUrl(url)) ids.add(url.slice(ASSET_PATH_PREFIX.length))
  }
  return [...ids]
}

/**
 * Problems that make the stylesheet unusable. url() may only point at a
 * theme asset; external images are uploaded (or re-hosted when the theme is
 * submitted) first.
 */
export function checkCss(css: string): CssIssue[] {
  const issues: CssIssue[] = []
  if (new TextEncoder().encode(css).length > MAX_CSS_BYTES) {
    issues.push({ message: `Custom CSS is larger than ${MAX_CSS_BYTES / 1024} KB` })
  }
  const norm = normalizeCss(css)
  for (const { re, message } of FORBIDDEN) if (re.test(norm)) issues.push({ message })
  if (IMAGE_FN_RE.test(norm))
    issues.push({
      message: "image(), image-set(), element() and cross-fade() are not allowed; use url()",
    })
  for (const m of norm.matchAll(URL_FN_RE)) {
    const url = (m[1] ?? m[2] ?? m[3] ?? "").trim()
    if (!isAssetUrl(url) && !isExternalUrl(url)) {
      issues.push({
        message: `url(${url.slice(0, 80)}) must be an https URL or an uploaded theme image`,
      })
    }
  }
  // A url( the pattern above could not read (unbalanced quotes, newlines).
  const urlCount = (norm.match(/\burl\s*\(/g) ?? []).length
  const parsed = [...norm.matchAll(URL_FN_RE)].length
  if (urlCount !== parsed) issues.push({ message: "A url() could not be read" })
  return issues
}

export class ThemeParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ThemeParseError"
  }
}

function str(v: unknown, max: number, field: string, required = false): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (required) throw new ThemeParseError(`${field} is required`)
    return undefined
  }
  if (typeof v !== "string") throw new ThemeParseError(`${field} must be text`)
  const s = v.trim()
  if (Array.from(s).length > max)
    throw new ThemeParseError(`${field} is longer than ${max} characters`)
  if (Array.from(s).some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))
    throw new ThemeParseError(`${field} contains control characters`)
  return s
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string): T | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T
  throw new ThemeParseError(`${field} must be one of ${allowed.join(", ")}`)
}

function num(v: unknown, min: number, max: number, field: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw new ThemeParseError(`${field} must be a number from ${min} to ${max}`)
  }
  return v
}

function parseBackground(v: unknown): ThemeBackground | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== "object") throw new ThemeParseError("background must be an object")
  const b = v as Record<string, unknown>
  if (typeof b.asset !== "string" || !(ASSET_ID_RE.test(b.asset) || builtinBackground(b.asset))) {
    throw new ThemeParseError(
      "background.asset must be an uploaded theme image or a built-in image",
    )
  }
  if (
    b.portrait_asset !== undefined &&
    b.portrait_asset !== null &&
    b.portrait_asset !== "" &&
    (typeof b.portrait_asset !== "string" || !ASSET_ID_RE.test(b.portrait_asset))
  ) {
    throw new ThemeParseError("background.portrait_asset must be an uploaded theme image")
  }
  return {
    asset: b.asset,
    ...(typeof b.portrait_asset === "string" && b.portrait_asset
      ? { portrait_asset: b.portrait_asset }
      : {}),
    fit: oneOf(b.fit, BACKGROUND_FITS, "background.fit") ?? "cover",
    position: oneOf(b.position, BACKGROUND_POSITIONS, "background.position") ?? "center",
    blur: b.blur === undefined ? 0 : num(b.blur, 0, 20, "background.blur"),
    dim: b.dim === undefined ? 0 : num(b.dim, 0, 0.9, "background.dim"),
    surface_opacity:
      b.surface_opacity === undefined
        ? 0.85
        : num(b.surface_opacity, 0.1, 1, "background.surface_opacity"),
  }
}

/**
 * Validates untrusted input (an import, a server response, storage) into a
 * ThemeDefinition. Unknown fields are dropped; invalid ones throw.
 */
export function parseTheme(input: unknown): ThemeDefinition {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ThemeParseError("A theme must be a JSON object")
  }
  const o = input as Record<string, unknown>
  if (o.schema !== THEME_SCHEMA)
    throw new ThemeParseError(`Unsupported theme schema ${String(o.schema)}`)

  const tokens: Partial<Record<TokenName, string>> = {}
  if (o.tokens !== undefined) {
    if (!o.tokens || typeof o.tokens !== "object")
      throw new ThemeParseError("tokens must be an object")
    for (const [k, v] of Object.entries(o.tokens as Record<string, unknown>)) {
      if (!isTokenName(k)) continue
      if (typeof v !== "string" || !isColor(v))
        throw new ThemeParseError(`tokens.${k} is not a color`)
      tokens[k] = v.trim()
    }
  }

  let gradients: Partial<Record<GradientSlot, string>> | undefined
  if (o.gradients !== undefined && o.gradients !== null) {
    if (typeof o.gradients !== "object") throw new ThemeParseError("gradients must be an object")
    gradients = {}
    for (const [k, v] of Object.entries(o.gradients as Record<string, unknown>)) {
      if (!(GRADIENT_SLOTS as readonly string[]).includes(k) || v === "" || v == null) continue
      if (typeof v !== "string" || !isGradient(v))
        throw new ThemeParseError(`gradients.${k} is not a valid gradient`)
      gradients[k as GradientSlot] = v.trim()
    }
  }

  let fonts: ThemeDefinition["fonts"]
  if (o.fonts !== undefined && o.fonts !== null) {
    if (typeof o.fonts !== "object") throw new ThemeParseError("fonts must be an object")
    const f = o.fonts as Record<string, unknown>
    fonts = {
      sans: oneOf(f.sans, FONT_IDS, "fonts.sans"),
      mono: oneOf(f.mono, FONT_IDS, "fonts.mono"),
      heading: oneOf(f.heading, FONT_IDS, "fonts.heading"),
    }
  }

  let css: string | undefined
  if (o.css !== undefined && o.css !== null && o.css !== "") {
    if (typeof o.css !== "string") throw new ThemeParseError("css must be text")
    const issues = checkCss(o.css)
    if (issues.length) throw new ThemeParseError(issues[0].message)
    css = o.css
  }

  const theme: ThemeDefinition = {
    schema: THEME_SCHEMA,
    name: str(o.name, MAX_NAME_CHARS, "name", true) as string,
    base: oneOf(o.base, ["dark", "light"] as const, "base") ?? "dark",
    tokens,
  }
  const description = str(o.description, MAX_DESCRIPTION_CHARS, "description")
  if (description) theme.description = description
  const author = str(o.author, MAX_AUTHOR_CHARS, "author")
  if (author) theme.author = author
  if (gradients && Object.keys(gradients).length) theme.gradients = gradients
  const background = parseBackground(o.background)
  if (background) theme.background = background
  const radius = oneOf(o.radius, RADIUS_PRESETS, "radius")
  if (radius && radius !== "default") theme.radius = radius
  if (fonts && (fonts.sans || fonts.mono || fonts.heading)) {
    theme.fonts = Object.fromEntries(
      Object.entries(fonts).filter(([, v]) => v),
    ) as ThemeDefinition["fonts"]
  }
  if (css) theme.css = css
  return theme
}
