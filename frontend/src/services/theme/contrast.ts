// WCAG contrast for the theme editor's warnings. Token values can be any CSS
// color (oklch, color-mix…), so the browser resolves them (toRgba) and this
// file only does the math on what getComputedStyle returns.

export type Rgba = [r: number, g: number, b: number, a: number]

/**
 * Parses what getComputedStyle reports for a color: `rgb()/rgba()` (0–255)
 * or `color(srgb r g b / a)` (0–1, used for color-mix and wide-gamut input).
 * Also accepts #rgb/#rrggbb(aa) for convenience.
 */
export function parseRgba(value: string): Rgba | null {
  const v = value.trim().toLowerCase()
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v)
  if (m) {
    let hex = m[1]
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("")
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), hex.length === 8 ? n(6) / 255 : 1]
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), alphaOf(m[4])]
  m = /^color\(\s*srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(v)
  if (m) {
    const c = (s: string) => Math.round(Math.min(Math.max(Number(s), 0), 1) * 255)
    return [c(m[1]), c(m[2]), c(m[3]), alphaOf(m[4])]
  }
  return null
}

function alphaOf(s: string | undefined): number {
  if (s === undefined) return 1
  return s.endsWith("%") ? Number(s.slice(0, -1)) / 100 : Number(s)
}

/** Resolves any CSS color through the browser; null when it isn't one. */
export function toRgba(color: string): Rgba | null {
  if (typeof document === "undefined") return parseRgba(color)
  const probe = document.createElement("span")
  probe.style.color = ""
  probe.style.color = color
  if (!probe.style.color) return null
  probe.style.display = "none"
  document.body.appendChild(probe)
  const computed = getComputedStyle(probe).color
  probe.remove()
  return parseRgba(computed)
}

/** `top` drawn over an opaque `bottom`. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3]
  return [
    Math.round(top[0] * a + bottom[0] * (1 - a)),
    Math.round(top[1] * a + bottom[1] * (1 - a)),
    Math.round(top[2] * a + bottom[2] * (1 - a)),
    1,
  ]
}

export function luminance([r, g, b]: Rgba): number {
  const ch = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
}

/** Contrast ratio (1–21) of a foreground over a background. */
export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const solidBg = bg[3] < 1 ? composite(bg, [0, 0, 0, 1]) : bg
  const solidFg = fg[3] < 1 ? composite(fg, solidBg) : fg
  const a = luminance(solidFg)
  const b = luminance(solidBg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** Text/background pairs the editor checks, with the minimum ratio. */
export const CONTRAST_PAIRS = [
  { fg: "text-primary", bg: "bg-primary", min: 4.5 },
  { fg: "text-primary", bg: "bg-secondary", min: 4.5 },
  { fg: "text-secondary", bg: "bg-secondary", min: 4.5 },
  { fg: "text-muted", bg: "bg-primary", min: 3 },
  { fg: "text-on-accent", bg: "accent", min: 4.5 },
  { fg: "text-on-fill", bg: "danger-fill", min: 4.5 },
  { fg: "danger", bg: "bg-primary", min: 3 },
  { fg: "text-link", bg: "bg-primary", min: 3 },
] as const
