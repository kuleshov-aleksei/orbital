// Links to gallery themes: <server>/themes/<id> (docs/specs/THEMES.md
// "Sharing"). In chat they render as a theme card; opened in a browser they
// open Settings → Appearance → Gallery.
import { BACKEND_BASE } from "../api"

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"

/** The page's own http(s) origin (null in packaged apps on orbital:). */
function pageOrigin(): string | null {
  if (typeof window === "undefined" || !/^https?:$/.test(window.location.protocol)) return null
  return `${window.location.protocol}//${window.location.host}`
}

/** Origins whose /themes/<id> links are ours (the page and, in apps, the backend). */
function ownOrigins(): string[] {
  const out: string[] = []
  try {
    const page = pageOrigin()
    if (page) out.push(page)
    if (BACKEND_BASE) out.push(new URL(BACKEND_BASE).origin)
  } catch {
    // no usable origin
  }
  return [...new Set(out)]
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Theme ids linked in a message (at most `max`, in order, no duplicates). */
export function themeLinkIds(content: string, max = 2): string[] {
  const origins = ownOrigins()
  if (!origins.length || !content.includes("/themes/")) return []
  const re = new RegExp(`(?:${origins.map(escapeRe).join("|")})/themes/(${ID})(?![0-9a-z-])`, "gi")
  const ids: string[] = []
  for (const m of content.matchAll(re)) {
    const id = m[1].toLowerCase()
    if (!ids.includes(id)) ids.push(id)
    if (ids.length >= max) break
  }
  return ids
}

/** True when a URL is a theme link (its link preview is replaced by the card). */
export function isThemeLink(url: string): boolean {
  return themeLinkIds(url, 1).length > 0
}

/** The shareable link of a gallery theme. */
export function themeLink(id: string): string {
  const origin = BACKEND_BASE ? new URL(BACKEND_BASE).origin : (pageOrigin() ?? "")
  return `${origin}/themes/${id}`
}
