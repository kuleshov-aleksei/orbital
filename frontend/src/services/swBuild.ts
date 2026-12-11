/**
 * Build-time helpers for the service worker (sw/sw.template.js), used by the
 * orbitalServiceWorker() plugin in vite.config.ts. Pure functions so they can
 * be unit tested; nothing here runs in the browser.
 */

/** The parts of a Rollup output chunk/asset the precache list needs. */
export interface BundleItem {
  type: "chunk" | "asset"
  fileName: string
  isEntry?: boolean
  imports?: string[]
  viteMetadata?: { importedCss?: Set<string> }
}

/**
 * The files the app needs to start: index.html, the entry chunks with their
 * static imports, and the CSS they pull in. Lazy chunks are cached when
 * first loaded instead; public/ files (worlds, sounds) are never precached.
 */
export function precacheFromBundle(bundle: Record<string, BundleItem>): string[] {
  const files = new Set<string>(["/index.html"])
  const seen = new Set<string>()
  const visit = (fileName: string) => {
    if (seen.has(fileName)) return
    seen.add(fileName)
    const item = bundle[fileName]
    if (!item || item.type !== "chunk") return
    files.add("/" + item.fileName)
    item.viteMetadata?.importedCss?.forEach((css) => files.add("/" + css))
    item.imports?.forEach(visit)
  }
  for (const item of Object.values(bundle)) {
    if (item.type === "chunk" && item.isEntry) visit(item.fileName)
  }
  return [...files].sort()
}

/** Fills in the template placeholders (the `= __NAME__` assignments). */
export function renderServiceWorker(template: string, version: string, precache: string[]): string {
  const fill = (src: string, name: string, value: unknown) => {
    const marker = `= ${name}`
    if (!src.includes(marker)) throw new Error(`service worker template lacks "${marker}"`)
    return src.replace(marker, `= ${JSON.stringify(value)}`)
  }
  return fill(fill(template, "__SW_VERSION__", version), "__PRECACHE__", precache)
}
